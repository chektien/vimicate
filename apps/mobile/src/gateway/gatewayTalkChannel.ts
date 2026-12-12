import * as Crypto from 'expo-crypto';
import { consultRunSignal, type ConsultRunSignal } from './consultRunSignal';

type Frame = Record<string, unknown>;
/** A late answer: `ok` with its payload, or a definitive refusal. */
/** A late refusal keeps the Gateway's code and message, so it is classified like a timely one. */
export type LateResponse = { ok: true; payload: unknown } | { ok: false; code?: string; message?: string };
type LateSink = { deliver: (response: LateResponse) => void; timer: ReturnType<typeof setTimeout> };

/** At most this many request outcomes are awaited past their RPC deadline. */
export const MAX_LATE_RESPONSES = 8;
/** How long, from the RPC deadline, a late answer is still awaited. */
export const LATE_RESPONSE_LIFETIME_MS = 10 * 60_000;

/**
 * Live Voice's share of the operator connection: the capabilities hello-ok
 * advertised, `talk.event` frames, and the answers of requests whose outcome
 * was still unknown at their RPC deadline (a `talk.session.create` answered
 * late still opened a relay, which its owner closes). Talk frames arrive many
 * times a second and go only to Talk listeners, never into transcript event
 * projection. Only this channel mints the ids of such requests, so no caller
 * can supply an id that collides with a pending request.
 *
 * A call also reads its thread's consult runs from ordinary `agent` and
 * `chat` frames, which OpenClaw 2026.11.11 broadcasts to operator connections
 * without a session subscription (live probe with an admin connection;
 * delivery under device scopes is a device gate). The read runs only while a
 * call listens, takes nothing out of the stream and cannot throw into frame
 * handling. Its hint is parsed in `take`, when the frame arrives, and handed
 * over in `settle`, which the client calls synchronously right after the
 * ordinary dispatch of that same frame returns. The handoff is fenced: it
 * goes only to the subscriptions present when the hint was parsed and still
 * live (a re-subscribed callback is a new subscription), only while the
 * socket it was parsed on is current (rechecked before each delivery), and
 * only for that frame; every `take` drops any earlier hint first, so a later
 * frame of any kind, responses included, never releases it.
 */
export class GatewayTalkChannel {
  /** One token per subscription, so re-subscribing the same callback is a new subscriber. */
  private consultSubscriptions = new Set<{ listener: (signal: ConsultRunSignal) => void }>();
  private pendingHint: { frame: unknown; signal: ConsultRunSignal; subscriptions: { listener: (signal: ConsultRunSignal) => void }[]; epoch: number } | null = null;
  /** Advances on every reset, so a hint parsed on a retired socket is never delivered. */
  private epoch = 0;
  private capabilities = new Set<string>();
  private listeners = new Set<(payload: unknown) => void>();
  private liveListeners = new Set<() => void>();
  private retiredListeners = new Set<() => void>();
  /** When a Talk event last arrived, and on which socket, as proof that socket still carries the call. */
  private lastEvent: { at: number; epoch: number } | null = null;
  /** The `live` value watchers were last told, and whether a notice is already queued. */
  private toldLive = false;
  private liveNoticeQueued = false;
  /** The last listener detached since the last notice, so watchers are woken even if the flip coalesced. */
  private detachedToIdle = false;
  private late = new Map<string, LateSink>();
  private armed: { method: string; id: string } | null = null;
  private minted = 0;

  /** A new connection: earlier connections' answers can no longer arrive. */
  hello(payload: Frame) {
    this.reset();
    const advertised = (payload.features as { capabilities?: unknown } | undefined)?.capabilities;
    this.capabilities = new Set(Array.isArray(advertised) ? advertised.filter((value): value is string => typeof value === 'string') : []);
  }

  /**
   * True when the frame was a Talk event, or the answer of a request whose
   * RPC deadline passed (its pending entry is gone), and has been delivered.
   * Any answer, positive or negative, settles that request's late slot.
   */
  take(frame: Frame) {
    this.pendingHint = null;
    if (frame.type === 'res' && typeof frame.id === 'string') {
      const sink = this.late.get(frame.id);
      if (!sink) return false;
      this.release(frame.id);
      sink.deliver(frame.ok === true ? { ok: true, payload: frame.payload } : lateRefusal(frame.error));
      return true;
    }
    if (this.consultSubscriptions.size > 0) this.observeConsult(frame);
    if (frame.type !== 'event' || frame.event !== 'talk.event') return false;
    this.lastEvent = { at: Date.now(), epoch: this.epoch };
    this.listeners.forEach(listener => listener(frame.payload));
    return true;
  }

  /** Reserves the id the client's next `method` request will use. Call `disarm` right after issuing it. */
  arm(method: string) {
    this.minted += 1;
    const id = `talk-${this.minted}-${Crypto.randomUUID()}`;
    this.armed = { method, id };
    return id;
  }

  disarm() { this.armed = null; }

  /** The client's request id: the armed one for its method, otherwise a fresh one. */
  id(method: string) {
    const armed = this.armed;
    this.armed = null;
    return armed?.method === method ? armed.id : Crypto.randomUUID();
  }

  /**
   * Keeps ownership of request `id`'s answer, whose outcome is unknown at its
   * RPC deadline. Bounded in count, and in lifetime from now; false when full.
   */
  expectLate(id: string, deliver: (response: LateResponse) => void) {
    if (this.late.has(id) || this.late.size >= MAX_LATE_RESPONSES) return false;
    this.late.set(id, { deliver, timer: setTimeout(() => this.release(id), LATE_RESPONSE_LIFETIME_MS) });
    return true;
  }

  /** The socket is retired (disconnect, error or close); none of its answers can arrive. */
  reset() {
    this.epoch += 1;
    this.pendingHint = null;
    for (const id of [...this.late.keys()]) this.release(id);
    // Told after the client finishes retiring the socket, so its status already reads as gone.
    if (this.retiredListeners.size) queueMicrotask(() => {
      for (const listener of [...this.retiredListeners]) { try { listener(); } catch { /* never break socket retirement */ } }
    });
  }

  /** Told whenever a socket retires (disconnect, error, close or replacement), so a call can end at once. */
  onRetired(listener: () => void) {
    this.retiredListeners.add(listener);
    return () => { this.retiredListeners.delete(listener); };
  }

  /** True while a call is live and a Talk event reached this same socket within `ms`: the socket still carries it. */
  carriesLiveCall(ms: number) {
    const last = this.lastEvent;
    return this.live && last !== null && last.epoch === this.epoch && Date.now() - last.at <= ms;
  }

  /** The client's ordinary dispatch of `frame` has returned: hand over that frame's consult hint, if any. */
  settle = (frame: unknown) => {
    const hint = this.pendingHint;
    if (hint === null) return;
    this.pendingHint = null;
    if (hint.frame !== frame) return;
    for (const subscription of hint.subscriptions) {
      // A listener may retire the socket or another subscription, so both are rechecked before each delivery.
      if (hint.epoch !== this.epoch) return;
      if (!this.consultSubscriptions.has(subscription)) continue;
      try { subscription.listener(hint.signal); } catch { /* A Live Voice phase hint must never break frame handling. */ }
    }
  };

  has(capability: string) { return this.capabilities.has(capability); }

  /** True while a Live Voice call listens for its relay's events on this connection, from before create to retirement. */
  get live() { return this.listeners.size > 0; }

  /** Told whenever `live` flips, so background readers can stand aside during a call and catch up after it. */
  onLiveChange(listener: () => void) {
    this.liveListeners.add(listener);
    return () => { this.liveListeners.delete(listener); };
  }

  subscribe(listener: (payload: unknown) => void) {
    this.listeners.add(listener);
    this.queueLiveNotice();
    return () => { if (this.listeners.delete(listener)) { if (!this.live) this.detachedToIdle = true; this.queueLiveNotice(); } };
  }

  /**
   * Watchers hear about a flip after the subscribe or disposal that caused it has returned, so a
   * watcher can never act on a call mid-attach. A flip and flip back before then is not a flip,
   * but the last listener detaching always wakes watchers, so work they owe to idle is never lost.
   */
  private queueLiveNotice() {
    if (this.liveNoticeQueued) return;
    this.liveNoticeQueued = true;
    queueMicrotask(() => {
      this.liveNoticeQueued = false;
      const wakeIdle = this.detachedToIdle && !this.live;
      this.detachedToIdle = false;
      if (this.live === this.toldLive && !wakeIdle) return;
      this.toldLive = this.live;
      for (const listener of [...this.liveListeners]) {
        try { listener(); } catch { /* A background reader's reaction must never break a call starting or ending. */ }
      }
    });
  }

  subscribeConsultRuns(listener: (signal: ConsultRunSignal) => void) {
    const subscription = { listener };
    this.consultSubscriptions.add(subscription);
    return () => { this.consultSubscriptions.delete(subscription); };
  }

  private observeConsult(frame: Frame) {
    let signal: ConsultRunSignal | null;
    try { signal = consultRunSignal(frame); } catch { return; }
    if (signal) this.pendingHint = { frame, signal, subscriptions: [...this.consultSubscriptions], epoch: this.epoch };
  }

  private release(id: string) {
    const sink = this.late.get(id);
    if (!sink) return;
    clearTimeout(sink.timer);
    this.late.delete(id);
  }
}

/** Only a bounded string code and message are kept from a late refusal's error. */
function lateRefusal(error: unknown): LateResponse {
  const raw = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {};
  const code = typeof raw.code === 'string' && raw.code.length <= 64 ? raw.code : undefined;
  const message = typeof raw.message === 'string' && raw.message.length <= 512 ? raw.message : undefined;
  return { ok: false, ...(code ? { code } : {}), ...(message ? { message } : {}) };
}

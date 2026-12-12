import { talkCloseParams, talkOutcomeUnknown, talkRefusal, talkRelayAlreadyClosing, talkRelayIdentity, type LateResponse, type TalkTransport } from './talkTransport';
import { VoiceRelayTransitions, type CloseOutcome } from './voiceRelayTransitions';
import type { VoiceTimers } from './voiceRelaySession';
import { parseVoiceRouteRead, type VoiceRouteRead } from './voiceRoute';

/** The call's own startup deadline for `talk.session.create`. */
export const CREATE_TIMEOUT_MS = 20_000;
/** The underlying request stays open this long so a late relay can still be closed. */
export const LATE_CREATE_WINDOW_MS = 120_000;
export const CONTROL_TIMEOUT_MS = 8_000;
/** A close awaits the relay's whole drain on the Gateway, so it gets longer than other controls. */
export const CLOSE_TIMEOUT_MS = 30_000;
/** How long a start waits for earlier relay transitions before it reports a retryable failure. */
export const ADMISSION_WAIT_MS = 10_000;
export const TIMED_OUT = Symbol('timed out');

/**
 * The Gateway controls around relays on one operator connection: the route
 * read, bounded waits, create admission and every close, all through one
 * `VoiceRelayTransitions` guard so no create overlaps an unresolved one.
 */
export class VoiceRelayControl {
  /** Unresolved creates and unconfirmed closes on this connection; a create is admitted only once they reach terminal evidence. */
  readonly transitions: VoiceRelayTransitions;

  /** `changed` runs after every guard change, so the owner can retract a stale Reconnect suggestion. */
  constructor(private readonly transport: TalkTransport, private readonly timers: VoiceTimers, changed: () => void) {
    this.transitions = new VoiceRelayTransitions(() => ({ revision: transport.connectionRevision(), live: transport.connected() }), changed);
  }

  async readRoute(sessionKey: string): Promise<VoiceRouteRead> {
    try { return parseVoiceRouteRead(await this.transport.request('vimicate.talk.route.read', { sessionKey }, CONTROL_TIMEOUT_MS), sessionKey); }
    catch { return { kind: 'unsupported' }; }
  }

  deadline<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => resolve(TIMED_OUT), ms);
      promise.then(value => { this.timers.clearTimeout(timer); resolve(value); }, error => { this.timers.clearTimeout(timer); reject(error); });
    });
  }

  /**
   * Waits for earlier transitions and admits a create only when every one is
   * terminal or draining. An unconfirmed close is retried once; its success
   * confirms it, and an "Unknown Talk session" answer marks it draining.
   */
  async prepareAdmission() {
    if (await this.transitions.idle(ADMISSION_WAIT_MS, this.timers) && this.transitions.admitsCreate()) return;
    const retries = this.transitions.unconfirmedRelays().map(relaySessionId => this.closeRelay(relaySessionId));
    if (!retries.length) return;
    // Ends when every retry is answered, or as soon as a create is admissible, within the control bound.
    let answered = false;
    void Promise.all(retries).then(() => { answered = true; this.transitions.recheck(); });
    await this.transitions.untilOrAdmissible(() => answered, CONTROL_TIMEOUT_MS, this.timers);
  }

  /**
   * A create answered after the call gave up still opened a relay; close it on
   * the same connection. Before the RPC deadline the request promise carries
   * the answer; after it, the transport's late slot does.
   */
  followCreate(create: Promise<unknown>, revision: number, token: object) {
    create.then(payload => { if (this.closeLate(payload, revision)) this.transitions.settleCreate(token); },
      error => { if (!talkOutcomeUnknown(error)) this.transitions.settleCreate(token); });
  }

  /** A late refusal settles the create; a late success settles it only with a relay id to close. */
  lateCreate(response: LateResponse, revision: number, token: object) {
    if (!response.ok || this.closeLate(response.payload, revision)) this.transitions.settleCreate(token);
  }

  /** Closes a relay a create opened after the call gave up. False when the answer named no usable relay. */
  private closeLate(payload: unknown, revision: number) {
    const relaySessionId = talkRelayIdentity(payload);
    if (relaySessionId && this.transport.connected() && this.transport.connectionRevision() === revision) void this.closeRelay(relaySessionId);
    return relaySessionId !== null;
  }

  /**
   * Every relay close goes through the transitions. Only a success confirms
   * it, including one that arrives after the RPC deadline; a refusal leaves
   * it unconfirmed; an unknown outcome stays pending until a late answer or
   * the connection retires.
   */
  closeRelay(relaySessionId: string): Promise<CloseOutcome> {
    const outcome = new Promise<CloseOutcome>(resolve => {
      this.transport.requestOwned('talk.session.close', talkCloseParams(relaySessionId, this.transport.supportsCloseDisposition()), CLOSE_TIMEOUT_MS,
        late => resolve(late.ok ? 'confirmed' : talkRelayAlreadyClosing(late) ? 'draining' : 'unconfirmed'))
        .then(() => resolve('confirmed'), (error: unknown) => { if (!talkOutcomeUnknown(error)) resolve(talkRelayAlreadyClosing(talkRefusal(error)) ? 'draining' : 'unconfirmed'); });
    });
    this.transitions.trackClose(relaySessionId, outcome);
    return outcome;
  }
}

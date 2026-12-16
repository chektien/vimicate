import type { VoiceAudio, VoiceInterruptionEvent } from '../../modules/vimicate-voice';
import { voiceEndMessage, type VoiceCallOutcome, type VoiceFailureCategory, type VoiceLossCause } from './voiceCallMessages';
import type { VoiceRelaySession, VoiceTimers } from './voiceRelaySession';
import { errorText, type VoiceCallState } from './voiceCallState';
import type { ConsultRunSignal } from './talkTransport';
import { VoiceIdleClock } from './voiceIdleClock';

/** How a live call survives transient losses. */
export type VoiceContinuity = {
  /** The wait before each rejoin attempt after a loss, in order; empty means a lost relay ends the call. */
  rejoinDelaysMs: readonly number[];
  /** How long rejoining may take from the loss, attempts in flight included, before the call gives up. */
  rejoinWindowMs: number;
  /** How long a call stays on hold while other audio has the session; 0 means an interruption ends it. */
  holdMs: number;
  /** A rejoined relay that stays ready this long earns a fresh rejoin budget. */
  stableMs: number;
  /** A call with no speech from either side for this long, and no work running, ends; 0 means never. */
  idleMs: number;
};

/**
 * The app's policy. Rejoin waits mirror the workspace reconnect ladder
 * (0.5, 1, 2, 4, 8, 15, 30 s) a quarter second earlier, so every socket
 * reconnect in the first minute is followed by an attempt. About a minute in
 * all, enough for a Wi-Fi handoff or a Gateway restart, without a dead call
 * holding the microphone for long. A hold lasts a minute: Siri, an alarm or a
 * short call fit, and a longer phone call ends Live Voice cleanly. A rejoined
 * relay earns a fresh budget only after 30 s ready (the reconnect ladder's
 * stable-connection window), so a relay that fails as soon as it is ready
 * cannot loop forever. Slow creates can stretch the attempts, so a 75 s window
 * from the loss bounds the whole rejoin (a hold pauses it). Rejoins have no limit of
 * their own, so 15 quiet minutes end a forgotten call (`VoiceIdleClock`).
 */
export const VOICE_CONTINUITY: VoiceContinuity = { rejoinDelaysMs: [250, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000], rejoinWindowMs: 75_000, holdMs: 60_000, stableMs: 30_000, idleMs: 900_000 };

/** Failures of a rejoin attempt (or of a live relay) that end the call for good rather than spending the budget. */
const FINAL: ReadonlySet<VoiceFailureCategory> = new Set(['audio-unavailable', 'mic-permission', 'route-refused', 'mic-start', 'engine-stopped', 'playback-stalled']);
/** Failures of a rejoin attempt that a reconnect clears, so giving up on one offers it. */
const BLOCKED: ReadonlySet<VoiceFailureCategory> = new Set(['previous-call-closing', 'no-capacity']);
export const failureRejoins = (category: VoiceFailureCategory) => !FINAL.has(category);
/** Failures of a ready relay that count as losing it (the relay errored or stopped answering). */
export const lossOf = (category: VoiceFailureCategory): VoiceLossCause | null => category === 'gateway-error' || category === 'append-failed' ? category : null;

/** How a relay that went away is recorded: `lost` when its live call rejoins, else the end it caused. */
export const lossOutcome = (rejoins: boolean, cause: VoiceLossCause, earlyFailure?: VoiceFailureCategory): VoiceCallOutcome =>
  rejoins ? { kind: 'lost', cause } : earlyFailure ? { kind: 'failed', category: earlyFailure } : { kind: cause === 'disconnected' ? 'disconnected' : 'gateway-closed' };

/** How a call that gave up rejoining ends: a failure needing a reconnect when `blocked` names what blocks admission, else `rejoin-failed`. Both offer a restart. */
export const giveUpState = (blocked: string | null) => blocked !== null
  ? { phase: 'failed' as const, message: blocked, reconnectSuggested: true, restartOffered: true }
  : { phase: 'ended' as const, message: voiceEndMessage('rejoin-failed'), endReason: 'rejoin-failed' as const, restartOffered: true };

/** What a call line's continuity needs from the owner; every answer concerns this line's call only. */
export type VoiceLineHost = {
  /** The line is still the owner's call; `active` also needs the bar to show it live. */
  current(): boolean;
  active(): boolean;
  /** The owner's latest relay of this line, retired or not, and whether it carries the newest intent. */
  relay(): { session: VoiceRelaySession; owned: boolean; admitting: boolean } | null;
  /** Ends this line's call without advancing the user's intent, so a start queued behind it still runs. */
  end(reason: 'interrupted' | 'idle'): void;
  closeCurrent(reason: 'rejoin-failed'): void;
  /** Retires the line's current relay as `rejoin-failed`, leaving the call to end through `endLine`. */
  retire(): void;
  /** Fails the line's current relay at the microphone step. */
  fail(message: string): void;
  /** Ends the call with no relay to close; `outcome` (default `rejoin-failed`) decides its end cue. */
  endLine(patch: Partial<VoiceCallState>, outcome?: VoiceCallOutcome): void;
  publish(patch: Partial<VoiceCallState>): void;
  armRejoin(): void;
  /** The native engine can resume after an interruption, so a live call may hold. */
  canResume(): boolean;
  /** Consult runs on the line's thread, with lost ends recovered, for the whole call rather than one relay. */
  consultRuns(listener: (signal: ConsultRunSignal) => void): () => void;
  /** A new relay needs the connection retired first (`VoiceRelayTransitions.needsReconnect`). */
  needsReconnect(): boolean;
  /** Stops the engine if this call still owns it (no newer start claimed it), as a resume finishing after the end restarted it. */
  stopEngine(): void;
};

/**
 * One user call across the relays it rejoins through: its thread, identity
 * and continuity state. It owns the call's timers (rejoin waits, the hold
 * window, the stability window, the idle limit), the connection hold that keeps the socket
 * while no relay listens, and the interruption watch on the audio engine. Ending the line drops all of them.
 */
export class VoiceCallLine {
  /** Ready at least once: only a call that was live holds or rejoins. */
  live = false;
  ended = false;
  /** Other audio has the audio session, from `began` until a confirmed resume, the hold window or the end. */
  held = false;
  /** A resume for the held call is with the engine; a newer `began` supersedes it. */
  private resuming = false;
  /** Rejoin attempts spent from the current budget; also the attempt number diagnostics show. */
  attempts = 0;
  /** The last retryable attempt failure, so running out after a blocked admission still offers Reconnect. */
  lastFailure: { category: VoiceFailureCategory; message: string } | null = null;
  /** The relay the current hold paused; only it resumes, so a successor never gets a second cue or count. */
  heldOn: VoiceRelaySession | null = null;
  /** Advances on every hold change and on the end, so a resume finishing late can tell it is stale. */
  holdToken = 0;
  /** The epoch of the latest engine start of this call: its token of engine ownership (`VoiceAudioEngine`). */
  engineEpoch: number | undefined;
  private tick: unknown;
  private windowTimer: unknown;
  /** When the running window started and how long it had; what was left when a hold paused it. */
  private windowFrom = 0;
  private windowMs = 0;
  private windowLeft: number | null = null;
  private holdTimer: unknown;
  private stableTimer: unknown;
  private connectionHold: (() => void) | null = null;
  private readonly stopWatch: () => void;
  readonly idle: VoiceIdleClock;
  private stopWork: (() => void) | null = null;

  constructor(readonly callId: number, readonly sessionKey: string, readonly threadLabel: string, readonly expectedSessionId: string | undefined,
    private readonly policy: VoiceContinuity, private readonly timers: VoiceTimers, private readonly audio: VoiceAudio, private readonly host: VoiceLineHost) {
    this.idle = new VoiceIdleClock(policy.idleMs, timers, () => host.relay()?.session.awaitingReply === true, () => host.end('idle'));
    // Interruptions alone where the bridge offers it, so the call does not carry a second frame stream.
    const heard = (event: VoiceInterruptionEvent) => { if (!this.ended) this.onInterruption(event); };
    this.stopWatch = audio.subscribeInterruptions?.(heard) ?? audio.subscribe(event => { if (event.type === 'interruption') heard(event); });
  }

  get rejoins() { return this.policy.rejoinDelaysMs.length > 0; }
  get holds() { return this.policy.holdMs > 0; }

  /** Keeps the socket while no relay listens: any Talk listener makes the connection's call live, so it is held through background. */
  holdConnection(subscribe: () => () => void) { if (!this.connectionHold && !this.ended) this.connectionHold = subscribe(); }
  releaseConnection() { const release = this.connectionHold; this.connectionHold = null; release?.(); }

  /** Arms the next rejoin attempt; false once the budget is spent. A pending attempt is kept. */
  scheduleRejoin(run: () => void) {
    if (this.ended) return false;
    if (this.tick !== undefined) return true;
    const delay = this.policy.rejoinDelaysMs[this.attempts];
    if (delay === undefined) return false;
    this.attempts += 1;
    this.tick = this.timers.setTimeout(() => { this.tick = undefined; run(); }, delay);
    return true;
  }

  /**
   * What an interruption does: `ended` resumes a held call only on the system's advice, else ends it; `began`
   * holds a live call that may hold where the engine can resume (`canResume`), else ends it if still owned.
   */
  interruption(event: VoiceInterruptionEvent, canResume: boolean): 'hold' | 'resume' | 'end' | 'end-owned' | 'none' {
    // Resuming needs the id the engine fences its resume with; an end without one cannot resume safely.
    if (event.phase === 'ended') return !this.held || this.resuming ? 'none' : event.shouldResume === true && event.id !== undefined ? 'resume' : 'end';
    // A newer interruption during a resume supersedes it and holds again.
    if (this.held) return this.resuming ? 'hold' : 'none';
    return this.live && this.holds && canResume ? 'hold' : 'end-owned';
  }

  /** Other audio took or gave back the session; `interruption` decides what that does. */
  private onInterruption(event: VoiceInterruptionEvent) {
    if (!this.host.active()) return;
    const relay = this.host.relay();
    switch (this.interruption(event, this.host.canResume())) {
      // The call stays held, with its deadline, until the engine confirms the resume.
      case 'resume': this.resuming = true; void this.resumeAfterHold(event.id!); return;
      case 'end': this.host.end('interrupted'); return;
      // Not holdable: ends as before, unless a newer start owns the bar or nothing attached.
      case 'end-owned': if (relay && relay.owned && (this.live || relay.session.attached)) this.host.end('interrupted'); return;
      case 'hold':
        if (!this.beginHold(() => { if (this.host.current()) this.host.end('interrupted'); })) return;
        // Between relays the hold is counted on the call's last relay; a newer interruption keeps the paused one.
        this.heldOn ??= relay?.session ?? null;
        this.heldOn?.hold();
        this.host.publish({ phase: 'held', notice: '' });
    }
  }

  /** A failed resume ends its call; a stale one does nothing (`resume`). */
  private async resumeAfterHold(id: number) {
    const outcome = await this.resume(this.audio, id, () => this.host.current(), () => this.host.stopEngine());
    if (outcome === 'stale') return;
    // The engine had nothing to resume and no newer interruption came: the call cannot come back.
    if (outcome === 'ignored') { this.host.end('interrupted'); return; }
    const relay = this.host.relay();
    const running = relay && !relay.session.retired ? relay : null;
    if (outcome !== 'resumed') {
      const message = errorText(outcome.error, 'The microphone could not restart after the interruption.');
      if (running) this.host.fail(message); else this.host.endLine({ phase: 'failed', message }, { kind: 'failed', category: 'mic-start' });
      return;
    }
    // A running relay publishes its phase once ready; an attempt still in flight keeps what is left of the window.
    if (running) { if (!running.session.ready) { this.host.publish({ phase: 'rejoining' }); this.armWindow(); } return; }
    this.host.publish({ phase: 'rejoining' });
    this.host.armRejoin();
  }

  /** Out of attempts or time: an attempt in flight is closed. */
  giveUp() {
    if (this.ended || !this.host.current()) return;
    const last = this.host.relay();
    last?.session.rejoinGaveUp();
    const inFlight = last && !last.session.retired ? last : null;
    // An unfinished close, or a Gateway with no room, blocks only an attempt really waiting for admission (or no attempt at all), not a sent create.
    const blocked = this.lastFailure && BLOCKED.has(this.lastFailure.category) && (!inFlight || inFlight.admitting) && this.host.needsReconnect() ? this.lastFailure.message : null;
    if (inFlight) {
      // An attempt past admission is closed; one waiting for it keeps the blocked close's Reconnect offer.
      if (blocked === null) { this.host.closeCurrent('rejoin-failed'); return; }
      this.host.retire();
    }
    this.host.endLine(giveUpState(blocked));
  }

  /** Starts the rejoin window, or carries on what a hold left of it, unless it is running (or the call is held); running out gives up. */
  armWindow() { this.startWindow(() => this.giveUp()); }

  private startWindow(expired: () => void) {
    if (this.windowTimer !== undefined || this.held || this.ended || this.policy.rejoinWindowMs <= 0) return;
    this.windowMs = this.windowLeft ?? this.policy.rejoinWindowMs;
    this.windowLeft = null;
    this.windowFrom = this.now();
    this.windowTimer = this.timers.setTimeout(() => { this.windowTimer = undefined; expired(); }, this.windowMs);
  }

  /** A hold pauses a running window, keeping what is left of it for the rejoin after the hold. */
  private pauseWindow() {
    if (this.windowTimer === undefined) return;
    this.windowLeft = Math.max(0, this.windowMs - (this.now() - this.windowFrom));
    this.stopWindow();
  }

  /** A ready relay ends the loss: the next loss gets a whole window. */
  private stopWindow(fresh = false) {
    this.timers.clearTimeout(this.windowTimer); this.windowTimer = undefined;
    if (fresh) this.windowLeft = null;
  }

  private now() { return this.timers.now?.() ?? globalThis.performance?.now?.() ?? Date.now(); }

  /** A relay became ready: the call is live, and staying ready for the stability window refills the budget. */
  ready() {
    this.live = true;
    this.stopWork ??= this.host.consultRuns(signal => { if (signal.sessionKey === this.sessionKey) this.idle.consult(signal); });
    this.lastFailure = null;
    this.stopWindow(true);
    this.timers.clearTimeout(this.stableTimer);
    this.stableTimer = this.timers.setTimeout(() => { this.stableTimer = undefined; this.attempts = 0; }, this.policy.stableMs);
  }

  /** The relay went away before it earned a fresh budget. */
  lost() { this.timers.clearTimeout(this.stableTimer); this.stableTimer = undefined; }

  /**
   * Starts the hold window; false if already held with no resume pending. A newer interruption during a resume
   * supersedes it and starts a fresh window. A pending rejoin attempt waits, unspent, for the hold to end.
   */
  beginHold(expired: () => void) {
    if (this.ended || (this.held && !this.resuming)) return false;
    if (!this.held) {
      this.pauseWindow();
      if (this.tick !== undefined) { this.timers.clearTimeout(this.tick); this.tick = undefined; this.attempts -= 1; }
    }
    this.held = true;
    this.resuming = false;
    this.holdToken += 1;
    this.timers.clearTimeout(this.holdTimer);
    this.holdTimer = this.timers.setTimeout(() => { this.holdTimer = undefined; expired(); }, this.policy.holdMs);
    return true;
  }

  /** The engine confirmed the resume; false if the call was not held. */
  private endHold() {
    if (!this.held) return false;
    this.held = false;
    this.resuming = false;
    this.holdToken += 1;
    this.timers.clearTimeout(this.holdTimer); this.holdTimer = undefined;
    return true;
  }

  /**
   * Asks the engine to resume after the hold that interruption `id` began. Whatever happened meanwhile wins: another hold, the end or a
   * newer call (`owned` false) makes it 'stale', and a resume that finished after the end stops the engine again
   * unless a newer call claimed it (`stopEngine`). Otherwise the failure, or 'resumed' with only the paused relay resumed.
   */
  async resume(audio: VoiceAudio, id: number, owned: () => boolean, stopEngine: () => void): Promise<'resumed' | 'ignored' | 'stale' | { error: unknown }> {
    const token = this.holdToken;
    let failure: { error: unknown } | null = null;
    let ignored = false;
    try { ignored = !(await audio.resumeAfterInterruption!(id)).resumed; } catch (error) { failure = { error }; }
    // Only a resume the engine confirmed after the end restarted it; an ignored or failed one needs no second stop.
    if (this.ended && !ignored && failure === null) stopEngine();
    if (this.ended || this.holdToken !== token || !owned()) return 'stale';
    this.resuming = false;
    if (ignored) return 'ignored';
    if (failure) return failure;
    this.endHold();
    const held = this.heldOn;
    this.heldOn = null;
    held?.resumed();
    return 'resumed';
  }

  /** Terminal and idempotent: every timer, the connection hold and both watches go. */
  end() {
    if (this.ended) return;
    this.ended = true;
    this.held = false;
    this.resuming = false;
    this.holdToken += 1;
    this.heldOn = null;
    for (const timer of [this.tick, this.holdTimer, this.stableTimer, this.windowTimer]) this.timers.clearTimeout(timer);
    this.tick = this.holdTimer = this.stableTimer = this.windowTimer = undefined;
    this.idle.stop();
    this.stopWork?.();
    this.releaseConnection();
    this.stopWatch();
  }
}

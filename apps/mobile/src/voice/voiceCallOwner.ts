import type { VoiceAudio } from '../../modules/vimicate-voice';
import type { TalkTransport } from './talkTransport';
import type { VoiceRelayTransitions } from './voiceRelayTransitions';
import { CLOSE_TIMEOUT_MS, VoiceRelayControl } from './voiceRelayControl';
import { INITIAL_VOICE_CALL as INITIAL, isActiveVoicePhase, PREVIOUS_CALL_CLOSED, type VoiceCallState } from './voiceCallState';
import { endOffersRestart, voiceEndMessage, type VoiceCallOutcome, type VoiceEndReason, type VoiceFailureCategory, type VoiceLossCause, type VoicePhase } from './voiceCallMessages';
import { failureRejoins, lossOf, lossOutcome, VOICE_CONTINUITY, VoiceCallLine, type VoiceContinuity, type VoiceLineHost } from './voiceCallLine';
import { VoiceRelaySession, type RelayPhasePatch, type VoiceTimers } from './voiceRelaySession';
import { VoiceCallStore } from './voiceCallStore';
import { admitVoiceRelay, type VoiceAdmissionHost, type VoiceCallRelay } from './voiceRelayAdmission';
import { voiceAudioEngine, type VoiceAudioEngine } from './voiceAudioEngine';

export type { VoiceCallState, VoiceContinuity, VoiceEndReason, VoicePhase, VoiceTimers };
export { GATEWAY_FULL, isActiveVoicePhase, PREVIOUS_CALL_CLOSED, PREVIOUS_CALL_CLOSING } from './voiceCallState';
export { VOICE_CONTINUITY } from './voiceCallLine';
export { READY_TIMEOUT_MS } from './voiceRelaySession';
export { ADMISSION_WAIT_MS, CLOSE_TIMEOUT_MS, CREATE_TIMEOUT_MS, LATE_CREATE_WINDOW_MS } from './voiceRelayControl';

const defaultTimers: VoiceTimers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };
type Call = VoiceCallRelay;
/** The call's sounds, played through its own output. */
export type VoiceCues = { ready?: string; end?: string };

/**
 * Owns the one Live Voice call app-wide. Every start and end takes a new
 * intent generation; starts run one at a time and a superseded start abandons
 * at its next step, closing any relay it created, so overlapping switches
 * cannot leave a second live call. A call starts only when the Gateway
 * enforces the voice route for that exact thread generation. It binds to one
 * session route, and each relay to the connection revision captured when it
 * was created.
 *
 * A call that has been live survives transient losses (`VoiceCallLine`): a
 * lost connection, a Gateway close or error, or an unanswered append retires
 * the relay but keeps the engine and socket, and the call rejoins the same
 * thread through the same admission rules on a bounded schedule. Other audio
 * holds the call until the system says it ended. Hang-up, switch, removed
 * thread, refused route or permission, an expired hold, a spent budget and the idle limit stay final.
 */
export class VoiceCallOwner {
  /** What the UI reads (`VoiceCallStore`). */
  private readonly store = new VoiceCallStore();
  private call: Call | null = null;
  /** The user's current call, across its relays; ended once the call is final. */
  private line: VoiceCallLine | null = null;
  private intent = 0;
  /** The latest start not adopting the live call: the call it leaves ends with no end cue. */
  private moved = 0;
  /** One per user call, never reused; a call keeps its identity across rejoins. */
  private calls = 0;
  private starts: Promise<void> = Promise.resolve();
  /** Route reads, admission and closes on this connection, through one transitions guard. */
  private readonly relays: VoiceRelayControl;
  private readonly transitions: VoiceRelayTransitions;

  /** Shared engine owner; relays and lines reach the audio through it. */
  private readonly engine: VoiceAudioEngine;

  /** `cues.ready` plays once per readiness (start, rejoin, resume), `cues.end` when the call itself ends. */
  constructor(private readonly transport: TalkTransport, private readonly audio: VoiceAudio, private readonly timers: VoiceTimers = defaultTimers, private readonly cues: VoiceCues = {},
    private readonly continuity: VoiceContinuity = VOICE_CONTINUITY) {
    this.engine = voiceAudioEngine(audio);
    this.relays = new VoiceRelayControl(transport, timers, () => this.retractReconnectIfSettled());
    this.transitions = this.relays.transitions;
  }

  getSnapshot = this.store.getSnapshot;
  getLevel = this.store.getLevel;
  subscribe = this.store.subscribe;
  subscribeLevel = this.store.subscribeLevel;
  private get state() { return this.store.state; }

  /** Starts a call bound to `sessionKey`; a call bound elsewhere ends first. */
  start(sessionKey: string, threadLabel: string, expectedSessionId?: string) {
    const intent = ++this.intent;
    // Same thread: the call in progress, a rejoin too, adopts this intent.
    const line = this.line;
    if (line && !line.ended && line.sessionKey === sessionKey && isActiveVoicePhase(this.state.phase) && this.call?.line === line) this.call.intent = intent; else this.moved = intent;
    const run = this.starts.then(() => this.runStart(intent, sessionKey, threadLabel, expectedSessionId));
    this.starts = run.catch(() => undefined);
    return run;
  }

  /** Explicit End, and every non-failure end. Takes effect at once; idempotent. `cue` false: no end cue (a torn-down shell). */
  async end(reason: VoiceEndReason = 'user', cue = true) {
    this.intent += 1;
    this.moved = 0; // a hang-up cancels a move not yet run
    await this.closeCurrent(reason, cue);
  }

  /**
   * Retires the relay as soon as its connection's socket retires, straight from the transport, so a call
   * running in the background (where UI status is not published) still rejoins, or ends and releases the mic.
   */
  watchConnection() {
    return this.transport.subscribeConnectionRetired?.(() => {
      const call = this.call;
      if (call && !call.session.retired && isActiveVoicePhase(this.state.phase) && !this.authorityHolds(call)) this.connectionLost(call);
    }) ?? (() => undefined);
  }

  /** A removed thread ends the call; a lost connection retires the relay. */
  observe({ threadPresent }: { threadPresent: (sessionKey: string) => boolean }) {
    // Refreshing the guard lets it notice a retired socket (error, close or a new revision) and retract Reconnect.
    this.transitions.refresh();
    const line = this.line;
    if (!line || line.ended || !isActiveVoicePhase(this.state.phase)) return;
    if (!threadPresent(line.sessionKey)) { void this.end('thread-removed'); return; }
    const call = this.call;
    if (call && !call.session.retired && !this.authorityHolds(call)) this.connectionLost(call);
  }

  /**
   * Rechecks the guard right before the shell restarts a call: true only while an
   * earlier relay transition is still unresolved, or the Gateway last had no room,
   * so the restart must reconnect first. When it has settled since, the call can start without a reconnect.
   */
  reconnectStillNeeded() {
    this.retractReconnectIfSettled();
    return this.state.reconnectSuggested;
  }

  /** Clears a passing notice of a live call, only if that call still shows exactly that notice. */
  clearNotice(callId: number, notice: string) {
    if (this.state.callId === callId && this.state.notice === notice && notice) this.publish({ notice: '' });
  }

  /** Clears an ended or failed call's bar. */
  dismiss() {
    if (isActiveVoicePhase(this.state.phase) || this.state.phase === 'ending') return;
    this.call = null;
    this.publish(INITIAL);
  }

  private async runStart(intent: number, sessionKey: string, threadLabel: string, expectedSessionId: string | undefined) {
    if (intent !== this.intent) return;
    // An earlier call's end cue stops the engine before this call can start it.
    this.engine.finish();
    const current = this.line;
    if (current && !current.ended && isActiveVoicePhase(this.state.phase)) {
      // Same thread: the live call carries on (`start` gave it this intent), and asking for it shows the user is there.
      if (current.sessionKey === sessionKey) { if (this.call) this.call.intent = intent; current.idle.active(); return; }
      await this.closeCurrent('switched');
      if (intent !== this.intent) return;
    }
    this.calls += 1;
    const line: VoiceCallLine = new VoiceCallLine(this.calls, sessionKey, threadLabel, expectedSessionId, this.continuity, this.timers, this.engine, this.lineHost(() => line));
    this.line?.end();
    this.line = line;
    const call = this.relay(line, intent);
    this.publish({ ...INITIAL, phase: 'requesting-permission', sessionKey, callId: line.callId, threadLabel });
    await this.connectRelay(call);
  }

  /** A new relay for `line`, current from now on. */
  private relay(line: VoiceCallLine, intent: number): Call {
    const call: Call = { session: new VoiceRelaySession(line.sessionKey, this.engine.nextEpoch(), this.transport, this.engine, this.timers, this.host(() => call), this.cues.ready, line.attempts),
      revision: this.transport.connectionRevision(), intent, line };
    this.call = call;
    return call;
  }

  /** Every relay, first or rejoining, is admitted the same way (`admitVoiceRelay`). */
  private connectRelay(call: Call) { return admitVoiceRelay(call, this.audio, this.transport, this.relays, this.admission); }
  private readonly admission: VoiceAdmissionHost = { owns: call => this.owns(call), authorityHolds: call => this.authorityHolds(call), abandon: call => this.abandon(call),
    fail: (call, ...rest) => this.fail(call, ...rest), connectionLost: call => this.connectionLost(call), publish: patch => this.publish(patch) };

  private async closeCurrent(reason: VoiceEndReason, cue = true) {
    const call = this.call;
    if (!isActiveVoicePhase(this.state.phase)) return;
    // Between relays there is nothing to close: the call ends here.
    if (!call || call.session.retired) {
      if (!this.line || this.line.ended) return;
      if (reason === 'idle') call?.session.endedIdle();
      this.endLine(this.line, { phase: 'ended', message: voiceEndMessage(reason), endReason: reason, restartOffered: endOffersRestart(reason) }, { kind: reason }, cue);
      return;
    }
    // Committed before 'ending' is published, so nothing a subscriber sets off can claim the call first.
    this.terminate(call, { kind: reason }, false, cue);
    this.publish({ phase: 'ending' });
    const relay = call.session.relaySessionId;
    // Bounded: an unanswered close stays tracked and keeps the next create waiting.
    if (relay && this.authorityHolds(call)) await this.relays.deadline(this.relays.closeRelay(relay), CLOSE_TIMEOUT_MS);
    if (this.call === call) this.publish({ phase: 'ended', message: voiceEndMessage(reason), endReason: reason, restartOffered: endOffersRestart(reason), notice: '' });
  }

  /** A superseded start retires its own call; the newer intent publishes its own state. */
  private abandon(call: Call) {
    if (!this.terminate(call, { kind: 'superseded' })) return;
    const relay = call.session.relaySessionId;
    if (relay && this.authorityHolds(call)) void this.relays.closeRelay(relay);
  }

  /**
   * `category` names the failed step for `:diagnostics voice`; `message` is what the bar shows. The failure is
   * recorded even when a newer intent is pending; only a call that still owns the bar shows it.
   */
  private fail(call: Call, category: VoiceFailureCategory, message: string, permissionDenied = false, reconnectSuggested = false) {
    const shows = this.owns(call);
    const rejoins = failureRejoins(category) && this.rejoins(call);
    const loss = rejoins && call.session.ready ? lossOf(category) : null;
    if (rejoins) call.line.holdConnection(this.connectionHold);
    if (!this.terminate(call, loss ? { kind: 'lost', cause: loss } : { kind: 'failed', category }, rejoins)) return;
    const relay = call.session.relaySessionId;
    if (relay && this.authorityHolds(call)) void this.relays.closeRelay(relay);
    if (rejoins) { call.line.lastFailure = { category, message }; this.continueCall(call.line); return; }
    if (shows) this.publish({ phase: 'failed', message, permissionDenied, reconnectSuggested, restartOffered: reconnectSuggested, notice: '' });
  }

  /** Nothing can be closed on a lost connection, and no late answer arrives. A live call rejoins. */
  private connectionLost(call: Call) {
    this.lose(call, 'disconnected', () => { if (this.call === call) this.publish({ phase: 'ended', message: voiceEndMessage('disconnected'), endReason: 'disconnected', notice: '' }); });
  }

  /** A relay went away: a live call rejoins, else `final` publishes the end. The outcome is committed first. */
  private lose(call: Call, cause: VoiceLossCause, final: () => void, earlyFailure?: VoiceFailureCategory) {
    const rejoins = this.rejoins(call);
    if (rejoins) call.line.holdConnection(this.connectionHold);
    if (!this.terminate(call, lossOutcome(rejoins && call.session.ready, cause, earlyFailure), rejoins)) return;
    if (rejoins) this.continueCall(call.line); else final();
  }

  /** Only the bar's own live call with a rejoin budget rejoins. */
  private rejoins(call: Call) { return this.owns(call) && call.line.live && !call.line.ended && call.line.rejoins; }
  private readonly connectionHold = () => this.transport.subscribeTalkEvents(() => undefined);

  /** Between relays: show rejoining (unless held), arm the next attempt. */
  private continueCall(line: VoiceCallLine) {
    line.lost();
    if (!line.held) this.publish({ phase: 'rejoining', notice: '' });
    this.armRejoin(line);
  }

  private armRejoin(line: VoiceCallLine) {
    // A held call rejoins once the other audio is done.
    if (line.held) return;
    line.armWindow();
    if (!line.scheduleRejoin(() => this.queueRejoin(line))) line.giveUp();
  }

  /** Rejoins queue behind starts: no two relays are created at once. */
  private queueRejoin(line: VoiceCallLine) {
    const run = this.starts.then(async () => {
      // A start queued meanwhile for another thread owns the intent now: the call is moving, not rejoining.
      if (this.line !== line || line.ended || line.held || (this.call && (!this.call.session.retired || this.call.intent !== this.intent)) || !isActiveVoicePhase(this.state.phase)) return;
      // No connection yet: the attempt is spent with no relay or row.
      if (!this.transport.connected()) { this.armRejoin(line); return; }
      await this.connectRelay(this.relay(line, this.intent));
    });
    this.starts = run.catch(() => undefined);
  }

  /** Ends a call with no relay to close. */
  private endLine(line: VoiceCallLine, patch: Partial<VoiceCallState>, outcome: VoiceCallOutcome, cue = true) {
    if (line.ended) return;
    this.endAudio(line, outcome, this.call?.line === line ? this.call : null, cue);
    line.end();
    if (this.line === line) this.publish({ permissionDenied: false, reconnectSuggested: false, restartOffered: false, endReason: null, ...patch, notice: '' });
  }

  /** The owner's side of a call line's continuity (`VoiceLineHost`). */
  private lineHost(line: () => VoiceCallLine): VoiceLineHost {
    const relay = () => this.call?.line === line() ? this.call : null;
    return {
      current: () => this.line === line(),
      active: () => this.line === line() && isActiveVoicePhase(this.state.phase),
      relay: () => { const call = relay(); return call && { session: call.session, owned: call.intent === this.intent, admitting: call.admitting === true }; },
      end: reason => { if (this.line === line()) void this.closeCurrent(reason); },
      closeCurrent: reason => void this.closeCurrent(reason),
      retire: () => { const call = relay(); if (call) this.terminate(call, { kind: 'rejoin-failed' }, true); },
      fail: message => { const call = relay(); if (call) this.fail(call, 'mic-start', message); },
      endLine: (patch, outcome = { kind: 'rejoin-failed' }) => this.endLine(line(), patch, outcome),
      publish: patch => this.publish(patch),
      armRejoin: () => this.armRejoin(line()),
      canResume: () => typeof this.audio.resumeAfterInterruption === 'function',
      consultRuns: listener => this.transport.subscribeConsultRuns(line().sessionKey, listener),
      needsReconnect: () => this.transitions.needsReconnect(),
      stopEngine: () => this.engine.stopFor(line().engineEpoch),
    };
  }

  private host(call: () => Call) {
    return {
      // A held call shows that it is held, whatever phase its relay reaches meanwhile.
      publish: (patch: RelayPhasePatch) => {
        if (!this.owns(call())) return;
        const { phase, ...rest } = patch;
        this.publish(call().line.held || phase === undefined ? rest : patch);
      },
      captions: () => ({ user: this.state.user, assistant: this.state.assistant, phase: this.state.phase }),
      level: (rms: number) => this.store.setLevel(rms),
      fail: (category: VoiceFailureCategory, message: string) => this.fail(call(), category, message),
      ready: () => { const current = call(); if (!this.owns(current)) return; current.line.ready(); current.line.releaseConnection(); },
      starting: (epoch: number) => { call().line.engineEpoch = epoch; },
      heard: () => call().line.idle.active(),
      closedByGateway: (wasReady: boolean) => {
        const current = call();
        if (current.session.retired) return;
        // What ended the call follows from the event alone; whether the bar shows it follows from ownership.
        const shows = this.owns(current);
        this.lose(current, 'gateway-closed', () => {
          if (!shows) return;
          this.publish(wasReady ? { phase: 'ended', message: voiceEndMessage('gateway-closed'), endReason: 'gateway-closed', notice: '' }
            : { phase: 'failed', message: 'Live Voice closed before it was ready.', notice: '' });
        }, wasReady ? undefined : 'closed-before-ready');
      },
    };
  }

  private retractReconnectIfSettled() {
    if (!this.state.reconnectSuggested || this.transitions.needsReconnect()) return;
    this.publish({ reconnectSuggested: false, message: PREVIOUS_CALL_CLOSED });
  }

  /**
   * Retires `call`'s relay. Its outcome and phase are committed here, before any subscriber is
   * notified, so the first event to end a relay is the one recorded. False if it had already ended.
   * Unless the call `continues` in another relay, the call ends with it.
   */
  private terminate(call: Call, outcome: VoiceCallOutcome, continues = false, cue = true) {
    if (call.session.retired) return false;
    try { call.session.retire(outcome, this.phaseOf(call)); } finally { if (!continues) this.endAudio(call.line, outcome, call, cue); }
    if (!continues) call.line.end();
    return true;
  }

  /** Before `line.end()`: end cue then stop, or just stop (a move, an older line, `cue` false). */
  private endAudio(line: VoiceCallLine, outcome: VoiceCallOutcome, call: Call | null, cue: boolean) {
    const moved = this.line !== line || (call && this.moved > call.intent);
    this.engine.endCall(line.engineEpoch, cue && !moved ? this.cues.end : undefined, outcome, line.held, this.timers, r => call?.session.recordEndCue(r));
  }

  /** The phase a call is in, or null once another call's state has replaced it. */
  private phaseOf(call: Call) { return this.call === call ? this.state.phase : null; }
  private owns(call: Call) { return this.call === call && !call.session.retired && call.intent === this.intent; }
  private authorityHolds(call: Call) { return this.transport.connected() && this.transport.connectionRevision() === call.revision; }

  private publish(patch: Partial<VoiceCallState>) { this.store.publish(patch); }
}

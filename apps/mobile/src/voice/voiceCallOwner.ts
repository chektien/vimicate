import type { VoiceAudio } from '../../modules/vimicate-voice';
import { parseTalkRelaySession, talkCreateParams, talkOutcomeUnknown, talkRelayIdentity, type TalkTransport } from './talkTransport';
import type { VoiceRelayTransitions } from './voiceRelayTransitions';
import { CLOSE_TIMEOUT_MS, CREATE_TIMEOUT_MS, LATE_CREATE_WINDOW_MS, TIMED_OUT, VoiceRelayControl } from './voiceRelayControl';
import { errorText, GATEWAY_CLOSED_DRAINING, INITIAL_VOICE_CALL as INITIAL, isActiveVoicePhase, PREVIOUS_CALL_CLOSING, type VoiceCallState } from './voiceCallState';
import { voiceEndMessage, type VoiceCallOutcome, type VoiceEndReason, type VoiceFailureCategory, type VoiceLossCause, type VoicePhase } from './voiceCallMessages';
import { failureRejoins, lossOf, lossOutcome, VOICE_CONTINUITY, VoiceCallLine, type VoiceContinuity, type VoiceLineHost } from './voiceCallLine';
import { VoiceRelaySession, type RelayPhasePatch, type VoiceTimers } from './voiceRelaySession';
import { voiceStartDecision } from './voiceRoute';

export type { VoiceCallState, VoiceContinuity, VoiceEndReason, VoicePhase, VoiceTimers };
export { GATEWAY_CLOSED_DRAINING, isActiveVoicePhase, PREVIOUS_CALL_CLOSING } from './voiceCallState';
export { VOICE_CONTINUITY } from './voiceCallLine';
export { READY_TIMEOUT_MS } from './voiceRelaySession';
export { ADMISSION_WAIT_MS, CLOSE_TIMEOUT_MS, CREATE_TIMEOUT_MS, LATE_CREATE_WINDOW_MS } from './voiceRelayControl';

const defaultTimers: VoiceTimers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };
/** One relay of a call: `line` is the user's call it serves, which may outlive it and rejoin in another. */
type Call = { session: VoiceRelaySession; revision: number; intent: number; line: VoiceCallLine; admitting?: boolean };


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
 * thread, refused route or permission, an expired hold and a spent budget stay final.
 */
export class VoiceCallOwner {
  private state: VoiceCallState = INITIAL;
  private level = 0;
  private call: Call | null = null;
  /** The user's current call, across its relays; ended once the call is final. */
  private line: VoiceCallLine | null = null;
  private intent = 0;
  /** One per relay, never reused, so the reused native engine can fence each relay's playback. */
  private epochs = 0;
  /** One per user call, never reused; a call keeps its identity across rejoins. */
  private calls = 0;
  private starts: Promise<void> = Promise.resolve();
  /** Route reads, admission and closes on this connection, through one transitions guard. */
  private readonly relays: VoiceRelayControl;
  private readonly transitions: VoiceRelayTransitions;
  private listeners = new Set<() => void>();
  private levelListeners = new Set<() => void>();

  /** `readyCue` (optional) plays each time a call is ready: at start, after a rejoin and after a hold. */
  constructor(private readonly transport: TalkTransport, private readonly audio: VoiceAudio, private readonly timers: VoiceTimers = defaultTimers, private readonly readyCue?: string,
    private readonly continuity: VoiceContinuity = VOICE_CONTINUITY) {
    this.relays = new VoiceRelayControl(transport, timers, () => this.retractReconnectIfSettled());
    this.transitions = this.relays.transitions;
  }

  getSnapshot = () => this.state;
  getLevel = () => this.level;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  subscribeLevel = (listener: () => void) => { this.levelListeners.add(listener); return () => { this.levelListeners.delete(listener); }; };

  /** Starts a call bound to `sessionKey`; a call bound elsewhere ends first. */
  start(sessionKey: string, threadLabel: string, expectedSessionId?: string) {
    const intent = ++this.intent;
    // Same thread: the call in progress, a rejoin too, adopts this intent.
    const line = this.line;
    if (line && !line.ended && line.sessionKey === sessionKey && isActiveVoicePhase(this.state.phase) && this.call?.line === line) this.call.intent = intent;
    const run = this.starts.then(() => this.runStart(intent, sessionKey, threadLabel, expectedSessionId));
    this.starts = run.catch(() => undefined);
    return run;
  }

  /** Explicit End, and every non-failure end. Takes effect at once; idempotent. */
  async end(reason: VoiceEndReason = 'user') {
    this.intent += 1;
    await this.closeCurrent(reason);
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
   * Rechecks the guard right before the shell reconnects: true only while an
   * earlier relay transition is still unresolved. When it has settled since,
   * the suggestion is retracted and nothing is reconnected.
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
    const current = this.line;
    if (current && !current.ended && isActiveVoicePhase(this.state.phase)) {
      // Same thread: the live call carries on (`start` gave it this intent).
      if (current.sessionKey === sessionKey) { if (this.call) this.call.intent = intent; return; }
      await this.closeCurrent('switched');
      if (intent !== this.intent) return;
    }
    this.calls += 1;
    const line: VoiceCallLine = new VoiceCallLine(this.calls, sessionKey, threadLabel, expectedSessionId, this.continuity, this.timers, this.audio, this.lineHost(() => line));
    this.line?.end();
    this.line = line;
    const call = this.relay(line, intent);
    this.publish({ ...INITIAL, phase: 'requesting-permission', sessionKey, callId: line.callId, threadLabel });
    await this.connectRelay(call);
  }

  /** A new relay for `line`, current from now on. */
  private relay(line: VoiceCallLine, intent: number): Call {
    this.epochs += 1;
    const call: Call = { session: new VoiceRelaySession(line.sessionKey, this.epochs, this.transport, this.audio, this.timers, this.host(() => call), this.readyCue, line.attempts),
      revision: this.transport.connectionRevision(), intent, line };
    this.call = call;
    return call;
  }

  /** Every relay, first or rejoining, is admitted the same way. */
  private async connectRelay(call: Call) {
    const { sessionKey, expectedSessionId } = call.line;
    if (!this.audio.available) { this.fail(call, 'audio-unavailable', 'Live Voice needs a newer Vimicate build.'); return; }
    try {
      let permission = await this.audio.permission();
      if (permission === 'undetermined' && this.owns(call)) permission = await this.audio.requestPermission();
      if (!this.owns(call)) return this.abandon(call);
      if (permission !== 'granted') { this.fail(call, 'mic-permission', 'Microphone access is off for Vimicate. Turn it on in Settings to use Live Voice.', true); return; }
    } catch (error) { this.fail(call, 'mic-permission', errorText(error, 'Vimicate could not check microphone access.')); return; }
    if (!this.transport.connected()) { this.fail(call, 'not-connected', 'Connect to OpenClaw to start Live Voice.'); return; }
    if (!this.authorityHolds(call)) { this.connectionLost(call); return; }
    // A rejoin keeps showing it is rejoining.
    if (!call.line.live) this.publish({ phase: 'connecting' });
    const read = await this.relays.readRoute(sessionKey);
    if (!this.owns(call)) return this.abandon(call);
    const decision = voiceStartDecision(read, expectedSessionId);
    if (!decision.allowed) { this.fail(call, 'route-refused', decision.message); return; }
    this.publish({ workLine: decision.workLine, delegates: decision.delegates });
    call.admitting = true;
    await this.relays.prepareAdmission();
    call.admitting = false;
    if (!this.owns(call)) return this.abandon(call);
    // Decided from the guard as it is now, after the await: a close confirmed meanwhile admits, and a
    // failure is never published with a Reconnect it no longer needs. Only terminal evidence admits.
    if (!this.transitions.admitsCreate()) { this.fail(call, 'previous-call-closing', this.transitions.gatewayClosedPending() ? GATEWAY_CLOSED_DRAINING : PREVIOUS_CALL_CLOSING, false, true); return; }
    // Connection authority is rechecked immediately before the create leaves.
    if (!this.authorityHolds(call)) { this.connectionLost(call); return; }
    call.session.attach();
    const token = this.transitions.beginCreate();
    const create = this.transport.requestOwned('talk.session.create', talkCreateParams(sessionKey), LATE_CREATE_WINDOW_MS, late => this.relays.lateCreate(late, call.revision, token));
    let payload: unknown;
    try {
      payload = await this.relays.deadline(create, CREATE_TIMEOUT_MS);
    } catch (error) {
      // An unknown outcome stays unresolved until a late answer or the connection retires.
      if (!talkOutcomeUnknown(error)) this.transitions.settleCreate(token);
      this.fail(call, 'create-failed', errorText(error, 'OpenClaw could not start Live Voice.'));
      return;
    }
    if (payload === TIMED_OUT) {
      this.relays.followCreate(create, call.revision, token);
      this.fail(call, 'create-timeout', 'OpenClaw did not start Live Voice in time.');
      return;
    }
    const relaySessionId = talkRelayIdentity(payload);
    if (!this.owns(call)) {
      // Ended or superseded while the relay was created: close it, keeping any accepted work.
      if (relaySessionId && this.authorityHolds(call)) void this.relays.closeRelay(relaySessionId);
      if (relaySessionId) this.transitions.settleCreate(token);
      return this.abandon(call);
    }
    if (!this.authorityHolds(call)) { this.connectionLost(call); return; }
    // A success without a usable relay id may still have opened a relay nobody can close: it stays
    // unresolved until the connection retires.
    if (!relaySessionId) { this.fail(call, 'relay-unusable', 'OpenClaw did not start a voice relay.'); return; }
    this.transitions.settleCreate(token);
    // From here the call owns the relay; every way it ends closes it through the transitions.
    call.session.identify(relaySessionId);
    try { parseTalkRelaySession(payload); } catch (error) { this.fail(call, 'relay-unusable', errorText(error, 'OpenClaw started an unusable voice relay.')); return; }
    call.session.bind();
  }

  private async closeCurrent(reason: VoiceEndReason) {
    const call = this.call;
    if (!isActiveVoicePhase(this.state.phase)) return;
    // Between relays there is nothing to close: the call ends here.
    if (!call || call.session.retired) { if (this.line && !this.line.ended) this.endLine(this.line, { phase: 'ended', message: voiceEndMessage(reason), endReason: reason }); return; }
    // Committed before 'ending' is published, so nothing a subscriber sets off can claim the call first.
    this.terminate(call, { kind: reason });
    this.publish({ phase: 'ending' });
    const relay = call.session.relaySessionId;
    // Bounded: an unanswered close stays tracked and keeps the next create waiting.
    if (relay && this.authorityHolds(call)) await this.relays.deadline(this.relays.closeRelay(relay), CLOSE_TIMEOUT_MS);
    if (this.call === call) this.publish({ phase: 'ended', message: voiceEndMessage(reason), endReason: reason, notice: '' });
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
    if (shows) this.publish({ phase: 'failed', message, permissionDenied, reconnectSuggested, notice: '' });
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
      if (this.line !== line || line.ended || line.held || (this.call && !this.call.session.retired) || !isActiveVoicePhase(this.state.phase)) return;
      // No connection yet: the attempt is spent with no relay or row.
      if (!this.transport.connected()) { this.armRejoin(line); return; }
      // Only a reconnect frees a connection full of draining relays: say so, adding no row.
      if (this.transitions.blockedUntilRetired()) { line.giveUp(true); return; }
      await this.connectRelay(this.relay(line, this.intent));
    });
    this.starts = run.catch(() => undefined);
  }

  /** Ends a call with no relay to close; stops its engine. */
  private endLine(line: VoiceCallLine, patch: Partial<VoiceCallState>) {
    if (line.ended) return;
    line.end();
    void this.audio.stop().catch(() => undefined);
    if (this.line === line) this.publish({ permissionDenied: false, reconnectSuggested: false, endReason: null, ...patch, notice: '' });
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
      endLine: patch => this.endLine(line(), patch),
      publish: patch => this.publish(patch),
      armRejoin: () => this.armRejoin(line()),
      canResume: () => typeof this.audio.resumeAfterInterruption === 'function',
      admitsCreate: () => this.transitions.admitsCreate(),
      orphaned: () => !this.line || this.line === line() || this.line.ended,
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
      level: (rms: number) => this.setLevel(rms),
      fail: (category: VoiceFailureCategory, message: string) => this.fail(call(), category, message),
      ready: () => { const current = call(); if (!this.owns(current)) return; current.line.ready(); current.line.releaseConnection(); },
      closedByGateway: (wasReady: boolean) => {
        const current = call();
        if (current.session.retired) return;
        // The relay drains with no completion signal: the guard holds it unresolved until the connection retires.
        if (current.session.relaySessionId) this.transitions.recordGatewayClose(current.session.relaySessionId);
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
    if (!this.state.reconnectSuggested || !this.transitions.admitsCreate()) return;
    this.publish({ reconnectSuggested: false, message: 'The previous Live Voice call is out of the way. Try again.' });
  }

  /**
   * Retires `call`'s relay. Its outcome and phase are committed here, before any subscriber is
   * notified, so the first event to end a relay is the one recorded. False if it had already ended.
   * Unless the call `continues` in another relay, the call ends with it.
   */
  private terminate(call: Call, outcome: VoiceCallOutcome, continues = false) {
    if (call.session.retired) return false;
    call.session.retire(outcome, this.phaseOf(call), continues);
    if (!continues) call.line.end();
    return true;
  }

  /** The phase a call is in, or null once another call's state has replaced it. */
  private phaseOf(call: Call) { return this.call === call ? this.state.phase : null; }
  private owns(call: Call) { return this.call === call && !call.session.retired && call.intent === this.intent; }
  private authorityHolds(call: Call) { return this.transport.connected() && this.transport.connectionRevision() === call.revision; }

  /** A patch that changes nothing notifies nobody, so repeated relay facts do not re-render subscribers. */
  private publish(patch: Partial<VoiceCallState>) {
    if ((Object.keys(patch) as (keyof VoiceCallState)[]).every(key => Object.is(this.state[key], patch[key]))) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }

  private setLevel(rms: number) {
    // Quantized so the meter re-renders on visible changes only.
    const level = Math.round(Math.min(1, rms * 4) * 10) / 10;
    if (level === this.level) return;
    this.level = level;
    this.levelListeners.forEach(listener => listener());
  }
}

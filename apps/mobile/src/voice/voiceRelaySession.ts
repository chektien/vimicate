import type { VoiceAudio, VoiceAudioEvent } from '../../modules/vimicate-voice';
import { parseTalkEvent, type TalkEvent } from './talkEvents';
import type { ConsultRunSignal, TalkTransport } from './talkTransport';
import { appendCaption, emptyCaption, type VoiceCaption } from './voiceCaption';
import { beginVoiceUplinkCall } from '../diagnostics/voiceUplinkLedger';
import { APPEND_LIVENESS_MS, VoiceInputBudget } from './voiceInputBudget';
import { VoiceAppPulse } from './voiceAppPulse';
import { recordVoiceDrop, recordVoiceGaveUp } from '../diagnostics/voiceDropRecord';
import { VoiceOutputTurns } from './voiceOutputTurns';
import { SpokenWords } from './voiceSpokenWords';
import { VoiceReplyPhase, type ReplyPhase } from './voiceReplyPhase';
import { VoiceReadyCueGate } from './voiceReadyCueGate';
import type { VoiceEndCueResult } from '../diagnostics/voiceUplinkLedger';
import type { VoiceCallOutcome, VoiceFailureCategory, VoicePhase } from './voiceCallMessages';

/** `now` (optional, milliseconds) is the clock the playback watchdog measures with; tests supply a virtual one. */
export type VoiceTimers = { setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now?(): number };
export const READY_TIMEOUT_MS = 12_000;
const CONTROL_TIMEOUT_MS = 8_000;
const MAX_PRE_RELAY_EVENTS = 200;
/**
 * Reply audio plays in real time, so audio queued past its own length plus this long with no
 * playback completion is stuck: seen after an engine rebuild when switching apps (3 Dec iPhone,
 * 120 s in replying with nothing heard). It must hold on two checks a second apart.
 */
export const PLAYBACK_STALL_MS = 3_000;
const PLAYBACK_CHECK_MS = 1_000;
/** Resets in a row with no playback between them before the call ends instead. */
const MAX_PLAYBACK_RESETS = 2;

export type RelayPhasePatch = { phase?: ReplyPhase; user?: VoiceCaption; assistant?: VoiceCaption; notice?: string; audioRoute?: string };

/** What a relay session needs from the call owner. */
export interface VoiceRelayHost {
  publish(patch: RelayPhasePatch): void;
  captions(): { user: VoiceCaption; assistant: VoiceCaption; phase: string };
  level(rms: number): void;
  fail(category: VoiceFailureCategory, message: string): void;
  closedByGateway(wasReady: boolean): void;
  /** The relay is ready and its microphone running: the call is live on it. */
  ready(): void;
  /** The relay is starting the engine for its epoch: from now that epoch owns the engine. */
  starting(epoch: number): void;
  /** Someone spoke: words from the user, or reply audio that is heard. Never a chime, a level or a sound tag. */
  heard(): void;
}

/**
 * One call's relay: it routes only events for its own relay id (buffering
 * those that arrive before the create response), waits for `ready`, then
 * starts the microphone, appends audio within budget and plays reply audio by
 * turn. It never writes transcripts; the Gateway records the conversation.
 *
 * Phase comes from what is heard, not from queued audio; `VoiceReplyPhase`
 * owns it and each change is published once, after the engine has started.
 * From `ready` until it retires, the call reads its own thread's consult runs;
 * runs of any other session, and runs whose start it did not see, are
 * ignored. Without them (no frames reach this connection) the phase falls back
 * to the plain wait and its exits.
 * Reply audio that arrives before then is discarded unheard and its turn's
 * marks wait for a reliable boundary.
 *
 * While the call is held for other audio (`hold` to `resumed`), no frame is
 * appended, queued reply audio is dropped and new reply audio is discarded
 * the same way, and no phase is published. Audio interruptions themselves
 * belong to the call owner, which holds the call across relays.
 */
export class VoiceRelaySession {
  relaySessionId: string | null = null;
  ready = false;
  retired = false;
  /** Subscribed to Talk events and audio, from just before `talk.session.create`. */
  attached = false;
  private held = false;
  /** Reply audio plays only once the engine has started; earlier chunks would be dropped natively with no completion. */
  private engineStarted = false;
  private readonly phase: VoiceReplyPhase;
  private readonly words = new SpokenWords();
  private preRelay: unknown[] = [];
  private readyTimer: unknown;
  private cleanup: (() => void)[] = [];
  readonly output: VoiceOutputTurns;
  private readonly input: VoiceInputBudget;
  /** When the ready cue plays: see `VoiceReadyCueGate`. */
  private readonly cue: VoiceReadyCueGate;
  /** The latest engine rebuild, re-acknowledged on a reset; the watchdog's timer, confirmation and reset count. */
  private lastRestartId: number | undefined;
  private playbackCheck: unknown;
  private overdueChecks = 0;
  private overdueRevision = -1;
  private playbackResets = 0;
  /** This call's entry in `:diagnostics voice`. */
  private readonly uplink = beginVoiceUplinkCall();
  /** Whether the app itself kept running, from ready to retirement. */
  private readonly pulse: VoiceAppPulse;

  /** `epoch` tags this call's playback across the bridge; completions from other calls are ignored. */
  /** `readyCue` is a PCM16 chunk played once per readiness, once captured speech is confirmed getting through, so the user hears the call is live. */
  /** `rejoinAttempt` numbers a relay that rejoins a live call after a loss (0 for a call's first relay), for diagnostics. */
  constructor(readonly sessionKey: string, private readonly epoch: number, private readonly transport: TalkTransport, private readonly audio: VoiceAudio,
    private readonly timers: VoiceTimers, private readonly host: VoiceRelayHost, readyCue?: string, rejoinAttempt = 0) {
    if (rejoinAttempt > 0) this.uplink.call.rejoinAttempt(rejoinAttempt);
    this.phase = new VoiceReplyPhase(() => this.settle(), timers);
    this.cue = new VoiceReadyCueGate(readyCue, {
      queue: cue => { const queued = this.output.cue(cue); if (queued) this.watchPlayback(); return queued; },
      speaking: () => this.output.audible,
      count: fact => this.uplink.call.readyCue(fact),
    }, timers);
    const sink = {
      enqueuePlayback: (audioBase64: string, generation: number, sequence: number) => audio.enqueuePlayback(audioBase64, epoch, generation, sequence),
      flushPlayback: (generation: number) => audio.flushPlayback(epoch, generation),
    };
    this.output = new VoiceOutputTurns(sink, markName => this.acknowledgeMark(markName), audible => { this.phase.setAudible(audible); if (!audible) { this.cue.quiet(); this.host.heard(); } }, {
      overflowed: () => { this.uplink.call.replyOverflow(); this.host.publish({ notice: 'Reply audio overflowed, so that reply was cut short.' }); },
      recovered: () => this.uplink.call.replyRecovered(),
      skippedSilence: ms => this.uplink.call.silenceSkipped(ms),
      cuePlayed: () => this.cue.played(),
      cueRetired: () => this.cue.retired(),
    }, () => timers.now?.() ?? globalThis.performance?.now?.() ?? Date.now());
    this.pulse = new VoiceAppPulse(timers, ms => this.uplink.call.appStalled(ms));
    this.input = new VoiceInputBudget({
      uplink: this.uplink,
      stall: { stalled: () => this.pulse.stalled(), timers },
      append: (audioBase64, timestamp) => this.transport.request('talk.session.appendAudio', { sessionId: this.relaySessionId, audioBase64, timestamp }, APPEND_LIVENESS_MS),
      notice: notice => this.host.publish({ notice: notice === 'behind' ? 'Audio fell behind. Repeat the last part.' : 'Audio caught up. Repeat the last part if it was cut off.' }),
      failed: () => this.host.fail('append-failed', 'The voice connection stopped responding, so the call ended.'),
      delivered: index => this.cue.acknowledged(index),
    });
  }

  /** Subscribes before `talk.session.create` so no early event is lost. */
  attach() {
    this.attached = true;
    this.cleanup.push(this.transport.subscribeTalkEvents(payload => this.onTalkPayload(payload)));
    this.cleanup.push(this.audio.subscribe(event => this.onAudioEvent(event)));
  }

  /** Records the relay identity; it must be closable even if the rest of the result is rejected. */
  identify(relaySessionId: string) { this.relaySessionId = relaySessionId; }

  /** The create result was accepted: wait for ready and replay buffered events. */
  bind() {
    this.readyTimer = this.timers.setTimeout(() => {
      if (!this.retired && !this.ready) this.host.fail('ready-timeout', 'Live Voice did not become ready in time.');
    }, READY_TIMEOUT_MS);
    const buffered = this.preRelay;
    this.preRelay = [];
    for (const payload of buffered) this.onTalkPayload(payload);
  }

  /**
   * Ends this relay once; its outcome and the phase it ended in (null when unknown) go to `:diagnostics voice`.
   * The engine is left running: the call owner stops it, or keeps it for a call that rejoins in another relay.
   */
  retire(outcome: VoiceCallOutcome, phase: VoicePhase | null) {
    if (this.retired) return;
    this.retired = true;
    this.uplink.call.recordOutcome(outcome, phase);
    this.pulse.stop();
    this.timers.clearTimeout(this.playbackCheck); this.playbackCheck = undefined;
    try {
      recordVoiceDrop(this.uplink.call.counts);
      this.timers.clearTimeout(this.readyTimer);
      this.cue.cancel();
      this.input.retire();
      this.output.dispose();
      this.phase.dispose();
      this.preRelay = [];
      this.host.level(0);
    } finally {
      // Listeners and the microphone are released whatever earlier teardown did, each step on its own.
      for (const cleanup of this.cleanup.splice(0)) { try { cleanup(); } catch { /* keep releasing the rest */ } }
    }
  }

  /** Other audio took the session: stop sending, drop what is queued to play, and wait. Counted even after retirement, for the call's last relay. */
  hold() {
    this.uplink.call.held();
    if (this.retired || this.held) return;
    this.held = true;
    this.cue.cancel();
    this.output.dropQueued();
    this.host.level(0);
  }

  /**
   * The native engine resumed after a hold (its rebuild arrives as `.restarted`): audio flows again, and the
   * ready cue plays once audio sent from now on is acknowledged. Counted like `hold`.
   */
  resumed() {
    this.uplink.call.resumed();
    if (this.retired || !this.held) return;
    this.held = false;
    // An engine still starting begins the readiness once it has (`becomeReady`).
    if (!this.ready || !this.engineStarted) return;
    this.cue.begin(this.input.issued);
    this.cue.engineStarting();
    this.uplink.call.showPhase(this.phase.phase);
    this.host.publish({ phase: this.phase.phase });
  }

  /** The call ran out of rejoin attempts after this relay; diagnostics only. */
  rejoinGaveUp() { this.uplink.call.rejoinGaveUp(); recordVoiceGaveUp(); }

  /** The call ended for silence with this relay already gone; diagnostics only. */
  endedIdle() { this.uplink.call.endedIdle(); }

  get awaitingReply() { return this.phase.awaitingReply; }

  recordEndCue(result: VoiceEndCueResult) { this.uplink.call.endCue(result); }

  private onTalkPayload(payload: unknown) {
    if (this.retired) return;
    if (!this.relaySessionId || !this.readyTimerArmed()) {
      this.preRelay.push(payload);
      if (this.preRelay.length > MAX_PRE_RELAY_EVENTS) this.preRelay.shift();
      return;
    }
    const scoped = parseTalkEvent(payload);
    if (!scoped || scoped.relaySessionId !== this.relaySessionId) return;
    this.onTalkEvent(scoped.event);
  }

  private readyTimerArmed() { return this.readyTimer !== undefined; }

  private onTalkEvent(event: TalkEvent) {
    switch (event.type) {
      case 'ready': void this.becomeReady(); return;
      case 'audio': this.replyAudio(event.turnId, event.audioBase64); return;
      case 'clear': this.output.clear(event.turnId); return;
      case 'mark': this.output.mark(event.markName); return;
      case 'audioDone': this.output.ended(event.turnId); return;
      case 'transcript': this.transcript(event.role, event.text, event.final); return;
      // The Gateway runs consult and control tools itself; the call only shows the work and its end.
      case 'toolCall': if (this.ready) this.phase.awaitReply(); return;
      case 'error': this.host.fail('gateway-error', event.message); return;
      case 'close': this.host.closedByGateway(this.ready);
    }
  }

  private async becomeReady() {
    if (this.ready) return;
    this.ready = true;
    this.timers.clearTimeout(this.readyTimer);
    this.pulse.start();
    this.cleanup.push(this.transport.subscribeConsultRuns(this.sessionKey, signal => this.consultRun(signal)));
    // Frames can arrive before the start answers; their acknowledgment counts, but the cue waits for the engine. A held call hears it when it resumes instead.
    if (!this.held) this.cue.begin(this.input.issued);
    try {
      this.host.starting(this.epoch);
      const { route } = await this.audio.start(this.epoch);
      if (this.retired) return;
      this.engineStarted = true;
      this.input.captureStarted();
      // A hold and resume while the engine started cancelled the readiness begun above; a held call waits for its resume.
      if (!this.held) { this.cue.ensureBegun(this.input.issued); this.cue.engineStarting(); }
      this.uplink.call.showPhase(this.phase.phase);
      this.host.publish({ phase: this.phase.phase, audioRoute: route });
      this.host.ready();
    } catch (error) {
      this.host.fail('mic-start', error instanceof Error && error.message ? error.message.slice(0, 300) : 'The microphone could not start.');
    }
  }

  private onAudioEvent(event: VoiceAudioEvent) {
    if (this.retired) return;
    switch (event.type) {
      case 'frame':
        if (!this.ready || !this.relaySessionId || this.held) return;
        this.host.level(event.rms);
        this.input.send(event.audioBase64, event.timestampMs);
        return;
      case 'played':
        if (event.epoch !== this.epoch) return;
        if (event.generation === this.output.currentGeneration) this.playbackResets = 0;
        this.output.played(event.generation, event.sequence);
        return;
      case 'playback-overflow': if (event.epoch === this.epoch) this.output.nativeOverflow(event.generation); return;
      case 'route': this.host.publish({ audioRoute: event.route }); return;
      case 'interruption': return;
      // A rebuilt engine dropped queued reply audio unheard; retire it without acknowledging its marks.
      // The acknowledgment follows the retirement on the same ordered bridge, so audio sent before it stays refused natively.
      case 'engine':
        if (event.kind !== 'restarted') { this.host.fail('engine-stopped', `Audio stopped: ${event.message}`); return; }
        // First, so a cue the rebuild retires waits to replay until after the acknowledgment below. A rebuild of
        // an engine this relay has not started (a rejoin's predecessor's) or of a held one says nothing about its cue.
        if (this.engineStarted && !this.held) this.cue.engineStarting();
        this.output.dropQueued();
        this.input.engineRestarted();
        if (event.restartId !== undefined) { this.lastRestartId = event.restartId; this.audio.acknowledgeRestart?.(this.epoch, event.restartId); }
        return;
    }
  }

  private replyAudio(turnId: string | null, audioBase64: string) {
    if (!this.engineStarted || this.held) { this.output.discarded(turnId); return; }
    const heard = this.output.audibleSequence;
    this.output.audio(turnId, audioBase64);
    this.watchPlayback();
    if (this.output.audibleSequence !== heard) { this.phase.audibleQueued(); this.host.heard(); }
  }

  /** Checks queued audio once a second while any is queued; the check stops itself when the queue drains. */
  private watchPlayback() {
    if (this.playbackCheck !== undefined || this.retired || !this.output.hasQueuedAudio) return;
    this.playbackCheck = this.timers.setTimeout(() => { this.playbackCheck = undefined; this.checkPlayback(); }, PLAYBACK_CHECK_MS);
  }

  private checkPlayback() {
    if (this.retired) return;
    const { ms, cueOnly, revision } = this.output.overdue();
    // Only consecutive overdue checks of the same wait count: any progress or retirement starts again.
    if (revision !== this.overdueRevision) { this.overdueRevision = revision; this.overdueChecks = 0; }
    this.overdueChecks = ms > PLAYBACK_STALL_MS ? this.overdueChecks + 1 : 0;
    if (this.overdueChecks >= 2) {
      this.overdueChecks = 0;
      if (cueOnly) { this.uplink.call.cueReset(); this.cue.abandon(); this.output.dropQueued(); return; }
      this.playbackResets += 1;
      if (this.playbackResets > MAX_PLAYBACK_RESETS) { this.host.fail('playback-stalled', 'Reply audio stopped playing, so the call ended. Start it again to continue.'); return; }
      // Retire the stuck reply and let the next reply start the player afresh (or end the call if it
      // cannot start). Re-acknowledging the last rebuild is best effort: native reopens only for the
      // exact pending rebuild, so a rebuild JavaScript never heard of stays closed until the give-up.
      this.uplink.call.playbackReset();
      this.output.dropQueued();
      if (this.lastRestartId !== undefined) this.audio.acknowledgeRestart?.(this.epoch, this.lastRestartId);
      this.host.publish({ notice: 'Reply audio stalled, so Live Voice reset playback.' });
      return;
    }
    this.watchPlayback();
  }

  private transcript(role: 'user' | 'assistant', text: string, final: boolean) {
    if (!this.ready) return;
    const current = this.host.captions();
    const caption = appendCaption(current[role], text, final);
    if (role === 'assistant') { this.host.publish({ assistant: caption }); return; }
    if (this.words.heard(text, final)) this.host.heard();
    // A new utterance retires the previous reply's caption.
    const newUtterance = current.user.final || !current.user.text;
    this.host.publish({ user: caption, ...(newUtterance && !final ? { assistant: emptyCaption } : {}) });
    if (final) this.phase.awaitReply(); else this.phase.userPartial();
  }

  private consultRun(signal: ConsultRunSignal) {
    if (this.retired || signal.sessionKey !== this.sessionKey) return;
    this.uplink.call.consult(signal.kind, signal.recovered === true);
    if (signal.kind === 'start') this.phase.consultStarted(signal.runId); else this.phase.consultEnded(signal.runId, signal.recovered === true);
  }

  /** Phase changes publish only when they change something, so a stream of chunks does not re-render the footer. */
  private settle() {
    if (this.retired || !this.engineStarted || this.held) return;
    const phase = this.phase.phase;
    this.uplink.call.showPhase(phase);
    if (this.host.captions().phase !== phase) this.host.publish({ phase });
  }

  private acknowledgeMark(markName: string) {
    const relay = this.relaySessionId;
    if (!relay || this.retired) return;
    void this.transport.request('talk.session.acknowledgeMark', { sessionId: relay, markName }, CONTROL_TIMEOUT_MS).catch(() => undefined);
  }
}

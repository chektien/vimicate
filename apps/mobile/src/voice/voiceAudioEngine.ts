import type { MicrophonePermission, VoiceAudio, VoiceAudioEvent, VoiceControlEvent, VoiceInterruptionEvent, VoiceResumeResult } from '../../modules/vimicate-voice';
import type { VoiceEndCueResult } from '../diagnostics/voiceUplinkLedger';
import type { VoiceCallOutcome, VoiceFailureCategory } from './voiceCallMessages';
import type { VoiceTimers } from './voiceRelaySession';

/**
 * The most an ended call keeps the microphone for its end cue. The cue lasts 240 ms; the rest
 * covers output latency (Bluetooth adds about 200 ms) and the completion's trip across the bridge.
 */
export const END_CUE_WAIT_MS = 1_000;
const END_CUE_SEQUENCE = 1;

/** The call itself ended. A move to another thread or a superseded start is not an end: the new call's ready cue covers it. */
export const endCueApplies = (outcome: VoiceCallOutcome) => outcome.kind !== 'switched' && outcome.kind !== 'superseded' && outcome.kind !== 'lost';
/** Failures that leave no engine to play it: it never started, stopped itself, or cannot play. */
const ENGINE_GONE: ReadonlySet<VoiceFailureCategory> = new Set(['audio-unavailable', 'mic-permission', 'mic-start', 'engine-stopped', 'playback-stalled']);
/** Other audio does not hold the session (an interruption ends a call the same way) and the engine is not gone. */
export const endCuePlayable = (outcome: VoiceCallOutcome, held: boolean) =>
  !held && outcome.kind !== 'interrupted' && !(outcome.kind === 'failed' && ENGINE_GONE.has(outcome.category));

/**
 * The one owner of the shared native audio engine; every call owner, relay and call line reaches the
 * engine through it, and only it stops the engine. One exists per `VoiceAudio` (`voiceAudioEngine`), so
 * a remounted shell's new call owner shares it with the old one.
 *
 * Epochs are numbered here, never reused across owners. A start claims the engine for its epoch the
 * moment it is dispatched, as native switches its playback epoch synchronously. That epoch is the
 * token of ownership: `stopFor` and `endCall` act only for the epoch that last claimed the engine, so a
 * late stop of an ended or replaced call can never stop a newer one. It hears every notice but frames
 * while the engine runs, so it knows a rebuild that no relay acknowledged (no relay listens between
 * relays) and acknowledges it before an end cue, which native would otherwise refuse.
 *
 * The end cue plays through the call's own output in a generation past all the call used, then the engine
 * stops on its completion, at `END_CUE_WAIT_MS`, or at once when an interruption, rebuild or native stop
 * means it cannot complete. A start cuts a pending end cue short, stopping first.
 */
export class VoiceAudioEngine implements VoiceAudio {
  private epochs = 0;
  /** The epoch that last claimed the engine, and whether it runs. */
  private current: number | null = null;
  private state: 'stopped' | 'starting' | 'running' = 'stopped';
  private interrupted = false;
  /** The newest playback generation dispatched in `current`. */
  private generation = 0;
  /** A rebuild in `current` that nothing acknowledged yet, and the last one acknowledged (a relay hears it before this owner). */
  private unacknowledged: number | null = null;
  private acknowledged: number | null = null;
  private unwatch: (() => void) | null = null;
  private cue: { epoch: number; generation: number; complete: (result: VoiceEndCueResult) => void } | null = null;

  constructor(private readonly audio: VoiceAudio) {}

  get available() { return this.audio.available; }
  /** Forwarded when used; whether a call may hold is the native module's own capability (`VoiceAudio.resumeAfterInterruption`). */
  resumeAfterInterruption(id: number): Promise<VoiceResumeResult> {
    return this.audio.resumeAfterInterruption ? this.audio.resumeAfterInterruption(id) : Promise.resolve({ resumed: false });
  }

  nextEpoch() { return this.epochs += 1; }
  permission(): Promise<MicrophonePermission> { return this.audio.permission(); }
  requestPermission(): Promise<MicrophonePermission> { return this.audio.requestPermission(); }

  async start(epoch: number) {
    this.finish();
    if (this.state === 'stopped') { this.interrupted = false; this.watch(); }
    if (this.current !== epoch) { this.generation = 0; this.unacknowledged = null; this.acknowledged = null; }
    this.current = epoch;
    if (this.state === 'stopped') this.state = 'starting';
    try {
      const result = await this.audio.start(epoch);
      if (this.current === epoch && this.state === 'starting') this.state = 'running';
      return result;
    } catch (error) {
      // Native tore down what it started without an engine notice: an end cue armed meanwhile cannot play.
      if (this.cue?.epoch === epoch) this.cue.complete('lost');
      // Otherwise the call's failure stops it through `stopFor`.
      else if (this.current === epoch && this.state === 'starting') this.state = 'stopped';
      throw error;
    }
  }

  enqueuePlayback(audioBase64: string, epoch: number, generation: number, sequence: number) {
    if (epoch === this.current) this.generation = Math.max(this.generation, generation);
    this.audio.enqueuePlayback(audioBase64, epoch, generation, sequence);
  }

  flushPlayback(epoch: number, generation: number) {
    if (epoch === this.current) this.generation = Math.max(this.generation, generation);
    this.audio.flushPlayback(epoch, generation);
  }

  acknowledgeRestart(epoch: number, restartId: number) {
    if (epoch === this.current) { this.acknowledged = restartId; if (restartId === this.unacknowledged) this.unacknowledged = null; }
    this.audio.acknowledgeRestart?.(epoch, restartId);
  }

  subscribe(listener: (event: VoiceAudioEvent) => void) { return this.audio.subscribe(listener); }
  subscribeInterruptions(listener: (event: VoiceInterruptionEvent) => void) {
    return this.audio.subscribeInterruptions?.(listener) ?? this.audio.subscribe(event => { if (event.type === 'interruption') listener(event); });
  }

  /** Unconditional, for the `VoiceAudio` shape only; calls stop through `stopFor` or `endCall`. */
  async stop() { this.finish(); this.halt(); }

  /** Stops the engine for the call whose latest start was `epoch`, unless a newer start claimed it since. */
  stopFor(epoch: number | undefined) {
    if (epoch === undefined || epoch !== this.current) return;
    if (this.cue) this.finish(); else this.halt();
  }

  /**
   * The call whose latest start was `epoch` ended with `outcome`: plays `cue` first when the end applies (`endCueApplies`)
   * and the engine can still play it (`endCuePlayable`, `held` by other audio or not, running and not interrupted),
   * then stops. Nothing when a newer start claimed the engine.
   */
  endCall(epoch: number | undefined, cue: string | undefined, outcome: VoiceCallOutcome, held: boolean, timers: VoiceTimers, record: (result: VoiceEndCueResult) => void) {
    const sound = endCueApplies(outcome) ? cue : undefined;
    const playable = endCuePlayable(outcome, held) && epoch !== undefined && epoch === this.current && this.state !== 'stopped' && !this.interrupted;
    if (sound !== undefined && playable) { this.playThenStop(sound, epoch, timers, record); return; }
    if (sound !== undefined) record('skipped');
    this.stopFor(epoch);
  }

  /** A pending end cue stops the engine now. */
  finish() { this.cue?.complete('cut'); }

  private playThenStop(audioBase64: string, epoch: number, timers: VoiceTimers, record: (result: VoiceEndCueResult) => void) {
    this.finish();
    const generation = this.generation + 1;
    let timer: unknown;
    const complete = (result: VoiceEndCueResult) => {
      if (this.cue?.complete !== complete) return;
      this.cue = null;
      timers.clearTimeout(timer);
      record(result);
      this.halt();
    };
    this.cue = { epoch, generation, complete };
    timer = timers.setTimeout(() => complete('timeout'), END_CUE_WAIT_MS);
    // Dispatched after every refused buffer of the rebuild, so only the cue gets through.
    if (this.unacknowledged !== null) this.acknowledgeRestart(epoch, this.unacknowledged);
    this.enqueuePlayback(audioBase64, epoch, generation, END_CUE_SEQUENCE);
  }

  private watch() {
    const listener = (event: VoiceControlEvent) => this.observe(event);
    this.unwatch ??= this.audio.subscribeControl?.(listener) ?? this.audio.subscribe(event => { if (event.type !== 'frame') listener(event); });
  }

  private observe(event: VoiceControlEvent) {
    const cue = this.cue;
    switch (event.type) {
      case 'played': if (cue && event.epoch === cue.epoch && event.generation === cue.generation && event.sequence === END_CUE_SEQUENCE) cue.complete('played'); return;
      case 'interruption': if (event.phase === 'began') { this.interrupted = true; cue?.complete('lost'); } return;
      case 'engine':
        // A rebuild drops what was queued; a failure means native stopped the engine itself.
        if (event.kind === 'failed') this.state = 'stopped';
        else { this.interrupted = false; if (event.restartId !== undefined && event.restartId !== this.acknowledged) this.unacknowledged = event.restartId; }
        cue?.complete('lost');
        return;
      default:
    }
  }

  private halt() {
    this.state = 'stopped';
    this.interrupted = false;
    this.unacknowledged = null;
    this.acknowledged = null;
    const unwatch = this.unwatch;
    this.unwatch = null;
    unwatch?.();
    void this.audio.stop().catch(() => undefined);
  }
}

const engines = new WeakMap<VoiceAudio, VoiceAudioEngine>();
/** The engine owner of `audio`, shared by everything that uses it. */
export function voiceAudioEngine(audio: VoiceAudio) {
  let engine = engines.get(audio);
  if (!engine) { engine = new VoiceAudioEngine(audio); engines.set(audio, engine); }
  return engine;
}

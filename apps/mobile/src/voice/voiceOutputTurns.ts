import { isAudibleChunk } from './voiceAudibility';

/**
 * Turn-scoped reply playback. Audio for a new turn replaces the old turn's
 * playback, a `clear` for the playing turn (or for no named turn) stops it.
 * Every queued chunk carries the playback generation and a sequence number
 * across the native bridge; a mark is acknowledged only once the chunk queued
 * before it has played (or at once when nothing is playing), so a late
 * completion from flushed audio can never acknowledge a newer turn's mark.
 * It never asks the Gateway to cancel output: GPT-Live owns barge-in on the
 * open microphone.
 *
 * GPT-Live streams a whole call as one turn, so no boundary may wait for the
 * turn to change. Queued audio and pending marks are bounded; reaching either
 * bound cuts the reply short as a playback failure: its queue is flushed, its
 * marks are dropped unacknowledged, and its further audio is dropped until the
 * stream pauses (`OVERFLOW_RESUME_SILENCE_MS` of silence, the chunk that
 * completes it is not queued), a provider `clear` or response end for it, or
 * audio of a new turn. Audio lost any other way (an engine rebuild, a watchdog
 * reset, a hold, or audio that arrived before playback started) does not hold
 * back later audio. After any loss, including an overflow, the turn
 * acknowledges no mark until a provider `clear` for it, audio of a new turn,
 * or audible audio queued after the pause or response end that closed the
 * lost response, so a mark never claims lost audio was heard. GPT-Live sends
 * no marks, so only the audio rule matters for it.
 *
 * Queue occupancy is not speech: GPT-Live streams continuous output, mostly
 * digital silence that still carries a turn id. Audibility is tracked apart
 * from occupancy and drives the call's phase. It rises when the first audible
 * chunk is queued and falls once `AUDIBLE_HANGOVER_MS` of silent chunks queued
 * after the last audible one have played, or when the queue empties. Retiring
 * the queue for any reason resets it. Marks and fencing use occupancy only.
 *
 * A continuous stream's queue only drains at a clear, so playback that fell
 * behind once (a stall, a route change) would stay behind for the rest of the
 * call and its silence would fill the queue to overflow. While more than
 * `CATCH_UP_BACKLOG_MS` is queued, silence beyond a kept pause is skipped.
 */
export interface VoiceOutputSink {
  enqueuePlayback(audioBase64: string, generation: number, sequence: number): void;
  flushPlayback(generation: number): void;
}

/** What the call is told about lost and skipped reply audio (counts only). */
export interface VoiceOutputEvents {
  /** A bound was reached and the reply was cut short. */
  overflowed?(): void;
  /** A cut-short reply ended and the voice was heard again: the first audible chunk queued after it. */
  recovered?(): void;
  /** Milliseconds of silence skipped to catch up. */
  skippedSilence?(ms: number): void;
  /** The ready cue finished playing. */
  cuePlayed?(): void;
  /** The queue was retired with the ready cue still in it, unconfirmed by native playback. */
  cueRetired?(): void;
}

export const MAX_QUEUED_PLAYBACK_MS = 30_000;
export const MAX_QUEUED_PLAYBACK_CHUNKS = 400;
export const MAX_PENDING_MARKS = 64;
/**
 * Played silence after the last audible chunk before the reply counts as
 * finished, so a pause between phrases does not flicker the phase. Device
 * tuning of this value is still open.
 */
export const AUDIBLE_HANGOVER_MS = 650;
/** Received silence after an overflow that ends the cut-short reply: the same pause that ends a reply's audibility. */
export const OVERFLOW_RESUME_SILENCE_MS = AUDIBLE_HANGOVER_MS;
/** Queued audio beyond which playback is behind the live stream and long silences are shortened. */
export const CATCH_UP_BACKLOG_MS = 1_000;
/** The part of each silence still played while catching up, so a reply's own pauses keep their length. */
export const CATCH_UP_KEPT_PAUSE_MS = AUDIBLE_HANGOVER_MS;
const BYTES_PER_MS = 24_000 * 2 / 1000;

export class VoiceOutputTurns {
  private generation = 0;
  private sequence = 0;
  private turnId: string | null = null;
  /** The turn cut short by an overflow, and the silence received from it since. */
  private suppressedTurn: string | null = null;
  private suppressedSilenceMs = 0;
  /** A turn that lost unheard audio; it acknowledges no mark until a boundary (see the class comment). */
  private interruptedTurn: string | null = null;
  /** The lost response of `interruptedTurn` has ended (a pause or response end); its next audible chunk ends the interruption. */
  private interruptionClosed = false;
  /** A cut-short reply ended; the next audible chunk queued counts as the voice heard again. */
  private recoveryPending = false;
  /** `cue` marks local audio (the ready cue): it plays in order but no provider mark waits for it. */
  private queued: { sequence: number; ms: number; audible: boolean; cue?: true }[] = [];
  private queuedMs = 0;
  private marks: { name: string; sequence: number }[] = [];
  private audibleNow = false;
  /** Sequence of the newest audible chunk ever queued in this call; never reset, so callers can ask "audible since". */
  private lastAudible = 0;
  /** Played silence queued after the newest audible chunk. */
  private silentPlayedMs = 0;
  /** Consecutive silence received from the stream, for catching up. */
  private silenceRunMs = 0;
  /** When the queued audio last made progress (became non-empty, or a completion removed chunks), on `now`'s clock. */
  private progressAt = 0;
  /** Changes whenever `progressAt` moves or the queue is retired, so an overdue check can tell it is still the same wait. */
  private progressRevision = 0;

  constructor(private readonly sink: VoiceOutputSink, private readonly acknowledge: (markName: string) => void,
    private readonly onAudible: (audible: boolean) => void, private readonly events: VoiceOutputEvents = {},
    private readonly now: () => number = () => globalThis.performance?.now?.() ?? Date.now()) {}

  /**
   * Milliseconds the queued audio has gone without any playback progress beyond what its head chunk
   * could need to play, or 0. Bound to the current generation: a clear, overflow, rebuild or turn
   * change starts afresh. `cueOnly` is true when only local audio (the ready cue) is waiting.
   */
  overdue(): { ms: number; cueOnly: boolean; revision: number } {
    const head = this.queued[0];
    if (!head) return { ms: 0, cueOnly: false, revision: this.progressRevision };
    return { ms: Math.max(0, this.now() - this.progressAt - head.ms), cueOnly: this.queued.every(chunk => chunk.cue), revision: this.progressRevision };
  }

  get hasQueuedAudio() { return this.queued.length > 0; }
  /** True while the reply is heard; see the class comment. */
  get audible() { return this.audibleNow; }
  /** Grows whenever an audible chunk is queued; compare two readings to learn whether anything audible was queued between them. */
  get audibleSequence() { return this.lastAudible; }
  get currentGeneration() { return this.generation; }

  audio(turnId: string | null, audioBase64: string) {
    // Turnless audio cannot be fenced against a later clear, so it is not played.
    if (!turnId) return;
    const ms = Math.floor(audioBase64.length * 3 / 4) / BYTES_PER_MS;
    const audible = isAudibleChunk(audioBase64);
    const pausedMs = this.silenceRunMs;
    this.silenceRunMs = audible ? 0 : pausedMs + ms;
    if (turnId === this.suppressedTurn) {
      this.suppressedSilenceMs = audible ? 0 : this.suppressedSilenceMs + ms;
      // The pause is a boundary, not audio heard after it: nothing is queued and no mark is freed yet.
      if (this.suppressedSilenceMs >= OVERFLOW_RESUME_SILENCE_MS) this.ended(turnId);
      return;
    }
    if (this.interruptedTurn !== null && turnId !== this.interruptedTurn) this.endInterruption();
    if (this.turnId !== null && this.turnId !== turnId) this.stop();
    this.resume();
    this.turnId = turnId;
    if (!audible && pausedMs >= CATCH_UP_KEPT_PAUSE_MS && this.queuedMs >= CATCH_UP_BACKLOG_MS) { this.events.skippedSilence?.(ms); return; }
    if (this.queued.length + 1 > MAX_QUEUED_PLAYBACK_CHUNKS || this.queuedMs + ms > MAX_QUEUED_PLAYBACK_MS) { this.overflow(); return; }
    this.sequence += 1;
    if (!this.queued.length) { this.progressAt = this.now(); this.progressRevision += 1; }
    this.queued.push({ sequence: this.sequence, ms, audible });
    this.queuedMs += ms;
    this.sink.enqueuePlayback(audioBase64, this.generation, this.sequence);
    if (!audible) return;
    if (this.interruptionClosed) this.endInterruption();
    if (this.recoveryPending) { this.recoveryPending = false; this.events.recovered?.(); }
    this.lastAudible = this.sequence;
    this.silentPlayedMs = 0;
    this.setAudible(true);
  }

  /**
   * A local sound, the ready cue, queued like reply audio in the current generation so playback
   * completions stay in step. It belongs to no turn and never counts as the reply being heard.
   * False when the queue's bound refused it.
   */
  cue(audioBase64: string) {
    const ms = Math.floor(audioBase64.length * 3 / 4) / BYTES_PER_MS;
    if (this.queued.length + 1 > MAX_QUEUED_PLAYBACK_CHUNKS || this.queuedMs + ms > MAX_QUEUED_PLAYBACK_MS) return false;
    this.sequence += 1;
    if (!this.queued.length) { this.progressAt = this.now(); this.progressRevision += 1; }
    this.queued.push({ sequence: this.sequence, ms, audible: false, cue: true });
    this.queuedMs += ms;
    this.sink.enqueuePlayback(audioBase64, this.generation, this.sequence);
    return true;
  }

  clear(turnId: string | null) {
    if (turnId === null || turnId === this.interruptedTurn) this.endInterruption();
    if (turnId === null || turnId === this.suppressedTurn) this.resume();
    if (turnId !== null && turnId !== this.turnId) return;
    this.stop();
  }

  /**
   * The provider finished a response's audio (`audioDone`), or a cut-short reply paused: the turn's next
   * response may play, and its marks resume once audible audio of it is queued.
   */
  ended(turnId: string | null) {
    if (turnId === null || turnId === this.suppressedTurn) this.resume();
    if (this.interruptedTurn !== null && (turnId === null || turnId === this.interruptedTurn)) this.interruptionClosed = true;
  }

  mark(markName: string) {
    if (this.suppressedTurn !== null || this.interruptedTurn !== null) return;
    if (!this.queued.some(chunk => !chunk.cue)) { this.acknowledge(markName); return; }
    if (this.marks.length >= MAX_PENDING_MARKS) { this.overflow(); return; }
    this.marks.push({ name: markName, sequence: this.sequence });
  }

  /** Native playback finished chunk `sequence` of `generation`. */
  played(generation: number, sequence: number) {
    if (generation !== this.generation || !this.hasQueuedAudio) return;
    if (this.queued[0]!.sequence <= sequence) { this.progressAt = this.now(); this.progressRevision += 1; }
    let cuePlayed = false;
    while (this.queued.length && this.queued[0]!.sequence <= sequence) {
      const chunk = this.queued.shift()!;
      this.queuedMs -= chunk.ms;
      if (chunk.cue) cuePlayed = true;
      if (!chunk.audible && chunk.sequence > this.lastAudible) this.silentPlayedMs += chunk.ms;
    }
    if (cuePlayed) this.events.cuePlayed?.();
    const covered = this.marks.filter(mark => mark.sequence <= sequence);
    this.marks = this.marks.filter(mark => mark.sequence > sequence);
    covered.forEach(mark => this.acknowledge(mark.name));
    if (!this.hasQueuedAudio) { this.turnId = null; this.queuedMs = 0; this.setAudible(false); return; }
    if (sequence >= this.lastAudible && this.silentPlayedMs >= AUDIBLE_HANGOVER_MS) this.setAudible(false);
  }

  /** The native player refused audio for `generation` because its own bound was reached. */
  nativeOverflow(generation: number) {
    if (generation === this.generation && this.hasQueuedAudio) this.overflow();
  }

  /** Audio of `turnId` arrived before playback could start, or while held, and was discarded unheard. */
  discarded(turnId: string | null) {
    if (turnId === null || turnId === this.suppressedTurn) return;
    // A new turn's audio ends the cut-short reply even while it cannot be heard.
    this.resume();
    this.interrupt(turnId);
  }

  /** The native player lost its queued audio (engine rebuilt): drop it and its marks unheard; later audio of the turn still plays. */
  dropQueued() {
    this.marks = [];
    if (this.turnId !== null) this.interrupt(this.turnId);
    this.retireQueue();
  }

  /** Terminal: stop playback and drop marks; the relay is closing. */
  dispose() {
    this.marks = [];
    this.endInterruption();
    this.suppressedTurn = null;
    this.suppressedSilenceMs = 0;
    this.recoveryPending = false;
    this.retireQueue();
    this.turnId = null;
  }

  /** A playback failure: the reply is cut short and its unheard marks are dropped, never acknowledged. */
  private overflow() {
    const turn = this.turnId;
    this.marks = [];
    this.retireQueue();
    this.turnId = null;
    // With no reply playing (only the cue was queued) an earlier suppression, pending recovery and interruption stand.
    if (turn !== null) {
      this.suppressedTurn = turn;
      this.suppressedSilenceMs = 0;
      this.recoveryPending = false;
      this.interrupt(turn);
    }
    this.events.overflowed?.();
  }

  /** A boundary ended the cut-short reply; recovery is counted when its voice is next heard. */
  private resume() {
    if (this.suppressedTurn === null) return;
    this.suppressedTurn = null;
    this.suppressedSilenceMs = 0;
    this.recoveryPending = true;
  }

  /** `turnId` lost unheard audio: any earlier boundary no longer covers it. */
  private interrupt(turnId: string) {
    this.interruptedTurn = turnId;
    this.interruptionClosed = false;
  }

  private endInterruption() {
    this.interruptedTurn = null;
    this.interruptionClosed = false;
  }

  private stop() {
    this.retireQueue();
    this.turnId = null;
    const marks = this.marks;
    this.marks = [];
    marks.forEach(mark => this.acknowledge(mark.name));
  }

  /** Every retirement (clear, turn change, overflow, engine rebuild, dispose) ends audibility. */
  private retireQueue() {
    const hadAudio = this.hasQueuedAudio;
    const cue = this.queued.some(chunk => chunk.cue);
    this.generation += 1;
    this.progressRevision += 1;
    if (hadAudio) this.sink.flushPlayback(this.generation);
    this.queued = [];
    this.queuedMs = 0;
    this.silentPlayedMs = 0;
    this.silenceRunMs = 0;
    if (cue) this.events.cueRetired?.();
    this.setAudible(false);
  }

  private setAudible(audible: boolean) {
    if (audible === this.audibleNow) return;
    this.audibleNow = audible;
    this.onAudible(audible);
  }
}

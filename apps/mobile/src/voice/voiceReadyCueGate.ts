import type { VoiceTimers } from './voiceRelaySession';

/**
 * How long the engine settles after it starts or rebuilds before the cue is queued. The native
 * engine waits the same 0.3 s after a rebuild before it reconciles the graph, because enabling voice
 * processing or a route change can rebuild it again and drop whatever was queued.
 */
export const CUE_SETTLE_MS = 300;
/** Plays of one readiness's cue, the first included: a cue retired unplayed is replayed, within this bound. */
export const MAX_CUE_PLAYS = 4;

/** What the gate needs from the relay's playback and diagnostics. */
export interface VoiceReadyCueHost {
  /** Queues the cue; false if playback refused it. */
  queue(cue: string): boolean;
  /** Reply speech is being heard now. */
  speaking(): boolean;
  count(fact: 'queued' | 'played' | 'lost'): void;
}

/**
 * When the ready cue plays: once per readiness (a relay becoming ready, or a resume after a hold),
 * only once the engine has started and settled, captured audio sent in this readiness has been
 * acknowledged by the Gateway, and no reply speech is being heard. Gateway `ready` and a started
 * engine alone do not prove speech gets through; an acknowledged append does. A cue its queue
 * retires before it played (a clear, overflow, turn change or rebuild) is replayed after the settle
 * window, at most `MAX_CUE_PLAYS` times in all. A hold or the relay's end cancels it.
 */
export class VoiceReadyCueGate {
  private state: 'off' | 'waiting' | 'queued' | 'done' = 'off';
  /** Appends issued before this readiness began; their answers confirm nothing about it. */
  private baseline = 0;
  private delivered = false;
  private settled = false;
  private settleTimer: unknown;
  private plays = 0;

  constructor(private readonly cue: string | undefined, private readonly host: VoiceReadyCueHost, private readonly timers: VoiceTimers) {}

  /** A readiness begins; `issued` is the number of appends sent so far. The engine must settle again (`engineStarting`). */
  begin(issued: number) {
    if (!this.cue) return;
    this.state = 'waiting';
    this.baseline = issued;
    this.delivered = false;
    this.plays = 0;
    this.settled = false;
    this.timers.clearTimeout(this.settleTimer);
    this.settleTimer = undefined;
  }

  /** The engine started: a readiness a hold cancelled while it was starting begins now. */
  ensureBegun(issued: number) { if (this.state === 'off') this.begin(issued); }

  /** The engine started or rebuilt: nothing is queued until it has settled. */
  engineStarting() {
    if (!this.cue) return;
    this.settled = false;
    this.timers.clearTimeout(this.settleTimer);
    this.settleTimer = this.timers.setTimeout(() => { this.settleTimer = undefined; this.settled = true; this.tryQueue(); }, CUE_SETTLE_MS);
  }

  /** The Gateway acknowledged append number `index`. */
  acknowledged(index: number) {
    if (this.state !== 'waiting' || index <= this.baseline) return;
    this.delivered = true;
    this.tryQueue();
  }

  /** Reply speech stopped being heard: a waiting cue may go now. */
  quiet() { this.tryQueue(); }

  played() {
    if (this.state !== 'queued') return;
    this.state = 'done';
    this.host.count('played');
  }

  /**
   * The playback queue was retired with the cue in it before native confirmed it played. It may have been heard
   * with its completion still on the bridge, but only native knows, so it is replayed.
   */
  retired() {
    if (this.state !== 'queued') return;
    this.host.count('lost');
    if (this.plays >= MAX_CUE_PLAYS) { this.state = 'done'; return; }
    // Replayed only after a settle window, so an engine rebuild's acknowledgment reaches native playback first.
    this.state = 'waiting';
    this.engineStarting();
  }

  /** The playback watchdog cleared a cue that never played: it is not tried again. */
  abandon() {
    if (this.state === 'queued') this.host.count('lost');
    if (this.state !== 'off') this.state = 'done';
  }

  /** A hold or the relay's end: this readiness is over. */
  cancel() {
    this.state = 'off';
    this.timers.clearTimeout(this.settleTimer);
    this.settleTimer = undefined;
  }

  private tryQueue() {
    if (this.state !== 'waiting' || !this.delivered || !this.settled || !this.cue || this.host.speaking()) return;
    if (!this.host.queue(this.cue)) { this.state = 'done'; return; }
    this.plays += 1;
    this.state = 'queued';
    this.host.count('queued');
  }
}

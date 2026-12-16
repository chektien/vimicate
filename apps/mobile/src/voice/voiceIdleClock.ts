import type { ConsultRunSignal } from './talkTransport';
import type { VoiceTimers } from './voiceRelaySession';
import { CONSULT_RESULT_WAIT_MS, MAX_PENDING_CONSULTS } from './voiceReplyPhase';

/**
 * Work whose end never came holds a call no longer than this. `agent.wait` recovers a lost end within about 20 s, but
 * it answers `timeout` both for a run still going and for one the Gateway no longer knows, so recovery alone has no bound.
 */
export const LOST_WORK_MS = 2 * 60 * 60_000;
/** A reply awaited when the limit passes gets this long, once, to be heard. */
export const REPLY_GRACE_MS = CONSULT_RESULT_WAIT_MS;

/**
 * Ends a forgotten call: `expired` runs once nobody has spoken for `limitMs` and no work the call handed off is still
 * running. It belongs to the user's call, not to a relay, so rejoins neither reset it nor forget its work.
 *
 * Only speech, the end of work and the user's own start or move begin the limit again (`active`). Speech just notes the time; the one timer compares
 * that with the monotonic clock when it runs and sets itself for what is left. So a timer that ran late ends the call
 * at once, unless someone spoke since it was set.
 */
export class VoiceIdleClock {
  private quietFrom: number;
  private timer: unknown;
  private graced = false;
  /** Consult runs not known to have ended, and when each was first seen. */
  private readonly work = new Map<string, number>();

  /** A `limitMs` of 0 means no limit. */
  constructor(private readonly limitMs: number, private readonly timers: VoiceTimers, private readonly awaitingReply: () => boolean, private readonly expired: () => void) {
    this.quietFrom = this.now();
    if (limitMs > 0) this.arm(this.left());
  }

  /** Someone spoke, work ended, or the user asked for this call again. */
  active() { this.quietFrom = this.now(); this.graced = false; }

  consult({ runId, kind }: ConsultRunSignal) {
    // Any end counts, even when its start was never seen: the result is about to be spoken.
    if (kind === 'end') { this.work.delete(runId); this.active(); }
    else if (!this.work.has(runId) && this.work.size < MAX_PENDING_CONSULTS) this.work.set(runId, this.now());
  }

  stop() { this.timers.clearTimeout(this.timer); this.timer = undefined; }

  private check() {
    for (const [runId, since] of this.work) if (this.now() - since >= LOST_WORK_MS) this.work.delete(runId);
    if (this.work.size > 0) this.active();
    if (this.left() > 0) { this.arm(this.left()); return; }
    if (!this.graced && this.awaitingReply()) { this.graced = true; this.arm(REPLY_GRACE_MS); return; }
    this.expired();
  }

  private left() { return this.quietFrom + this.limitMs - this.now(); }
  private arm(ms: number) { this.timer = this.timers.setTimeout(() => { this.timer = undefined; this.check(); }, Math.max(0, ms)); }
  private now() { return this.timers.now?.() ?? globalThis.performance?.now?.() ?? Date.now(); }
}

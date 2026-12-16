export type ReplyPhase = 'listening' | 'thinking' | 'replying';

/** Consult runs tracked at once; OpenClaw accepts at most nine per call, so a larger set means lost terminals. */
export const MAX_PENDING_CONSULTS = 16;
/**
 * After its last consult ends, GPT-Live still has to speak the result: about
 * 8.5 s in the live probes on OpenClaw 2026.11.11. `thinking` holds through
 * that gap, but no longer than this.
 */
export const CONSULT_RESULT_WAIT_MS = 15_000;
/** How long `thinking` may show after a user final while a reply is awaited. */
export const REPLY_WAIT_MS = 8_000;
/** A user final this soon after audible reply audio is taken as late (the reply already came) and awaits nothing. */
export const RECENT_REPLY_MS = 2_000;

type Timers = { setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };

/**
 * One call's conversational phase. A small, bounded rule set: no per-utterance
 * bookkeeping, so a wrong guess costs seconds, not a minute.
 *
 * `replying` while reply audio is audible. Otherwise `thinking` while any of:
 * - a consult run for this call is active (start to terminal);
 * - the result wait: from the last consult terminal until the first audible
 *   chunk queued after it, a new user partial, or `CONSULT_RESULT_WAIT_MS`;
 * - the reply wait: started by a user final (or a relay tool call) only when no
 *   reply audio was audible in the last `RECENT_REPLY_MS` and no consult is
 *   active; it ends at the first audible chunk, a new user partial, a consult
 *   start (which then owns the wait), or `REPLY_WAIT_MS`.
 * Otherwise `listening`.
 *
 * Worst cases: a late final with no audible reply in the 2 s before it shows
 * `thinking` for at most 8 s; a lost consult terminal holds `thinking` until
 * `agent.wait` reports the run finished (checked from 20 s, then every 20 s,
 * by the transport's consult reconciler; that recovered end starts no result
 * wait) or the call ends. With no consult
 * frames at all, only the reply wait applies.
 */
export class VoiceReplyPhase {
  private audible = false;
  private consults = new Set<string>();
  private resultWait: unknown;
  private replyWait: unknown;
  /** Pending while reply audio was audible within `RECENT_REPLY_MS`. */
  private recent: unknown;
  private recentlyAudible = false;

  constructor(private readonly changed: () => void, private readonly timers: Timers) {}

  get phase(): ReplyPhase {
    if (this.audible) return 'replying';
    return this.consults.size > 0 || this.resultWait !== undefined || this.replyWait !== undefined ? 'thinking' : 'listening';
  }

  /** A reply is heard or expected shortly; a running consult alone is not that. Every wait here is bounded. */
  get awaitingReply() { return this.audible || this.resultWait !== undefined || this.replyWait !== undefined; }

  setAudible(audible: boolean) {
    this.audible = audible;
    this.recent = this.cancel(this.recent);
    if (audible) this.recentlyAudible = true;
    else this.recent = this.timers.setTimeout(() => { this.recent = undefined; this.recentlyAudible = false; }, RECENT_REPLY_MS);
    this.changed();
  }

  /** An audible chunk was queued: whatever reply was awaited has arrived. */
  audibleQueued() {
    if (this.resultWait === undefined && this.replyWait === undefined) return;
    this.resultWait = this.cancel(this.resultWait);
    this.replyWait = this.cancel(this.replyWait);
    this.changed();
  }

  userPartial() {
    this.resultWait = this.cancel(this.resultWait);
    this.replyWait = this.cancel(this.replyWait);
    this.changed();
  }

  /** A user final, or a relay tool call: a reply is awaited unless one was just heard or a consult already owns the wait. */
  awaitReply() {
    if (this.audible || this.recentlyAudible || this.consults.size > 0) return;
    this.replyWait = this.cancel(this.replyWait);
    this.replyWait = this.timers.setTimeout(() => { this.replyWait = undefined; this.changed(); }, REPLY_WAIT_MS);
    this.changed();
  }

  consultStarted(runId: string) {
    if (this.consults.has(runId) || this.consults.size >= MAX_PENDING_CONSULTS) return;
    this.consults.add(runId);
    this.replyWait = this.cancel(this.replyWait);
    this.resultWait = this.cancel(this.resultWait);
    this.changed();
  }

  /** A `recovered` end was read back long after its frame was lost, so its result has likely played already and no result wait starts. */
  consultEnded(runId: string, recovered = false) {
    if (!this.consults.delete(runId)) return;
    if (this.consults.size === 0 && !recovered) {
      this.resultWait = this.cancel(this.resultWait);
      this.resultWait = this.timers.setTimeout(() => { this.resultWait = undefined; this.changed(); }, CONSULT_RESULT_WAIT_MS);
    }
    this.changed();
  }

  /** Terminal: the call is over, so its consults and waits are dropped with it. */
  dispose() {
    this.resultWait = this.cancel(this.resultWait);
    this.replyWait = this.cancel(this.replyWait);
    this.recent = this.cancel(this.recent);
    this.consults.clear();
  }

  private cancel(handle: unknown): undefined {
    if (handle !== undefined) this.timers.clearTimeout(handle);
    return undefined;
  }
}

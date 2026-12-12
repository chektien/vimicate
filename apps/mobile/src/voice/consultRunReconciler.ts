import type { ConsultRunSignal } from './talkTransport';

/** A consult open this long without a terminal frame is checked with the Gateway. */
export const CONSULT_CHECK_AFTER_MS = 20_000;
/** How often an open consult is rechecked after that. */
export const CONSULT_CHECK_EVERY_MS = 20_000;
/** `agent.wait` waits at most this long, so a running consult answers `timeout` quickly. */
export const CONSULT_CHECK_WAIT_MS = 1_000;
/** Matches `MAX_PENDING_CONSULTS`; more open runs than OpenClaw allows per call means lost terminals anyway. */
const MAX_TRACKED = 16;
/** Recently ended consults remembered per call, so their late progress frames cannot reopen them. */
const MAX_ENDED = 64;

/** `now` must be monotonic. */
type Timers = { setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now(): number };
type Wait = (runId: string) => Promise<{ status?: string } | undefined>;
type Subscribe = (listener: (signal: ConsultRunSignal) => void) => () => void;
type Open = { nextCheckAt: number; checking: boolean };

/**
 * Recovers the terminal of a consult on the call's own session when its frame
 * never reached this connection (the Gateway drops broadcast frames to a slow
 * client). Only that session's signals are tracked and forwarded. A start with
 * no terminal is checked with `agent.wait` `CONSULT_CHECK_AFTER_MS` after it,
 * then every `CONSULT_CHECK_EVERY_MS`. Only a definitive `ok` or `error` ends
 * it, as a `recovered` end; `timeout` (running, or unknown to the Gateway), a
 * refused or failed read leave it open, so a long consult keeps `thinking`.
 * Any frame of the run before its end is the same start: only the first opens it and
 * forwards a start, later ones change nothing (so an answer in flight stays valid). A run
 * that ended, or was recovered as ended, stays ended for the call (the last
 * `MAX_ENDED` are remembered), so a late progress frame cannot reopen it. One check per run at a time and one timer. Disposal cancels the
 * timer and ignores later answers, though a check already issued stays pending
 * until the client's own deadline for it.
 */
export function reconcileConsultRuns(sessionKey: string, subscribe: Subscribe, wait: Wait, listener: (signal: ConsultRunSignal) => void, timers: Timers) {
  const open = new Map<string, Open>();
  const ended = new Set<string>();
  let timer: unknown;
  let disposed = false;

  const cancel = (handle: unknown): undefined => { if (handle !== undefined) timers.clearTimeout(handle); return undefined; };
  const forget = (runId: string) => {
    open.delete(runId); if (open.size === 0) timer = cancel(timer);
    ended.delete(runId); ended.add(runId);
    if (ended.size > MAX_ENDED) ended.delete(ended.values().next().value as string);
  };
  const schedule = () => {
    timer = cancel(timer);
    if (disposed) return;
    const due = [...open.values()].filter(run => !run.checking).map(run => run.nextCheckAt);
    if (due.length === 0) return;
    timer = timers.setTimeout(check, Math.max(Math.min(...due) - timers.now(), 0));
  };
  const check = () => {
    timer = undefined;
    const now = timers.now();
    for (const [runId, run] of open) {
      if (run.checking || run.nextCheckAt > now) continue;
      run.checking = true;
      wait(runId).then(result => result?.status === 'ok' || result?.status === 'error', () => false).then(ended => {
        if (disposed || open.get(runId) !== run) return;
        if (ended) { forget(runId); listener({ runId, sessionKey, kind: 'end', recovered: true }); return; }
        run.checking = false; run.nextCheckAt = timers.now() + CONSULT_CHECK_EVERY_MS;
        schedule();
      });
    }
    schedule();
  };

  const unsubscribe = subscribe(signal => {
    if (disposed || signal.sessionKey !== sessionKey) return;
    if (signal.kind === 'start') {
      // Progress after an end is late and changes nothing; progress of an open run is the same start.
      if (ended.has(signal.runId) || open.has(signal.runId)) return;
      if (open.size < MAX_TRACKED) open.set(signal.runId, { nextCheckAt: timers.now() + CONSULT_CHECK_AFTER_MS, checking: false });
      listener(signal);
      schedule();
      return;
    }
    forget(signal.runId);
    listener(signal);
  });

  return () => {
    disposed = true;
    timer = cancel(timer);
    open.clear();
    unsubscribe();
  };
}

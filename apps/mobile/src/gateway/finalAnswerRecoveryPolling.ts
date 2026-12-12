export type FinalAnswerPollingResult<T> =
  | { status: 'found'; value: T }
  | { status: 'cancelled' };

type FinalAnswerPollingOptions<T> = {
  fastDelaysMs: readonly number[];
  /** Delay owed before the next steady probe. Reread while waiting, so it can shrink. */
  steadyDelayMs: () => number;
  /** Longest single steady timer. */
  steadySliceMs: number;
  wait: (delayMs: number) => Promise<void>;
  shouldContinue: () => boolean;
  load: () => Promise<T | undefined>;
  isFinal: (value: T) => boolean;
  onFastPathExhausted: () => void;
  /** Called as each steady probe starts, so an obligation joining mid-read restarts the decay after it. */
  onSteadyProbe?: () => void;
  onLoadFailure?: (error: unknown) => void;
};

/**
 * Canonical final answers can lag the run's terminal signal by longer than the
 * fast recovery window, so one slow confirmation owner stays alive until source
 * authority appears or lifecycle/session ownership cancels it. Its steady
 * cadence is the caller's decaying delay, because a final that never lands
 * must not reread a whole thread every minute for hours. Decay changes cadence
 * only and nothing here ends an obligation. A steady wait runs in slices and
 * rereads its delay after each one, so a newly joined obligation that restarts
 * the decay is checked within one slice instead of after a long decayed wait.
 */
export async function pollForFinalAnswer<T>(options: FinalAnswerPollingOptions<T>): Promise<FinalAnswerPollingResult<T>> {
  let attempt = 0;
  let fastPathExhausted = options.fastDelaysMs.length === 0;
  if (fastPathExhausted) options.onFastPathExhausted();
  const sliceMs = Math.max(1, options.steadySliceMs);
  // A delay that is not a positive number waits one slice instead of spinning.
  const steadyDelayMs = () => { const delayMs = options.steadyDelayMs(); return delayMs >= 1 ? delayMs : sliceMs; };

  for (;;) {
    const steady = attempt >= options.fastDelaysMs.length;
    if (!steady) await options.wait(options.fastDelaysMs[attempt]!);
    else for (let waitedMs = 0; waitedMs < steadyDelayMs();) {
      const delayMs = Math.min(sliceMs, steadyDelayMs() - waitedMs);
      await options.wait(delayMs); waitedMs += delayMs;
      if (!options.shouldContinue()) return { status: 'cancelled' };
    }
    if (!options.shouldContinue()) return { status: 'cancelled' };

    if (steady) options.onSteadyProbe?.();
    let value: T | undefined;
    try { value = await options.load(); }
    catch (error) { options.onLoadFailure?.(error); }
    if (!options.shouldContinue()) return { status: 'cancelled' };
    if (value !== undefined && options.isFinal(value)) return { status: 'found', value };

    attempt += 1;
    if (!fastPathExhausted && attempt >= options.fastDelaysMs.length) {
      fastPathExhausted = true;
      options.onFastPathExhausted();
      // That can end the last obligation. Do not hold its session for a steady wait.
      if (!options.shouldContinue()) return { status: 'cancelled' };
    }
  }
}

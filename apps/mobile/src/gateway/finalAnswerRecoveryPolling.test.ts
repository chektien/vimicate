import { describe, expect, it, vi } from 'vitest';
import { pollForFinalAnswer } from './finalAnswerRecoveryPolling';

describe('late canonical final-answer polling', () => {
  it('decays the steady cadence in bounded slices, never ends on its own, and probes promptly when the delay shrinks', async () => {
    const schedule = [60, 120, 240];
    let probes = 0; let loads = 0;
    const wait = vi.fn(async (_delayMs: number) => undefined);
    const result = await pollForFinalAnswer({
      fastDelaysMs: [1], steadyDelayMs: () => schedule[Math.min(probes, schedule.length - 1)]!, steadySliceMs: 60,
      wait, shouldContinue: () => loads < 6, load: async () => { loads += 1; return { final: false }; },
      isFinal: (value) => value.final, onFastPathExhausted: vi.fn(), onSteadyProbe: () => { probes += 1; },
    });
    expect(result).toEqual({ status: 'cancelled' });
    // Fast probe, then steady probes after 60, 120, 240, 240 and 240, each wait cut into 60 slices.
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([1, ...Array<number>(1 + 2 + 4 + 4 + 4).fill(60)]);
    expect(probes).toBe(5);

    // A new obligation restarts the decay while a long wait is under way.
    let restarted = false; probes = 2; const shrinking = vi.fn(async (_delayMs: number) => { if (shrinking.mock.calls.length === 2) restarted = true; });
    let found = 0;
    await pollForFinalAnswer({
      fastDelaysMs: [], steadyDelayMs: () => restarted ? 60 : 240, steadySliceMs: 60,
      wait: shrinking, shouldContinue: () => true, load: async () => ({ final: ++found === 1 }),
      isFinal: (value) => value.final, onFastPathExhausted: vi.fn(),
    });
    expect(shrinking.mock.calls.map(([delay]) => delay)).toEqual([60, 60]);
  });

  it('waits one slice instead of spinning when the steady delay is not a positive number', async () => {
    for (const delay of [Number.NaN, 0, -5]) {
      let loads = 0; const wait = vi.fn(async (_delayMs: number) => undefined);
      await pollForFinalAnswer({
        fastDelaysMs: [], steadyDelayMs: () => delay, steadySliceMs: 60, wait, shouldContinue: () => loads < 3,
        load: async () => { loads += 1; return { final: false }; }, isFinal: (value) => value.final, onFastPathExhausted: vi.fn(),
      });
      expect(wait.mock.calls.map(([ms]) => ms)).toEqual([60, 60, 60]);
    }
  });

  it('continues at the slow cadence after the bounded fast path until source authority appears', async () => {
    const wait = vi.fn(async (_delayMs: number) => undefined);
    const exhausted = vi.fn();
    const values = [{ final: false }, { final: false }, { final: true }];

    const result = await pollForFinalAnswer({
      fastDelaysMs: [1, 2], steadyDelayMs: () => 60, steadySliceMs: 60,
      wait, shouldContinue: () => true,
      load: async () => values.shift(), isFinal: (value) => value.final,
      onFastPathExhausted: exhausted,
    });

    expect(result).toEqual({ status: 'found', value: { final: true } });
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([1, 2, 60]);
    expect(exhausted).toHaveBeenCalledTimes(1);
  });

  it('stops before another history request when lifecycle or session ownership is lost', async () => {
    let owned = true;
    const load = vi.fn(async () => ({ final: false }));
    const result = await pollForFinalAnswer({
      fastDelaysMs: [1], steadyDelayMs: () => 60, steadySliceMs: 60,
      wait: async () => { owned = false; }, shouldContinue: () => owned,
      load, isFinal: (value) => value.final,
      onFastPathExhausted: vi.fn(),
    });
    expect(result).toEqual({ status: 'cancelled' });
    expect(load).not.toHaveBeenCalled();
  });

  it('does not let one transient history failure permanently retire the owner', async () => {
    const failure = new Error('history unavailable');
    const onFailure = vi.fn();
    let calls = 0;
    const result = await pollForFinalAnswer({
      fastDelaysMs: [1], steadyDelayMs: () => 60, steadySliceMs: 60,
      wait: async () => undefined, shouldContinue: () => true,
      load: async () => { calls += 1; if (calls === 1) throw failure; return { final: true }; },
      isFinal: (value) => value.final,
      onFastPathExhausted: vi.fn(), onLoadFailure: onFailure,
    });
    expect(result.status).toBe('found');
    expect(onFailure).toHaveBeenCalledWith(failure);
  });
});

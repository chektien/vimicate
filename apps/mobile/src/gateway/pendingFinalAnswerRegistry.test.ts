import { describe, expect, it } from 'vitest';
import { FINAL_ANSWER_RECOVERY_DELAYS_MS, PendingFinalAnswerRegistry, SILENT_RUN_RECOVERY_DELAYS_MS, steadyFinalAnswerRecoveryDelayMs } from './pendingFinalAnswerRegistry';

describe('durable delayed final-answer ownership', () => {
  it('retains old obligations across launch until evidence settles their exact run', () => {
    const source = new PendingFinalAnswerRegistry();
    source.register('one', 'overnight', 1);
    source.register('one', 'recent');
    const restored = new PendingFinalAnswerRegistry();
    restored.restore(source.serialized());
    expect(restored.entries().map(entry => entry.runId)).toEqual(['overnight', 'recent']);
    restored.settle('one', 'overnight');
    expect(restored.entries().map(entry => entry.runId)).toEqual(['recent']);
  });

  it('keeps independent run identities and never lets a later turn retire an earlier owner', () => {
    const registry = new PendingFinalAnswerRegistry();
    registry.register('one', 'r1', 1); registry.register('one', 'r2', 2);
    expect(registry.settle('one', 'r2')).toBe(true);
    expect(registry.owns('one', 'r1')).toBe(true);
  });

  it('round trips bounded nonsecret recovery metadata and fails closed on malformed values', () => {
    const registry = new PendingFinalAnswerRegistry(); registry.register('one', 'r1', 1); registry.markExhausted('one', 'r1');
    const restored = new PendingFinalAnswerRegistry(); restored.restore(registry.serialized());
    expect(restored.entries()).toEqual([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, exhausted: true }]);
    restored.restore('{bad'); expect(restored.entries()).toEqual([]);
  });

  it('uses a bounded fast ladder, an unchanged silent ladder and a steady cadence that decays to 15 minutes', () => {
    expect(FINAL_ANSWER_RECOVERY_DELAYS_MS.length).toBeLessThanOrEqual(8);
    expect(Math.max(...FINAL_ANSWER_RECOVERY_DELAYS_MS)).toBeLessThan(60_000);
    expect(SILENT_RUN_RECOVERY_DELAYS_MS).toEqual([250, 750, 1_500, 3_000]);
    expect([0, 1, 2, 3, 4, 5, 50].map(steadyFinalAnswerRecoveryDelayMs)).toEqual([60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
    // A corrupt count still yields a step of the schedule, never undefined.
    expect([Number.NaN, -3, 1.5, Infinity].map(steadyFinalAnswerRecoveryDelayMs)).toEqual([60_000, 60_000, 120_000, 900_000]);
  });

  it('restores the shape older builds persisted and keeps the steady decay count out of storage', () => {
    // Builds before the decay wrote no count and set optional flags only when true.
    const persisted = JSON.stringify([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, exhausted: true }, { sessionKey: 'one', runId: 'r2', registeredAtMs: 2 }]);
    const registry = new PendingFinalAnswerRegistry(); registry.restore(persisted);
    expect(registry.entries()).toEqual([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, exhausted: true }, { sessionKey: 'one', runId: 'r2', registeredAtMs: 2 }]);
    expect(registry.steadyProbes('one')).toBe(0);
    registry.noteSteadyProbe('one'); registry.noteSteadyProbe('one'); registry.noteSteadyProbe('absent');
    expect([registry.steadyProbes('one'), registry.steadyProbes('absent')]).toEqual([2, 0]);
    expect(registry.serialized()).toBe(persisted);
    // A new obligation restarts the decay. A repeated registration does not.
    expect(registry.register('one', 'r2', 3)).toBe(false); expect(registry.steadyProbes('one')).toBe(2);
    expect(registry.register('one', 'r3', 3)).toBe(true); expect(registry.steadyProbes('one')).toBe(0);
    registry.noteSteadyProbe('one'); registry.settle('one', 'r1'); expect(registry.steadyProbes('one')).toBe(1);
    registry.settle('one', 'r2'); registry.settle('one', 'r3'); expect(registry.steadyProbes('one')).toBe(0);
    registry.register('two', 'r4', 4); registry.noteSteadyProbe('two'); registry.restore(registry.serialized());
    expect(registry.steadyProbes('two')).toBe(0);
  });
  it('keeps where a run\'s prompt was saved across a restart, written once and bounded like a Gateway id', () => {
    const registry = new PendingFinalAnswerRegistry(); registry.register('one', 'r1', 1);
    expect(registry.notePrompt('one', 'r1', 'msg-1')).toBe(true);
    expect(registry.notePrompt('one', 'r1', 'msg-1')).toBe(false);
    expect([registry.notePrompt('one', 'absent', 'msg-2'), registry.notePrompt('one', 'r1', ''), registry.notePrompt('one', 'r1', 'x'.repeat(1025))]).toEqual([false, false, false]);
    const restored = new PendingFinalAnswerRegistry(); restored.restore(registry.serialized());
    expect(restored.entries()).toEqual([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, promptMessageId: 'msg-1' }]);
    restored.restore(JSON.stringify([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, promptMessageId: 7 }, { sessionKey: 'one', runId: 'r2', registeredAtMs: 1, promptMessageId: 'y'.repeat(1025) }]));
    expect(restored.entries()).toEqual([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1 }, { sessionKey: 'one', runId: 'r2', registeredAtMs: 1 }]);
  });
  it('never keeps a queued input\'s pending-input representation as the saved prompt (fails on round 1)', () => {
    const registry = new PendingFinalAnswerRegistry();
    registry.register('one', 'r1', 1);
    expect(registry.notePrompt('one', 'r1', 'pending-input:q1')).toBe(false);
    registry.restore(JSON.stringify([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1, promptMessageId: 'pending-input:q1' }]));
    expect(registry.entries()).toEqual([{ sessionKey: 'one', runId: 'r1', registeredAtMs: 1 }]);
  });
});

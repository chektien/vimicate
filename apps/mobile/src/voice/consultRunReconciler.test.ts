import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONSULT_CHECK_AFTER_MS, CONSULT_CHECK_EVERY_MS, reconcileConsultRuns } from './consultRunReconciler';
import type { ConsultRunSignal } from './talkTransport';

const timers = { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>), now: () => Date.now() };
const run = 'talk-realtime-consult-1';
const sessionKey = 'agent:main:dashboard:x';
const start = (runId = run, key = sessionKey): ConsultRunSignal => ({ runId, sessionKey: key, kind: 'start' });
const end = (runId = run, key = sessionKey): ConsultRunSignal => ({ runId, sessionKey: key, kind: 'end' });

function harness(answers: (runId: string) => Promise<{ status?: string } | undefined>) {
  let deliver: (signal: ConsultRunSignal) => void = () => undefined;
  const unsubscribe = vi.fn();
  const wait = vi.fn(answers);
  const seen: ConsultRunSignal[] = [];
  const dispose = reconcileConsultRuns(sessionKey, listener => { deliver = listener; return unsubscribe; }, wait, signal => seen.push(signal), timers);
  return { send: (signal: ConsultRunSignal) => deliver(signal), wait, seen, dispose, unsubscribe };
}
const flush = async () => { for (let index = 0; index < 4; index += 1) await Promise.resolve(); };
beforeEach(() => { vi.useFakeTimers({ now: 0 }); });
afterEach(() => { vi.useRealTimers(); });

it('forwards frames and checks nothing while terminals arrive', async () => {
  const test = harness(async () => ({ status: 'ok' }));
  test.send(start()); test.send(end());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS * 3);
  expect(test.wait).not.toHaveBeenCalled();
  expect(test.seen).toEqual([start(), end()]);
  expect(vi.getTimerCount()).toBe(0);
});

it('ends a consult whose terminal frame was lost, as recovered, once the Gateway reports it finished', async () => {
  const test = harness(async () => ({ status: 'ok' }));
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS - 1); expect(test.wait).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); await flush();
  expect(test.wait).toHaveBeenCalledWith(run);
  expect(test.seen).toEqual([start(), { ...end(), recovered: true }]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ['a running consult', async () => ({ status: 'timeout' })],
  ['a refused read', async () => { throw new Error('UNAVAILABLE'); }],
  ['an empty answer', async () => undefined],
])('keeps %s open and rechecks it on the interval', async (_name, answer) => {
  const test = harness(answer as () => Promise<{ status?: string } | undefined>);
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS); await flush();
  expect(test.wait).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_EVERY_MS - 1); await flush();
  expect(test.wait).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); await flush();
  expect(test.wait).toHaveBeenCalledTimes(2);
  expect(test.seen).toEqual([start()]);
  test.dispose(); expect(test.unsubscribe).toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
});

it('ignores other sessions, so their consults can neither crowd out nor reach this call', async () => {
  const test = harness(async () => ({ status: 'ok' }));
  for (let index = 0; index < 20; index += 1) test.send(start(`talk-realtime-consult-other-${index}`, 'agent:main:other'));
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS); await flush();
  expect(test.wait.mock.calls).toEqual([[run]]);
  expect(test.seen).toEqual([start(), { ...end(), recovered: true }]);
});

it('treats repeated progress of an open run as the same start, so the answer in flight still ends it, and a late frame cannot reopen it', async () => {
  const answers: ((value: { status: string }) => void)[] = [];
  const test = harness(() => new Promise(resolve => { answers.push(resolve); }));
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS);
  test.send(start()); test.send(start());
  answers[0]!({ status: 'ok' }); await flush();
  expect(test.seen).toEqual([start(), { ...end(), recovered: true }]);
  // A tool or assistant frame of the ended run arrives late.
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS * 3); await flush();
  expect(test.seen).toEqual([start(), { ...end(), recovered: true }]);
  expect(test.wait).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not double-end a run whose real terminal arrives during a check, or deliver after disposal', async () => {
  const answers: ((value: { status: string }) => void)[] = [];
  const test = harness(() => new Promise(resolve => { answers.push(resolve); }));
  test.send(start());
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS);
  test.send(end());
  answers[0]!({ status: 'ok' }); await flush();
  expect(test.seen).toEqual([start(), end()]);

  const other = 'talk-realtime-consult-2';
  test.send(start(other));
  await vi.advanceTimersByTimeAsync(CONSULT_CHECK_AFTER_MS);
  test.dispose(); answers[1]!({ status: 'ok' }); await flush();
  expect(test.seen).toEqual([start(), end(), start(other)]);
  expect(vi.getTimerCount()).toBe(0);
});

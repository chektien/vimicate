/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const save = vi.hoisted(() => vi.fn(async (_key: string, _rows: unknown) => {}));
vi.mock('../storage/workspaceStore', () => ({ saveTranscriptCache: save }));
import { flushPacedWriters } from '../storage/pacedWrites';
import { useTranscriptPersistence } from './useTranscriptPersistence';

type Hook = ReturnType<typeof useTranscriptPersistence>;
const rows = (text: string) => [{ id: 'row', role: 'assistant', text }] as WorkspaceMessage[];
let hook: Hook; let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: 1_000_000 }); save.mockClear();
  const authority = { current: { isActive: true } } as never;
  const refusals = { current: { filter: (_key: string, value: WorkspaceMessage[]) => value } } as never;
  function Probe() { hook = useTranscriptPersistence(authority, refusals); return null; }
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); });

it('writes a first change within half a second and rarely repeats a streaming thread', () => {
  hook.persistLater('one', rows('0'));
  vi.advanceTimersByTime(500);
  expect(save.mock.calls).toEqual([['one', rows('0')]]);
  for (let step = 1; step <= 2_400; step += 1) { hook.persistLater('one', rows(String(step))); vi.advanceTimersByTime(100); }
  // Four minutes of output: two more whole-thread writes, not eighty.
  expect(save).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(120_000);
  expect(save.mock.calls.at(-1)).toEqual(['one', rows('2400')]);
  const settled = save.mock.calls.length;
  vi.advanceTimersByTime(600_000);
  expect(save).toHaveBeenCalledTimes(settled);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not write a thread again when nothing changed since its last write', () => {
  hook.persistLater('one', rows('a')); vi.advanceTimersByTime(500);
  // Leaving a thread asks for a write whether or not it changed.
  hook.persistLater('one', rows('a')); vi.advanceTimersByTime(240_000);
  expect(save).toHaveBeenCalledTimes(1);
  hook.persistLater('one', rows('b')); vi.advanceTimersByTime(500);
  expect(save.mock.calls.at(-1)).toEqual(['one', rows('b')]);
});

it('writes again after a failed write', async () => {
  save.mockRejectedValueOnce(new Error('disk full'));
  hook.persistLater('one', rows('a')); await vi.advanceTimersByTimeAsync(500);
  hook.persistLater('one', rows('a')); await vi.advanceTimersByTimeAsync(240_000);
  expect(save).toHaveBeenCalledTimes(2);
});

it('writes an older thread again once storage may have dropped it', () => {
  for (let index = 0; index <= 64; index += 1) { hook.persistLater(`thread-${index}`, rows('a')); vi.advanceTimersByTime(500); }
  save.mockClear();
  hook.persistLater('thread-0', rows('a')); hook.persistLater('thread-64', rows('a')); vi.advanceTimersByTime(240_000);
  expect(save.mock.calls.map(call => call[0])).toEqual(['thread-0']);
});

it('writes what is waiting when the app leaves the screen', () => {
  hook.persistLater('one', rows('a')); vi.advanceTimersByTime(500);
  hook.persistLater('one', rows('b')); hook.persistLater('two', rows('c'));
  flushPacedWriters();
  expect(save.mock.calls.slice(1)).toEqual([['one', rows('b')], ['two', rows('c')]]);
});

it('writes what is waiting on unmount and drops what comes after suspension', async () => {
  hook.persistLater('one', rows('a')); vi.advanceTimersByTime(500);
  hook.persistLater('one', rows('b'));
  hook.suspendPersistence(); vi.advanceTimersByTime(240_000);
  expect(save).toHaveBeenCalledTimes(1);
  hook.persistLater('one', rows('c')); vi.advanceTimersByTime(500);
  hook.persistLater('one', rows('d'));
  await act(async () => root.unmount());
  expect(save.mock.calls.at(-1)).toEqual(['one', rows('d')]);
  flushPacedWriters();
  expect(save.mock.calls.at(-1)).toEqual(['one', rows('d')]);
});

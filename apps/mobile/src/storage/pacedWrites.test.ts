import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PacedWrites } from './pacedWrites';

const write = vi.fn<(key: string, value: string) => void>();
let paced: PacedWrites<string>;
beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); write.mockReset(); paced = new PacedWrites(write); });
afterEach(() => { vi.useRealTimers(); });

it('writes a first change within half a second, then at most every two minutes with the newest value', () => {
  paced.later('one', '0');
  vi.advanceTimersByTime(500);
  expect(write.mock.calls).toEqual([['one', '0']]);
  for (let step = 1; step <= 2_400; step += 1) { paced.later('one', String(step)); vi.advanceTimersByTime(100); }
  // Four minutes of changes: two writes, not one per change.
  expect(write).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(120_000);
  expect(write.mock.calls.at(-1)).toEqual(['one', '2400']);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not hold one key back for another', () => {
  paced.later('one', 'a'); vi.advanceTimersByTime(500);
  paced.later('one', 'b'); vi.advanceTimersByTime(1_000);
  paced.later('two', 'c'); vi.advanceTimersByTime(500);
  expect(write.mock.calls).toEqual([['one', 'a'], ['two', 'c']]);
  vi.advanceTimersByTime(118_500);
  expect(write.mock.calls.at(-1)).toEqual(['one', 'b']);
});

it('writes everything waiting at once when flushed, and nothing twice', () => {
  paced.later('one', 'a'); vi.advanceTimersByTime(500);
  paced.later('one', 'b'); paced.later('two', 'c');
  paced.flush();
  expect(write.mock.calls.slice(1)).toEqual([['one', 'b'], ['two', 'c']]);
  vi.advanceTimersByTime(240_000);
  expect(write).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it('forgets what is waiting when cleared', () => {
  paced.later('one', 'a'); paced.clear(); vi.advanceTimersByTime(240_000);
  expect(write).not.toHaveBeenCalled();
});

it('is not held up by a clock moved back', () => {
  paced.later('one', 'a'); vi.advanceTimersByTime(500);
  paced.later('one', 'b');
  vi.setSystemTime(Date.now() - 3_600_000);
  vi.advanceTimersByTime(120_000);
  expect(write.mock.calls.at(-1)).toEqual(['one', 'b']);
  vi.setSystemTime(Date.now() - 3_600_000);
  paced.later('one', 'c'); vi.advanceTimersByTime(500);
  expect(write.mock.calls.at(-1)).toEqual(['one', 'c']);
});

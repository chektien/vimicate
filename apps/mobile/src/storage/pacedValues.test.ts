import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const save = vi.hoisted(() => vi.fn(async (_key: string, _value: string) => {}));
vi.mock('./workspaceStore', () => ({ saveValue: save }));
import { saveValuePaced } from './pacedValues';
import { flushPacedWriters } from './pacedWrites';

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

it('saves a busy list soon after its first change, then every ten minutes and when the app leaves, always as it is at the write', () => {
  let list = 0; const change = () => { list += 1; saveValuePaced('unread', () => String(list)); };
  change(); vi.advanceTimersByTime(500);
  expect(save.mock.calls).toEqual([['unread', '1']]);
  for (let second = 0; second < 1_199; second += 1) { change(); vi.advanceTimersByTime(1_000); }
  // Twenty minutes with a change every second.
  expect(save.mock.calls.length).toBeLessThanOrEqual(3);
  change(); flushPacedWriters();
  expect(save.mock.calls.at(-1)).toEqual(['unread', String(list)]);
});

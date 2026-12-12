import { beforeEach, expect, it, vi } from 'vitest';
const storage = vi.hoisted(() => ({ writes: [] as Array<[string, string | null]>, fail: false }));
vi.mock('../storage/workspaceStore', () => ({
  saveHistoryReviewCache: async (key: string, payload: string | null) => {
    storage.writes.push([key, payload]);
    if (storage.fail) throw new Error('storage offline');
  },
}));
import { HistoryReviewWrites } from './historyReviewWrites';

beforeEach(() => { storage.writes = []; storage.fail = false; });

it('skips a review payload identical to the previous write for the same session', () => {
  const writes = new HistoryReviewWrites();
  writes.save('one', 'a');
  writes.save('one', 'a');
  writes.save('one', 'b');
  writes.save('one', 'a');
  expect(storage.writes).toEqual([['one', 'a'], ['one', 'b'], ['one', 'a']]);
});

it('writes the same payload again after a clear or a write for another session', () => {
  const writes = new HistoryReviewWrites();
  writes.save('one', 'a');
  writes.save('one', null);
  writes.save('one', null);
  writes.save('one', 'a');
  writes.save('two', 'a');
  writes.save('one', 'a');
  expect(storage.writes).toEqual([['one', 'a'], ['one', null], ['one', null], ['one', 'a'], ['two', 'a'], ['one', 'a']]);
});

it('writes the same payload again after the previous write failed', async () => {
  const writes = new HistoryReviewWrites();
  storage.fail = true;
  writes.save('one', 'a');
  await Promise.resolve(); await Promise.resolve();
  storage.fail = false;
  writes.save('one', 'a');
  expect(storage.writes).toEqual([['one', 'a'], ['one', 'a']]);
});

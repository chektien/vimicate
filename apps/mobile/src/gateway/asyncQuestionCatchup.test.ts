import { expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { HistoryProof } from './historyProof';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';

// BUG-346: a thread with an open question was read in full, up to 16 pages, on
// every return to the app and every change, although nothing or only its end moved.
const SESSION = '00000000-0000-4000-8000-000000000346';
const project = (updatedAt: number, state: WorkspaceProject['state'] = 'idle'): WorkspaceProject => ({
  id: 'a', sessionKey: 'agent:main:a', sessionId: SESSION, name: 'a', path: '', branch: '', starred: false, threadCount: 0, state, updatedAt });
const NEWEST = 60;
const drain = async () => { for (let i = 0; i < 400; i++) await Promise.resolve(); };
type Row = Record<string, unknown>;

function thread(length: number, options: { proofs?: boolean } = {}) {
  let n = 0; const rows: Row[] = []; const queued: Row[] = [];
  const add = (row: Row = { role: n % 4 ? 'assistant' : 'user', content: `row ${n}` }) => { rows.push({ timestamp: 1_798_000_000_000 + n * 1000, ...row, __openclaw: { id: `m${n}`, seq: n, ...(row.__openclaw as Row) } }); n++; };
  add({ role: 'assistant', content: 'Review?', openclawAsyncDelivery: { itemId: 'review', questions: [{ title: 'Review?', options: ['Yes', 'Later'] }] }, __openclaw: { runId: 'run' } });
  while (rows.length < length) add();
  const read = vi.fn(async (_key: string, offset: number, _preview?: number, limit = 80) => {
    const end = rows.length - offset; const start = Math.max(0, end - limit);
    return { sessionKey: 'agent:main:a', sessionId: SESSION, offset, totalMessages: rows.length, messages: structuredClone(rows.slice(start, end)), ...(queued.length ? { pendingInputs: { items: structuredClone(queued) } } : {}), hasMore: start > 0, ...(start > 0 ? { nextOffset: rows.length - start } : {}) };
  });
  const state = { proof: '1' };
  const proofs = vi.fn(async (keys: string[]) => new Map<string, HistoryProof>(options.proofs === false ? [] : keys.map(key => [key, { sessionId: SESSION, proof: state.proof.padStart(64, '0') }])));
  const owner = new AsyncQuestionOwner(); const published: WorkspaceMessage[][] = [];
  const discovery = new AsyncQuestionDiscovery(read, value => { published.push(value); owner.observe(value); }, undefined, proofs);
  const look = async (at: number, revision = 'connection1', running = false) => {
    discovery.reconcile([project(at, running ? 'running' : 'idle')], { revision, owns: () => true, ownerGeneration: () => owner.factGeneration, catchupSessions: new Set(['agent:main:a']) }); await drain();
    const calls = read.mock.calls.map(call => [call[1], call[3] ?? 80]); read.mockClear(); return calls;
  };
  const reply = () => add({ role: 'user', content: '> Review?\n\nYes', __openclaw: { replyToId: 'm0' } });
  return { rows, queued, add, reply, state, owner, published, look, discovery, read };
}
const ids = (rows: WorkspaceMessage[] | undefined) => rows?.map(row => row.id);
/** What a first, full read of the same thread publishes. */
const full = async (t: ReturnType<typeof thread>) => { const fresh = thread(0); fresh.rows.splice(0, fresh.rows.length, ...t.rows); fresh.queued.push(...t.queued); await fresh.look(1); return fresh.published[0]; };

it('does not read a thread with an open question again while the Gateway vouches that nothing changed', async () => {
  const t = thread(400);
  expect(await t.look(1)).toHaveLength(5);
  expect(await t.look(2)).toEqual([]);
  t.discovery.retire();
  expect(await t.look(2, 'connection2')).toEqual([]);
  // What it read is observed again, exactly as another full read would be.
  expect(t.published.length).toBe(3);
  expect(ids(t.published[2])).toEqual(ids(t.published[0]));
  expect([...t.owner.pendingCounts(() => true).values()]).toEqual([1]);
});

it('reads only the newest rows after a change, and still finds the answer', async () => {
  const t = thread(400); await t.look(1);
  t.add(); t.reply(); t.state.proof = '2';
  expect(await t.look(2)).toEqual([[0, NEWEST]]);
  expect(t.published.at(-1)).toHaveLength(t.rows.length);
  expect([...t.owner.pendingCounts(() => true).values()]).toEqual([]);
});

it('keeps up with a running thread one short page at a time', async () => {
  const t = thread(400, { proofs: false }); await t.look(1, 'connection1', true);
  for (let step = 2; step < 40; step++) { for (let i = 0; i < 12; i++) t.add(); expect(await t.look(step, 'connection1', true)).toEqual([[0, NEWEST]]); }
  expect(t.published.at(-1)).toEqual(await full(t));
});

it('reads on until the new rows meet the ones it has', async () => {
  const t = thread(400); await t.look(1);
  for (let i = 0; i < 150; i++) t.add(); t.state.proof = '2';
  expect(await t.look(2)).toEqual([[0, NEWEST], [60, 80], [140, 80]]);
  expect(t.published.at(-1)).toEqual(await full(t));
});

it('takes the end of the thread from the new read, so a row that was replaced there does not linger', async () => {
  const t = thread(400); await t.look(1);
  t.rows.splice(-2, 2); for (let i = 0; i < 3; i++) t.add(); t.state.proof = '2';
  expect(await t.look(2)).toEqual([[0, NEWEST]]);
  expect(ids(t.published.at(-1))).toEqual(t.rows.map(row => (row.__openclaw as Row).id));
});

it('reads in full again when the thread got shorter or the rows no longer meet', async () => {
  const shorter = thread(400); await shorter.look(1);
  shorter.rows.splice(300, 60); shorter.state.proof = '2';
  expect((await shorter.look(2)).at(-1)?.[0]).toBeGreaterThan(200);
  expect(shorter.published.at(-1)).toHaveLength(340);
  const rewritten = thread(400); await rewritten.look(1);
  for (const row of rewritten.rows.slice(200)) (row.__openclaw as Row).id = `new-${String((row.__openclaw as Row).id)}`;
  rewritten.add(); rewritten.state.proof = '2';
  await rewritten.look(2);
  expect(ids(rewritten.published.at(-1))).toEqual(rewritten.rows.map(row => (row.__openclaw as Row).id));
});

it('forgets what it read when the question store is cleared', async () => {
  const t = thread(400); await t.look(1); t.discovery.reset();
  expect(await t.look(1, 'connection2')).toHaveLength(5);
});

it('keeps no queued input among the rows it remembers', async () => {
  const t = thread(400, { proofs: false });
  t.queued.push({ id: 'steer', runId: 'run-steer', state: 'queued', acceptedAt: 1_798_000_900_000, message: { role: 'user', content: 'steer' } });
  await t.look(1, 'connection1', true);
  for (let step = 2; step < 6; step++) { for (let i = 0; i < 12; i++) t.add(); await t.look(step, 'connection1', true); }
  expect(t.published.at(-1)!.filter(row => row.id === 'pending-input:steer')).toHaveLength(1);
  expect(t.published.at(-1)).toEqual(await full(t));
  t.queued.length = 0; t.add({ role: 'user', content: 'steer' });
  await t.look(6, 'connection1', true);
  expect(t.published.at(-1)).toEqual(await full(t));
});

it('reads in full when a row appeared or went just before the ones it takes again', async () => {
  const inserted = thread(400); await inserted.look(1);
  inserted.reply(); inserted.rows.splice(-35, 0, inserted.rows.pop()!); inserted.add(); inserted.state.proof = '2';
  await inserted.look(2);
  expect(inserted.published.at(-1)).toEqual(await full(inserted));
  expect([...inserted.owner.pendingCounts(() => true).values()]).toEqual([]);
  const removed = thread(400); await removed.look(1);
  removed.rows.splice(-40, 1); removed.add(); removed.add(); removed.state.proof = '2';
  await removed.look(2);
  expect(removed.published.at(-1)).toEqual(await full(removed));
});

it('looks as far back as before when the rows never meet', async () => {
  const t = thread(400); await t.look(1);
  t.reply(); for (let i = 0; i < 1_265; i++) t.add(); t.state.proof = '2';
  await t.look(2);
  expect([...t.owner.pendingCounts(() => true).values()]).toEqual([]);
});

it('reads in full again after three hours, whatever the proof says', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_798_100_000_000);
  try {
    const t = thread(400); await t.look(1);
    clock.mockReturnValue(1_798_100_000_000 + 3 * 3_600_000 - 1); expect(await t.look(2)).toEqual([]);
    clock.mockReturnValue(1_798_100_000_000 + 3 * 3_600_000); expect(await t.look(3)).toHaveLength(5);
    expect(await t.look(4)).toEqual([]);
    // Added rows do not extend the time since the last full read.
    clock.mockReturnValue(1_798_100_000_000 + 5 * 3_600_000); t.add(); t.state.proof = '2'; expect(await t.look(5)).toEqual([[0, NEWEST]]);
    clock.mockReturnValue(1_798_100_000_000 + 6 * 3_600_000); expect(await t.look(6)).toHaveLength(6);
  } finally { clock.mockRestore(); }
});

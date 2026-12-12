import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

// Census-driven discovery under one authority (reads2 round 3). Rounds 1 and 2
// cut reads by probing the delta when the activity clock moved, accepting a
// delta of assistant and tool rows as inert, and waiting out a 15 s window per
// session. Sol's round 2 review found a hidden question in each part, so all
// three were removed. Each case below is one of Sol's scenarios. It fails on
// round 2 (77ab5455) and passes on main, whose rule is that a moved clock
// always reads at once.
const SESSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const project = (updatedAt: number): WorkspaceProject => ({
  id: 'a', sessionKey: 'a', sessionId: SESSION_ID, name: 'a', path: '', branch: '', starred: false, threadCount: 0, state: 'idle', updatedAt,
});
const native = (id: string, runId: string, rawSeq: number) => ({ id, runId, transcriptPosition: { source: 'codex', rawSeq } });
const question = (rawSeq: number, timestamp = 0) => ({
  role: 'assistant',
  content: 'Which?',
  timestamp,
  openclawAsyncDelivery: { itemId: 'item', questions: [{ title: 'Which?', options: ['A', 'B'] }] },
  __openclaw: native('question', 'origin', rawSeq),
});
const toolRows = (count: number, timestamp: number) => Array.from({ length: count }, (_, i) => ({
  role: i % 2 ? 'toolResult' : 'assistant',
  content: i % 2 ? 'ok' : [{ type: 'toolCall' }],
  stopReason: i % 2 ? undefined : 'toolUse',
  timestamp,
}));
const drain = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
let revision = 0;
const authority = () => ({ revision: `scene:${++revision}`, connection: 'socket', owns: () => true });

/** A fake Gateway over one transcript. Full reads return the newest 80 raw rows and, unless `cursor` is
 * false, a cursor at the transcript's length. A probe returns the rows since its cursor, or what `probeReply` says. */
function harness(rows: Record<string, unknown>[], probeReply?: () => unknown, cursor = true) {
  const owner = new AsyncQuestionOwner();
  const read = vi.fn(async () => ({ sessionKey: 'a', sessionId: SESSION_ID, messages: rows.slice(-80), ...(cursor ? { deltaCursor: `c:${rows.length}` } : {}) }));
  const probe = vi.fn(async (_key: string, cursor: string) => probeReply?.() ?? {
    kind: 'delta', messages: rows.slice(Number(cursor.split(':')[1])), deltaCursor: `c:${rows.length}`, sessionInfo: { sessionId: SESSION_ID },
  });
  const discovery = new AsyncQuestionDiscovery(read, messages => owner.observe(messages), probe);
  const pending = () => [...owner.pendingCounts(() => true)];
  return { owner, read, probe, discovery, pending };
}

/** Censuses every 5 s under the same authority, with no further change, for long enough to close any window. */
async function quietCensuses(t: ReturnType<typeof harness>, context: ReturnType<typeof authority>, updatedAt: number) {
  for (let tick = 0; tick < 6; tick++) {
    await vi.advanceTimersByTimeAsync(5_000);
    t.discovery.reconcile([project(updatedAt)], context);
    await drain();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it.each(['without a cursor', 'with a cursor'])(
  'reads a quiet thread at the census where it asks, before a tool burst pushes the question out of the 80-row read (%s)',
  async mode => {
    const rows: Record<string, unknown>[] = toolRows(2, 0);
    // Without a cursor the full read carries no deltaCursor, so discovery has nothing to probe.
    const t = harness(rows, undefined, mode === 'with a cursor');
    const context = authority();
    t.discovery.reconcile([project(1)], context);
    await drain();
    // At 5 s the thread asks, then a parallel tool batch writes 40 rows. At 10 s it writes 50 more.
    await vi.advanceTimersByTimeAsync(5_000);
    rows.push(question(3, 5_000), ...toolRows(40, 5_000));
    t.discovery.reconcile([project(2)], context);
    await drain();
    await vi.advanceTimersByTimeAsync(5_000);
    rows.push(...toolRows(50, 10_000));
    t.discovery.reconcile([project(3)], context);
    await drain();
    await quietCensuses(t, context, 3);
    expect(t.pending()).toEqual([['a', 1]]);
    if (mode === 'without a cursor') expect(t.probe).not.toHaveBeenCalled();
  },
);

it('still reads the census that moved the clock when a probe there would have timed out', async () => {
  const rows: Record<string, unknown>[] = toolRows(2, 0);
  const t = harness(rows, () => {
    throw new Error('timeout');
  });
  const context = authority();
  t.discovery.reconcile([project(1)], context);
  await drain();
  rows.push(question(3));
  t.discovery.reconcile([project(2)], context);
  await drain();
  // No later census moves the clock, so only this one could have found the question.
  await quietCensuses(t, context, 2);
  expect(t.pending()).toEqual([['a', 1]]);
  expect(t.read).toHaveBeenCalledTimes(2);
});

it('reopens a retired question when a late nonterminal row from its own run lands after the retiring turn', async () => {
  // The origin run asks at 20 and settles at 30. A later turn starts at 40 and succeeds at 60, which retires it.
  const rows: Record<string, unknown>[] = [
    question(20),
    { role: 'assistant', content: 'Done.', stopReason: 'stop', __openclaw: native('origin-end', 'origin', 30) },
    { role: 'user', content: 'Next task', __openclaw: native('start', 'later', 40) },
    { role: 'assistant', content: 'Done.', stopReason: 'stop', __openclaw: native('later-end', 'later', 60) },
  ];
  const t = harness(rows);
  const context = authority();
  t.discovery.reconcile([project(1)], context);
  await drain();
  expect(t.pending()).toEqual([]);
  // A late assistant row from the origin run carries no question metadata, yet extends that run past the later turn's start.
  rows.push({ role: 'assistant', content: 'Still working.', __openclaw: native('origin-late', 'origin', 70) });
  t.discovery.reconcile([project(2)], context);
  await drain();
  await quietCensuses(t, context, 2);
  expect(t.pending()).toEqual([['a', 1]]);
});

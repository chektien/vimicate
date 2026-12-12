// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
const storage = vi.hoisted(() => ({ reviews: [] as Array<string | null> }));
vi.mock('../storage/workspaceStore', () => ({
  saveTranscriptCache: async () => {}, loadTranscriptCache: async () => [],
  saveHistoryReviewCache: async (_key: string, payload: string | null) => { storage.reviews.push(payload); },
  loadHistoryReviewCache: async () => null,
}));
import { useGatewayHistory } from './useGatewayHistory';

// Readers of the cursor, the load-older state and both caches between a page
// publication and its commit. Each case is one from the round 1 review.
const key = 'agent:fixture:history-readers';
const generation = { sessionId: '00000000-0000-4000-9000-000000000452', sessionStartedAtMs: 1000 };
const project: WorkspaceProject = { id: key, sessionKey: key, name: 'History readers', path: '', branch: '', starred: false, threadCount: 0, state: 'idle', ...generation };
const registry = { capabilities: { archivedSessionFamily: 'archived-family-v1' } };
const selected = { current: key };
type Page = { sessionKey: string; hasMore: boolean; nextOffset: number | null; totalMessages: number; messages: Array<Record<string, unknown>> };
let root: Root;
let owner: ReturnType<typeof useGatewayHistory>;
let nudge: () => void;
let commits = 0;
const row = (id: string, timestamp: number) => ({ id, role: 'user', content: id, timestamp });
// One full visible increment, so each older load reads exactly one page.
const rows = (prefix: string, from: number) => Array.from({ length: 80 }, (_, index) => row(`${prefix}${index}`, from + index));
const page = (messages: Array<Record<string, unknown>>, nextOffset: number | null): Page => ({
  sessionKey: key, hasMore: nextOffset !== null, nextOffset, totalMessages: 500, messages });
const ids = (list: WorkspaceMessage[]) => list.filter(value => value.role !== 'run').map(value => value.id);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function client(history: (key: string, limit: number, offset: number) => Promise<Page>, archived?: () => Promise<unknown>) {
  return { status: 'connected', connectionRevision: 1, history, archivedHistoryRequest: archived ?? (async () => ({ messages: [] })),
    followSession: async () => {}, decorateMessages: (rows: WorkspaceMessage[]) => rows } as unknown as OpenClawClient;
}
async function mount(gateway: OpenClawClient, archive: Record<string, unknown> | null = registry) {
  function Probe() {
    const [, setNudge] = React.useState(0);
    nudge = () => setNudge(value => value);
    owner = useGatewayHistory(gateway, selected, () => {}, key);
    React.useLayoutEffect(() => { commits += 1; });
    return null;
  }
  await act(async () => root.render(<Probe />));
  await act(async () => { owner.resetHistory(project, archive); await owner.loadHistory(key); });
}

// React evaluates a dispatch eagerly only when neither fiber has pending lanes.
// A render that bails out clears both, as an idle app has before a page lands.
async function settleFiber() { await act(async () => nudge()); }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  storage.reviews = []; selected.current = key;
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it('keeps the visible cache on the committed rows when two overlapping older pages share one commit', async () => {
  const offsets: number[] = [];
  await mount(client(async (_key, _limit, offset) => {
    offsets.push(offset);
    return offset === 0 ? page([row('tail', 500)], 80) : page(rows('older-', 100), 160);
  }));
  await act(async () => {
    owner.updateSessionMessages(key, current => current);
    await owner.loadOlderHistory();
    await owner.loadOlderHistory();
  });
  expect(offsets).toEqual([0, 80, 80]);
  expect(ids(owner.messages)).toHaveLength(81);
  expect(ids(owner.visibleSessionMessages(key))).toEqual(ids(owner.messages));
});

it('writes nothing for an unchanged older page that suspension cancels before React applies it', async () => {
  await mount(client(async (_key, _limit, offset) => offset === 0
    ? page([row('older', 100), row('tail', 500)], 80) : page([row('older', 100)], null)), null);
  storage.reviews = [];
  await act(async () => {
    owner.updateSessionMessages(key, current => current);
    await owner.loadOlderHistory();
    owner.suspendHistoryPublication();
  });
  expect(ids(owner.messages)).toEqual(['older', 'tail']);
  expect(storage.reviews).toEqual([]);
  expect(ids(owner.visibleSessionMessages(key))).toEqual(['older', 'tail']);
});

it.each(['eager', 'queued'] as const)('blocks a failed archive after the final current page, so older loading stays off (%s)', async (dispatch) => {
  const last = deferred<Page>();
  await mount(client(async (_key, _limit, offset) => offset === 0 ? page([row('tail', 500)], 80) : last.promise,
    async () => { throw new Error('archive offline'); }));
  expect(owner.canLoadOlder).toBe(true);
  let request!: ReturnType<typeof owner.loadOlderHistory>;
  await act(async () => { request = owner.loadOlderHistory(); });
  if (dispatch === 'eager') await settleFiber();
  await act(async () => { last.resolve(page([row('older', 100)], null)); await request; });
  expect(ids(owner.messages)).toEqual(['older', 'tail']);
  expect(owner.historyProblem).toBe('archive offline');
  expect(owner.canLoadOlder).toBe(false);
});

it('starts a second older page from the advanced cursor when it begins before the first commits', async () => {
  const offsets: number[] = [];
  const first = deferred<Page>();
  await mount(client(async (_key, _limit, offset) => {
    offsets.push(offset);
    if (offset === 0) return page([row('tail', 500)], 80);
    return offset === 80 ? first.promise : page(rows('oldest-', 10), 240);
  }));
  let request!: ReturnType<typeof owner.loadOlderHistory>;
  await act(async () => { request = owner.loadOlderHistory(); });
  await settleFiber();
  await act(async () => {
    first.resolve(page(rows('older-', 100), 160));
    await request;
    await owner.loadOlderHistory();
  });
  expect(offsets).toEqual([0, 80, 160]);
  expect(ids(owner.messages)).toEqual(expect.arrayContaining(['oldest-0', 'older-0', 'tail']));
  expect(ids(owner.visibleSessionMessages(key))).toEqual(ids(owner.messages));
});

it('keeps a canonical reread in both caches when a refused prompt is flushed before React commits it', async () => {
  let reply: Promise<Page> = Promise.resolve(page([row('first', 100)], null));
  await mount(client(() => reply), null);
  const local: WorkspaceMessage = { id: 'local-refused', role: 'user', source: 'local', sessionKey: key, text: 'refused', timestamp: '150' };
  await act(async () => { owner.updateSessionMessages(key, current => [...current, local], 'optimistic-prompt'); });
  expect(ids(owner.messages)).toEqual(['first', 'local-refused']);
  const read = deferred<Page>();
  reply = read.promise;
  let request!: ReturnType<typeof owner.loadHistory>;
  await act(async () => { request = owner.loadHistory(key); });
  await settleFiber();
  await act(async () => {
    // No assistant text, so no native page preview state precedes the rows.
    read.resolve(page([row('first', 100), row('second', 200)], null));
    await request;
    owner.rejectPromptSubmission(key, local.id);
  });
  expect(ids(owner.messages)).toEqual(['first', 'second']);
  expect(ids(owner.visibleSessionMessages(key))).toEqual(['first', 'second']);
  expect(ids(owner.sessionMessages(key))).toEqual(['first', 'second']);
  expect(ids(owner.latestMessages)).toEqual(['first', 'second']);
});

// Round 1 deferred the latest-tail cache write to commit, so a prompt staged
// after a queued reread was dropped from the tail cache. Each evaluation now
// plans from its own inputs and writes the caches in the updater.
it('keeps a prompt staged after a queued canonical reread in the rows, the tail and both caches', async () => {
  let reply = page([row('first', 100)], null);
  await mount(client(async () => reply), null);
  reply = page([row('first', 100), row('second', 200)], null);
  const local: WorkspaceMessage = { id: 'local-staged', role: 'user', source: 'local', sessionKey: key, text: 'staged', timestamp: '300' };
  await act(async () => {
    nudge();
    await owner.loadHistory(key);
    owner.updateSessionMessages(key, current => [...current, local], 'optimistic-prompt');
  });
  expect(ids(owner.messages)).toEqual(expect.arrayContaining(['first', 'second', 'local-staged']));
  expect(ids(owner.visibleSessionMessages(key))).toEqual(ids(owner.messages));
  expect(ids(owner.sessionMessages(key))).toEqual(ids(owner.messages));
  expect(ids(owner.latestMessages)).toEqual(ids(owner.messages));
});

// Round 1 kept settled receipts in the committed value and built a new value
// whenever React re-applied one. A rebase that changes nothing now keeps the
// committed value: one commit for the page and one for the transition.
it('adds no commit when React rebases a page over a pending identity transition', async () => {
  await mount(client(async (_key, _limit, offset) => offset === 0 ? page([row('tail', 500)], 80) : page(rows('older-', 100), 160)), null);
  commits = 0;
  await act(async () => {
    React.startTransition(() => owner.updateSessionMessages(key, current => current));
    await owner.loadOlderHistory();
  });
  expect(ids(owner.messages)).toHaveLength(81);
  expect(commits).toBe(2);
});

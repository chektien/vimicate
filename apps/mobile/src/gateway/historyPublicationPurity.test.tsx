// @vitest-environment jsdom
import React, { act, startTransition } from 'react';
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

const key = 'agent:fixture:pure-history';
const generation = { sessionId: '00000000-0000-4000-9000-000000000451', sessionStartedAtMs: 1000 };
const project: WorkspaceProject = { id: key, sessionKey: key, name: 'Pure history', path: '', branch: '', starred: false, threadCount: 0, state: 'idle', ...generation };
const registry = { capabilities: { archivedSessionFamily: 'archived-family-v1' } };
const selected = { current: key };
let root: Root;
let owner: ReturnType<typeof useGatewayHistory>;
const page = (id: string, offset: number) => ({ sessionKey: key, hasMore: true, nextOffset: offset + 80, totalMessages: 500,
  messages: [{ id, role: 'user', content: id, timestamp: offset === 0 ? 500 : 100 }] });
const client = (history: OpenClawClient['history']) => ({ status: 'connected', history, followSession: async () => {},
  decorateMessages: (rows: WorkspaceMessage[]) => rows } as unknown as OpenClawClient);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  storage.reviews = []; selected.current = key;
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

async function mountStrict(gateway: OpenClawClient, onLatest?: (sessionKey: string, rows: WorkspaceMessage[]) => void) {
  function Probe() { owner = useGatewayHistory(gateway, selected, () => {}, key, true, undefined, onLatest); return <div>{owner.messages.length}</div>; }
  await act(async () => root.render(<React.StrictMode><Probe /></React.StrictMode>));
}

it('writes one review payload for one queued older page even when StrictMode replays its state updater', async () => {
  const history = vi.fn(async (_key: string, _limit: number, offset: number) => page(offset ? 'older-page' : 'tail', offset));
  await mountStrict(client(history as unknown as OpenClawClient['history']));
  await act(async () => { owner.resetHistory(project, registry); await owner.loadHistory(key); });
  storage.reviews = [];
  await act(async () => { await owner.loadOlderHistory(); });
  expect(owner.messages.map(row => row.id)).toEqual(['older-page', 'tail']);
  const pageWrites = storage.reviews.filter(payload => payload?.includes('older-page'));
  expect(pageWrites).toHaveLength(1);
  expect(owner.visibleSessionMessages(key).map(row => row.id)).toEqual(['older-page', 'tail']);
  expect(owner.canLoadOlder).toBe(true);
});

it('settles a page once while React rebases it over a pending transition', async () => {
  const history = vi.fn(async (_key: string, _limit: number, offset: number) => page(offset ? 'older-page' : 'tail', offset));
  await mountStrict(client(history as unknown as OpenClawClient['history']));
  await act(async () => { owner.resetHistory(project, registry); await owner.loadHistory(key); });
  storage.reviews = [];
  await act(async () => {
    startTransition(() => owner.updateSessionMessages(key, current => [...current]));
    await owner.loadOlderHistory();
  });
  expect(owner.messages.map(row => row.id)).toEqual(['older-page', 'tail']);
  expect(storage.reviews.filter(payload => payload?.includes('older-page'))).toHaveLength(1);
});

it('writes nothing for a queued older page that suspension cancels before React applies it', async () => {
  let finish!: (value: ReturnType<typeof page>) => void;
  const history = vi.fn((_key: string, _limit: number, offset: number) => offset === 0
    ? Promise.resolve(page('tail', 0)) : new Promise<ReturnType<typeof page>>(resolve => { finish = resolve; }));
  await mountStrict(client(history as unknown as OpenClawClient['history']));
  await act(async () => { owner.resetHistory(project, registry); await owner.loadHistory(key); });
  storage.reviews = [];
  await act(async () => {
    const request = owner.loadOlderHistory();
    finish({ ...page('older-page', 80), hasMore: false, nextOffset: 0 }); await request;
    owner.suspendHistoryPublication();
  });
  expect(owner.messages.map(row => row.id)).toEqual(['tail']);
  expect(owner.visibleSessionMessages(key).map(row => row.id)).toEqual(['tail']);
  expect(storage.reviews.filter(payload => payload?.includes('older-page'))).toEqual([]);
});

it('agrees with both caches when live rows are queued around a canonical reread', async () => {
  let rows = [{ id: 'first', role: 'user', content: 'first', timestamp: 100 }];
  const history = vi.fn(async () => ({ sessionKey: key, hasMore: false, nextOffset: null, totalMessages: rows.length, messages: rows }));
  await mountStrict(client(history as unknown as OpenClawClient['history']));
  await act(async () => { owner.resetHistory(project, null); await owner.loadHistory(key); });
  rows = [...rows, { id: 'second', role: 'assistant', content: 'second', timestamp: 200 }];
  const live = (id: string): WorkspaceMessage => ({ id, role: 'tool', source: 'live', sessionKey: key, runId: 'run', text: id, timestamp: '300' });
  await act(async () => {
    owner.updateSessionMessages(key, current => [...current, live('before-read')]);
    await owner.loadHistory(key);
    owner.updateSessionMessages(key, current => [...current, live('after-read')]);
  });
  const ids = (list: WorkspaceMessage[]) => list.map(row => row.id);
  expect(ids(owner.messages)).toEqual(expect.arrayContaining(['second', 'after-read']));
  expect(ids(owner.visibleSessionMessages(key))).toEqual(ids(owner.messages));
  expect(ids(owner.sessionMessages(key))).toEqual(ids(owner.messages));
  expect(ids(owner.latestMessages)).toEqual(ids(owner.messages));
});

it('publishes the canonical latest tail once per committed change under StrictMode', async () => {
  let rows = [{ id: 'first', role: 'user', content: 'first', timestamp: 100 }];
  const history = vi.fn(async () => ({ sessionKey: key, hasMore: false, nextOffset: null, totalMessages: rows.length, messages: rows }));
  const published: string[][] = [];
  await mountStrict(client(history as unknown as OpenClawClient['history']), (_key, tail) => published.push(tail.map(row => row.id)));
  await act(async () => { owner.resetHistory(project, null); await owner.loadHistory(key); });
  published.length = 0;
  rows = [...rows, { id: 'second', role: 'assistant', content: 'second', timestamp: 200 }];
  // A queued row update keeps React from evaluating the reread eagerly.
  await act(async () => { owner.updateSessionMessages(key, current => current); await owner.loadHistory(key); });
  expect(owner.messages.map(row => row.id)).toContain('second');
  expect(published.filter(ids => ids.includes('second'))).toHaveLength(1);
});

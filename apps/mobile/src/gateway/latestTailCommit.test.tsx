// @vitest-environment jsdom
import React, { act, startTransition, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
const stored = vi.hoisted(() => ({ review: Promise.resolve(null) as Promise<string | null> }));
vi.mock('../storage/workspaceStore', () => ({ saveTranscriptCache: async () => {}, loadTranscriptCache: async () => [],
  saveHistoryReviewCache: async () => {}, loadHistoryReviewCache: () => stored.review }));
import { useGatewayHistory } from './useGatewayHistory';
import { archivedStateForProject } from './archivedHistory';
import { serializedHistoryReview } from './persistentHistoryReview';

let root: Root; let node: HTMLDivElement; let owner: ReturnType<typeof useGatewayHistory>; let touch: () => void; let gate: Promise<void> | null = null; let commits: { messages: WorkspaceMessage[]; latest: WorkspaceMessage[] }[] = [];
const key = 'thread'; const selected = { current: key };
const project = (id: string): WorkspaceProject => ({ id, sessionKey: id, name: '', path: '', branch: '', starred: false, threadCount: 0, state: 'idle' });
const live = (id: string, text: string, sessionKey = key): WorkspaceMessage => ({ id, role: 'assistant', source: 'live', sessionKey, runId: 'r', text });
const rows = Array.from({ length: 400 }, (_, index) => ({ id: `r${index}`, role: 'user', content: `${index}`, timestamp: 1800000000000 + index }));
const client = { status: 'connected', followSession: async () => {}, decorateMessages: (messages: WorkspaceMessage[]) => messages,
  history: async (sessionKey: string, limit: number, offset: number) => { await gate; return ({ sessionKey, totalMessages: rows.length, hasMore: offset + limit < rows.length,
    nextOffset: offset + limit < rows.length ? offset + limit : null, messages: rows.slice(Math.max(0, rows.length - offset - limit), rows.length - offset) }); } } as unknown as OpenClawClient;
const ids = (messages: WorkspaceMessage[]) => messages.map(message => `${message.id}:${message.text}`);
const upsert = (message: WorkspaceMessage) => (current: WorkspaceMessage[]) => [...current.filter(row => row.id !== message.id), message];
/** A stream publication, as the workspace commits one. */
const delta = (message: WorkspaceMessage) => act(async () => { startTransition(() => owner.updateSessionMessages(message.sessionKey!, upsert(message))); });
const expectOneTail = () => expect(ids(owner.latestMessages)).toEqual(ids(owner.sessionMessages(owner.messageSessionKey)));
function Probe() { touch = useReducer((count: number) => count + 1, 0)[1]; owner = useGatewayHistory(client, selected, () => {}, key); commits.push({ messages: owner.messages, latest: owner.latestMessages }); return <div />; }
beforeEach(async () => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); selected.current = key; commits = []; gate = null; stored.review = Promise.resolve(null);
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
  await act(async () => { root.render(<Probe />); }); await act(async () => { owner.resetHistory(project(key), null); await owner.loadHistory(key); }); });
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

it('commits a stream delta once while the live tail is on screen', async () => {
  for (let step = 1; step <= 4; step += 1) {
    // Settled renders let React apply the next update as it is queued, as it does between deltas in the app.
    for (let settled = 0; settled < 2; settled += 1) await act(async () => root.render(<Probe />));
    commits = []; await delta(live('answer', `word ${step}`));
    expect(commits).toHaveLength(1); expect(owner.messages.at(-1)!.text).toBe(`word ${step}`); expectOneTail();
  }
});

it('does not render for a delta in a thread that is not on screen', async () => {
  commits = []; await delta(live('other', 'elsewhere', 'other')); expect(commits).toHaveLength(0);
});

it('keeps publishing the hidden tail, and nothing else, during an older review', async () => {
  await act(async () => { await owner.loadOlderHistory(); }); const review = ids(owner.messages);
  await delta(live('answer', 'while reviewing'));
  expect(ids(owner.messages)).toEqual(review); expect(owner.latestMessages.at(-1)!.text).toBe('while reviewing'); expect(owner.hasNewerHistory).toBe(true); expectOneTail();
});

it('never publishes the mounted review as the latest messages while the way back is still committing', async () => {
  await act(async () => { await owner.loadOlderHistory(); }); await delta(live('answer', 'while reviewing'));
  // An urgent render lands between the mode change and the rows it names.
  commits = []; await act(async () => { startTransition(() => owner.preparePromptSubmission(key)); root.render(<Probe />); });
  expect(commits.some(commit => !ids(commit.messages).includes('answer:while reviewing'))).toBe(true);
  for (const commit of commits) expect(ids(commit.latest)).toContain('answer:while reviewing');
  expectOneTail(); for (const step of ['a', 'b']) { await delta(live('answer', step)); expect(owner.latestMessages.at(-1)!.text).toBe(step); expectOneTail(); }
  for (let settled = 0; settled < 2; settled += 1) await act(async () => root.render(<Probe />));
  commits = []; await delta(live('answer', 'c')); expect(commits).toHaveLength(1);
});

it('agrees with the owned tail across review, send, refresh, recovery and thread switches', async () => {
  const steps: (() => unknown)[] = [
    () => owner.updateSessionMessages(key, upsert(live('answer', 'one'))), () => owner.loadOlderHistory(), () => owner.updateSessionMessages(key, upsert(live('answer', 'two'))),
    () => owner.preparePromptSubmission(key), () => owner.updateSessionMessages(key, upsert({ id: 'local-p', role: 'user', source: 'local', sessionKey: key, text: 'sent' }), 'optimistic-prompt'),
    () => owner.loadHistory(key), () => owner.loadOlderHistory(), () => owner.restoreLatestHistory(),
    () => { selected.current = 'other'; owner.resetHistory(project('other'), null); }, () => owner.loadHistory('other'), () => owner.updateSessionMessages(key, upsert(live('answer', 'parked'))),
    () => { selected.current = key; owner.resetHistory(project(key), null); }, () => { owner.suspendHistoryPublication(); owner.resumeHistoryPublication(); },
    () => owner.updateSessionMessages(key, upsert(live('answer', 'three'))),
  ];
  for (const step of steps) {
    await act(async () => { await step(); }); expectOneTail();
    for (const commit of commits.splice(0)) expect(commit.latest).toBeDefined();
  }
  expect(owner.messages.at(-1)!.text).toBe('three');
});

const held = () => { let release!: () => void; gate = new Promise<void>(resolve => { release = () => { gate = null; resolve(); }; }); return release; };
/** A pending update on the owner, so React applies the next one while rendering rather than as it is queued. */
const queued = () => touch();

const settle = async () => { for (let render = 0; render < 2; render += 1) await act(async () => root.render(<Probe />)); };

it.each(['nothing else', 'an already applied review extension'] as const)('keeps the tail when a newer refresh cancels the queued way back, after %s', async (before) => {
  await act(async () => { await owner.loadOlderHistory(); }); await delta(live('answer', 'while reviewing'));
  const tail = ids(owner.latestMessages); const review = ids(owner.messages); let release = held(); let extension: Promise<unknown> | undefined;
  if (before !== 'nothing else') await act(async () => { extension = owner.loadOlderHistory(); });
  await settle(); commits = [];
  await act(async () => {
    release(); await extension; queued(); await owner.restoreLatestHistory();
    release = held(); void owner.loadHistory(key);
  });
  // The way back is gone, so a review is still mounted while the mode is already latest.
  expect(ids(owner.messages)).not.toContain('answer:while reviewing'); expect(commits.length).toBeGreaterThan(0);
  if (before === 'nothing else') expect(ids(owner.messages)).toEqual(review); else expect(ids(owner.messages)).not.toEqual(review);
  for (const commit of commits) expect(ids(commit.latest)).toEqual(tail);
  expectOneTail(); await settle(); expect(ids(owner.latestMessages)).toEqual(tail);
  await act(async () => { release(); }); expect(ids(owner.latestMessages)).toContain('answer:while reviewing'); expectOneTail();
});

it('keeps the tail when the way back from a restored startup review is cancelled', async () => {
  const generation = { sessionId: '00000000-0000-4000-b000-000000000001', sessionStartedAtMs: 1800000000000 };
  const cold = { ...project('cold'), ...generation } as WorkspaceProject;
  const registry = { capabilities: { archivedSessionFamily: 'archived-family-v1' } };
  stored.review = Promise.resolve(serializedHistoryReview({ generation, archive: archivedStateForProject(cold, registry), cursor: null, windowMode: 'older', reviewEntryIntent: 'fallback', historyFailure: null, historyProblem: '' },
    [{ id: 'archived', role: 'user', source: 'history', sessionKey: 'cold', text: 'archived row' }]));
  let release = held(); let entry: Promise<unknown> | undefined;
  await act(async () => { selected.current = 'cold'; owner.resetHistory(cold, registry); entry = owner.loadHistory('cold', 'reveal-current'); });
  expect(ids(owner.messages)).toEqual(['archived:archived row']); expect(owner.latestMessages).toEqual([]); await settle(); commits = [];
  await act(async () => { release(); queued(); await entry; release = held(); void owner.loadHistory('cold'); });
  expect(ids(owner.messages)).toEqual(['archived:archived row']); expectOneTail(); await settle();
  expect(owner.latestMessages.at(-1)!.text).toBe('399'); for (const commit of commits) expect(ids(commit.latest)).not.toContain('archived:archived row');
  await act(async () => { release(); }); expect(owner.messages.at(-1)!.text).toBe('399'); expectOneTail();
});

it('never lends the previous thread\'s rows to a thread whose switch was cancelled by suspension', async () => {
  await delta(live('answer', 'first thread')); const first = ids(owner.sessionMessages(key));
  await settle();
  await act(async () => { queued(); selected.current = 'other'; owner.resetHistory(project('other'), null); owner.suspendHistoryPublication(); });
  expect(owner.messageSessionKey).toBe('other');
  for (const row of owner.latestMessages) expect(row.sessionKey).toBe('other');
  await act(async () => owner.resumeHistoryPublication());
  for (const list of [owner.messages, owner.latestMessages]) for (const row of list) expect(row.sessionKey).toBe('other');
  await delta(live('other-answer', 'second thread', 'other'));
  expect(ids(owner.messages)).toEqual(['other-answer:second thread']); expect(ids(owner.sessionMessages('other'))).toEqual(['other-answer:second thread']); expectOneTail();
  await act(async () => { selected.current = key; owner.resetHistory(project(key), null); });
  expect(ids(owner.sessionMessages(key))).toEqual(first); expect(ids(owner.messages)).toEqual(first); expectOneTail();
  expect(ids(owner.sessionMessages('other'))).toEqual(['other-answer:second thread']);
});

it('does not park the first thread\'s rows as the second\'s when a third is chosen after a cancelled switch', async () => {
  await delta(live('answer', 'first thread'));
  await settle();
  await act(async () => {
    queued(); selected.current = 'second'; owner.resetHistory(project('second'), null); owner.suspendHistoryPublication();
  });
  await act(async () => { queued(); owner.resumeHistoryPublication(); selected.current = 'third'; owner.resetHistory(project('third'), null); });
  expect(owner.visibleSessionMessages('second')).toEqual([]); expect(owner.sessionMessages('second')).toEqual([]);
  expect(owner.messages).toEqual([]); expect(owner.latestMessages).toEqual([]);
  await act(async () => { selected.current = key; owner.resetHistory(project(key), null); });
  expect(owner.messages.at(-1)!.text).toBe('first thread'); expectOneTail();
});

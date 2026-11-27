// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
const saved = vi.hoisted(() => ({ reviews: [] as Array<string | null> }));
vi.mock('../storage/workspaceStore', () => ({
  saveTranscriptCache: async () => {}, loadTranscriptCache: async () => [],
  saveHistoryReviewCache: async (_key: string, payload: string | null) => { saved.reviews.push(payload); }, loadHistoryReviewCache: async () => null,
}));
vi.mock('react-native', () => ({
  Pressable: ({ children, accessibilityLabel }: { children: React.ReactNode; accessibilityLabel?: string }) => <button aria-label={accessibilityLabel}>{children}</button>,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
}));
vi.mock('../transcript/TranscriptDateDivider', () => ({ TranscriptDateDivider: () => null }));
vi.mock('../transcript/TranscriptHistoryOmission', () => ({ TranscriptHistoryOmission: () => null }));
import { EARLIER_HISTORY_NOT_FOUND } from './olderHistoryBoundary';
import { TranscriptHistoryEnd } from '../transcript/TranscriptHistoryEnd';
import { TranscriptHistoryStart } from '../transcript/TranscriptHistoryStart';
import { useGatewayHistory } from './useGatewayHistory';

const key = 'agent:fixture:boundary';
const sessionId = '00000000-0000-4000-8000-000000000117';
const archivedId = '00000000-0000-4000-8000-000000000116';
const project: WorkspaceProject = { id: key, sessionKey: key, name: 'fixture', path: '', branch: '', starred: false, threadCount: 0, state: 'idle', sessionId, sessionStartedAtMs: 1 };
const wire = (n: number) => ({ role: 'user', content: `text ${n}`, timestamp: 1_800_000_000_000 + n * 1_000, __openclaw: { id: `m${n}` } });
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => wire(from + index));
let root: Root; let node: HTMLDivElement; let owner: ReturnType<typeof useGatewayHistory>;
const selected = { current: key };
const ids = () => owner.messages.filter(row => row.role !== 'run').map(row => row.id);

function setup(initial: ReturnType<typeof wire>[]) {
  const served = { current: initial, sessionId, size: 80 };
  const history = vi.fn(async (_key: string, limit: number, offset: number) => {
    const end = served.current.length - offset; const messages = served.current.slice(Math.max(0, end - Math.min(limit, served.size)), end); const next = offset + messages.length;
    return { sessionKey: key, sessionId: served.sessionId, messages, offset, totalMessages: served.current.length, hasMore: next < served.current.length, ...(next < served.current.length ? { nextOffset: next } : {}) };
  });
  const archivedHistoryRequest = vi.fn(async (): Promise<Record<string, unknown>> => ({ messages: [{ role: 'user', content: 'archived', __openclaw: { id: 'archived' } }] }));
  const client = { status: 'connected', connectionRevision: 1, history, archivedHistoryRequest, followSession: async () => {}, decorateMessages: (rows: WorkspaceMessage[]) => rows } as unknown as OpenClawClient;
  return { served, history, archivedHistoryRequest, client };
}
async function mount(client: OpenClawClient, registry: Record<string, unknown> | null = null) {
  function Probe() { owner = useGatewayHistory(client, selected, () => {}, key); return null; }
  await act(async () => root.render(<Probe />));
  await act(async () => { owner.resetHistory(project, registry); await owner.loadHistory(key); });
}
async function older() {
  let result: Awaited<ReturnType<typeof owner.loadOlderHistory>>;
  await act(async () => { result = await owner.loadOlderHistory(); });
  await act(async () => { await result?.publication; });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); saved.reviews.length = 0; selected.current = key;
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

describe('older history whose oldest mounted row canonical history no longer names', () => {
  async function lost() {
    const view = setup(range(1, 3));
    await mount(view.client);
    // A same-session reset: the mounted rows stay, and only newer records are served.
    view.served.current = range(20, 24);
    await act(async () => { await owner.loadHistory(key); });
    expect(ids().slice(0, 3)).toEqual(['m1', 'm2', 'm3']);
    expect(owner.canLoadOlder).toBe(true);
    view.history.mockClear();
    return view;
  }

  it('says so once, keeps every row in place and reads nothing again', async () => {
    const view = await lost();
    const before = ids(); const rows = owner.messages;
    await older();
    expect(view.history.mock.calls.map(call => call[2])).toEqual([0]);
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
    expect(owner.canLoadOlder).toBe(false);
    for (let attempt = 0; attempt < 3; attempt += 1) { await older(); await act(async () => { await owner.retryHistory(); }); }
    expect(view.history).toHaveBeenCalledOnce();
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
    expect(owner.loadingOlder).toBe(false);
    expect(owner.messages).toEqual(rows);
    expect(ids()).toEqual(before);
  });

  it('stays settled through a refresh, a thread switch and a return to the latest messages', async () => {
    const view = await lost();
    const before = ids();
    await older();
    view.served.current = range(20, 25);
    await act(async () => { await owner.loadHistory(key); });
    await act(async () => { selected.current = 'other'; owner.resetHistory({ ...project, id: 'other', sessionKey: 'other' }, null); });
    await act(async () => { selected.current = key; owner.resetHistory(project, null); });
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND); expect(owner.canLoadOlder).toBe(false);
    await act(async () => { await owner.restoreLatestHistory(); });
    view.history.mockClear();
    await older();
    expect(view.history).not.toHaveBeenCalled();
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
    expect(ids().slice(0, before.length)).toEqual(before);
  });

  it('settles a scan that spans several requests and then stops', async () => {
    const view = await lost();
    view.served.current = range(100, 139); view.served.size = 1;
    for (let request = 0; request < 4 && !owner.historyProblem; request += 1) await older();
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
    expect(view.history.mock.calls.length).toBeGreaterThan(32);
    const reads = view.history.mock.calls.length;
    await older();
    expect(view.history).toHaveBeenCalledTimes(reads);
  });

  it('looks again once the oldest mounted row is a different one', async () => {
    const view = await lost();
    await older();
    view.history.mockClear();
    view.served.current = range(20, 40);
    await act(async () => { owner.resetHistory(project, null, [{ id: 'm30', role: 'user', text: 'text 30', source: 'history', sessionKey: key, transcriptSessionId: sessionId, timestamp: '1800000030000' }]); });
    await older();
    expect(view.history.mock.calls.length).toBeGreaterThan(0);
    expect(owner.historyProblem).toBe('');
    expect(ids().slice(0, 11)).toEqual(range(20, 30).map(row => row.__openclaw.id));
  });

  it('keeps an interrupted or foreign scan retryable', async () => {
    const view = await lost();
    view.history.mockRejectedValueOnce(new Error('offline'));
    await older();
    expect(owner.historyProblem).toBe('offline');
    view.served.sessionId = archivedId;
    await older();
    expect(owner.historyProblem).toBe('Older history boundary is no longer available.');
    view.served.sessionId = sessionId;
    await older();
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
  });

  it('never settles a row from an earlier generation against the current one', async () => {
    const view = await lost();
    await act(async () => { owner.resetHistory(project, null, [{ id: 'old', role: 'user', text: 'old', source: 'history', sessionKey: key, transcriptSessionId: archivedId, timestamp: '1700000030000' }]); });
    for (let attempt = 0; attempt < 3; attempt += 1) await older();
    expect(view.history.mock.calls.length).toBeGreaterThan(0);
    expect(owner.historyProblem).not.toBe(EARLIER_HISTORY_NOT_FOUND);
  });

  it('never presents an archived page as its predecessor, and saves no new field', async () => {
    const view = setup(range(1, 3));
    const registry = { capabilities: { archivedSessionFamily: 'sqlite-family-v1', sessionHistory: 'sqlite-display-v1' } };
    await mount(view.client, registry);
    view.served.current = range(20, 24);
    await act(async () => { await owner.loadHistory(key); });
    const before = ids();
    for (let attempt = 0; attempt < 3; attempt += 1) await older();
    expect(owner.historyProblem).toBe(EARLIER_HISTORY_NOT_FOUND);
    expect(view.archivedHistoryRequest).not.toHaveBeenCalled();
    expect(ids()).toEqual(before);
    for (const payload of saved.reviews) if (payload) {
      const review = JSON.parse(payload) as Record<string, unknown>;
      expect(Object.keys(review).sort()).toEqual(['archive', 'cursor', 'generation', 'historyFailure', 'historyProblem', 'messages', 'transcriptProjectionVersion', 'version']);
      expect(Object.keys((review.cursor ?? {}) as object).sort()).toEqual(['hasMore', 'nextOffset', 'sessionKey', 'totalMessages']);
    }
  });
});

it('shows the settled state as plain text with nothing to retry, and other failures as before', async () => {
  const start = async (problem: string) => { await act(async () => root.render(<TranscriptHistoryStart loading={false} problem={problem} canLoad fontScale={1} omission={false} onRetry={() => {}} onLoad={() => {}} />)); return node; };
  expect((await start(EARLIER_HISTORY_NOT_FOUND)).textContent).toBe(EARLIER_HISTORY_NOT_FOUND);
  expect(node.querySelector('button')).toBeNull();
  expect((await start('offline')).textContent).toBe('history unavailable · offline · tap to retry');
  const end = async (problem: string) => { await act(async () => root.render(<TranscriptHistoryEnd onPress={() => {}} problem={problem} />)); return node.textContent; };
  expect(await end(EARLIER_HISTORY_NOT_FOUND)).not.toContain('Latest history unavailable');
  expect(await end('offline')).toContain('Latest history unavailable');
});

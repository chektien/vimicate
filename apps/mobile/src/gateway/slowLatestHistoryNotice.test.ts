import { afterEach, describe, expect, it, vi } from 'vitest';

let requestCount = 0;
vi.mock('expo-crypto', () => ({ randomUUID: () => `request-${++requestCount}` }));
vi.mock('expo-device', () => ({ isDevice: false, deviceType: 2, DeviceType: { PHONE: 1, TABLET: 2 } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordGatewayDiagnostic: () => undefined }));
vi.mock('./deviceIdentity', () => ({ buildDeviceAuth: async () => ({}), loadOrCreateIdentity: async () => ({}) }));
vi.mock('./mobileBootstrap', () => ({ bootstrapMobileOperator: async () => ({ deviceToken: '', scopes: [] }) }));

import { OpenClawClient } from './OpenClawClient';
import type { GatewayProfile } from './setupCode';
import { LatestHistoryRecovery, latestHistoryRecoveryNotice } from './latestHistoryRecovery';
import { createLatestHistoryActions, type LatestHistoryActionsContext } from './latestHistoryLoading';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { HistoryArchiveRecovery } from './historyArchiveRecovery';
import { HistoryRefreshDeferral } from './historyRefreshDeferral';
import { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import { SessionHistoryCache } from './sessionHistoryCache';
import { authorizedHistoryStatePublication } from './historyReviewPublication';
import { reconcileHistoryCursor } from './historyTransport';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const sessionKey = 'one';
const profile = { endpoint: 'ws://gateway.test', credentialKind: 'deviceToken', credential: 'token' } as unknown as GatewayProfile;

class StubSocket {
  static instances: StubSocket[] = [];
  sent: string[] = [];
  onmessage: unknown; onerror: unknown; onclose: unknown;
  constructor() { StubSocket.instances.push(this); }
  send(frame: string) { this.sent.push(frame); }
  close() { /* not needed */ }
}

const page = (seqs: number[], nextOffset: number | null, totalMessages = 1000, prompt = 804) => ({
  sessionKey, sessionId: '00000000-0000-4000-8000-000000000330', hasMore: nextOffset !== null, nextOffset, totalMessages,
  messages: seqs.map(seq => ({ role: seq === prompt ? 'user' : 'assistant', content: `row ${seq}`,
    ...(seq === prompt ? { idempotencyKey: 'run-330:user' } : seq === 826 ? { runId: 'run-330' } : {}),
    __openclaw: { id: `row-${seq}`, transcriptPosition: { source: 'sqlite', rawSeq: seq } } })),
});
/** Whole-transcript size each read reports, in read order. A running thread keeps appending. */
type Serve = (offset: number, read: number) => Record<string, unknown>;
const steady: Serve = offset => offset === 0 ? page([804, 819, 826], 80) : page([747, 748, 786, 790, 792], 160);
const growing = (totals: number[], prompt = 804): Serve => (offset, read) => offset === 0
  ? page([804, 819, 826].filter(seq => seq !== prompt || prompt === 804), 80, totals[read], prompt)
  : page([747, 748, 786, 790, 792], 160, totals[read], prompt);

/** A Gateway whose history replies take the scripted delay, or never arrive (`null`).
 * Create it before fake timers so its unanswered connect challenge stays out of the clock. */
function slowGateway(delays: Array<number | null>, serve: Serve = steady) {
  StubSocket.instances = [];
  const previous = globalThis.WebSocket;
  (globalThis as { WebSocket?: unknown }).WebSocket = StubSocket;
  const real = new OpenClawClient();
  void real.connect(profile).catch(() => undefined);
  (globalThis as { WebSocket?: unknown }).WebSocket = previous;
  const socket = StubSocket.instances[0]!;
  const offsets: number[] = [];
  socket.send = (raw: string) => {
    const frame = JSON.parse(raw) as { id: string; method: string; params: { offset: number } };
    if (frame.method !== 'chat.history') return;
    offsets.push(frame.params.offset);
    const delay = delays.shift();
    if (delay === null || delay === undefined) return;
    const payload = serve(frame.params.offset, offsets.length - 1);
    setTimeout(() => (socket.onmessage as (event: { data: string }) => void)({ data: JSON.stringify({ type: 'res', id: frame.id, ok: true, payload }) }), delay);
  };
  const client = {
    status: 'connected', connectionRevision: 0,
    history: real.history.bind(real),
    followSession: vi.fn().mockResolvedValue(undefined),
    decorateMessages: (messages: WorkspaceMessage[]) => messages,
  } as unknown as OpenClawClient;
  return { client, offsets, close: () => real.disconnect() };
}

function selectedThread(client: OpenClawClient) {
  // The submitted prompt's thread was last read before a tool-heavy turn appended rows.
  const state = { messages: messagesFromPayload(page([747], 80)) as WorkspaceMessage[] };
  const recovery = new LatestHistoryRecovery();
  const context: LatestHistoryActionsContext = {
    client, latestRecovery: recovery,
    selectedRef: { current: sessionKey },
    publicationAuthority: { current: new HistoryPublicationAuthority() },
    latestRequestRevision: { current: 0 }, historySelectionRevision: { current: 0 },
    windowMode: { current: 'latest' }, reviewEntryIntent: { current: null }, historyFailure: { current: null },
    cursor: { current: null }, archive: { current: null }, workspacePath: { current: '' },
    olderRequest: { current: new OlderHistoryRequestAuthority() },
    deferredLatestRefresh: { current: new HistoryRefreshDeferral() },
    archiveRecovery: { current: new HistoryArchiveRecovery() },
    latestTailCache: { current: new SessionHistoryCache() }, historyCache: { current: new SessionHistoryCache() },
    hydrateSharedNarration: vi.fn().mockResolvedValue([]),
    setHistoryMessages: vi.fn((key, action, _side, ownsPublication, candidateCursor) => {
      const publication = authorizedHistoryStatePublication(key, context.selectedRef.current, sessionKey, ownsPublication, state.messages, action);
      if (!publication.owned) return;
      state.messages = publication.messages;
      context.cursor.current = reconcileHistoryCursor(candidateCursor === undefined ? context.cursor.current : candidateCursor, state.messages, key);
      context.historyCache.current.store(key, state.messages);
      context.latestTailCache.current.store(key, state.messages);
    }),
    setHistoryProblem: vi.fn(), setCanLoadOlder: vi.fn(), setLoadingOlder: vi.fn(), onDetail: vi.fn(),
    persistLater: vi.fn(), persistHistoryReview: vi.fn(), clearPersistedHistoryReview: vi.fn(),
  };
  context.historyCache.current.store(sessionKey, state.messages);
  context.latestTailCache.current.store(sessionKey, state.messages);
  // Every change in the notice the transcript renders, starting from none.
  const notices: string[] = [];
  recovery.subscribe(() => {
    const notice = latestHistoryRecoveryNotice(recovery.snapshot());
    if (notice !== (notices.at(-1) ?? '')) notices.push(notice);
  });
  const rawSeqs = () => state.messages.map(row => row.displayPosition?.rawSeq);
  return { context, recovery, notices, rawSeqs, actions: createLatestHistoryActions(context) };
}

describe('latest history after a submission on a slow Gateway', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['15 s and 30 s', [15_000, 30_000]],
    ['30 s and 47 s', [30_000, 47_000]],
    ['47 s and 15 s', [47_572, 15_000]],
  ] as const)('converges without a retry notice when its pages answer after %s', async (_label, delays) => {
    const gateway = slowGateway([...delays]);
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(delays[0] + delays[1]);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets).toEqual([0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([747, 748, 804, 826]));
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  it('raises one retry notice for a read that really times out and clears it once on the converging retry', async () => {
    const gateway = slowGateway([null, 30_000, 47_000]);
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      void thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(thread.notices).toEqual(['Latest messages unavailable · retrying…']);
      await vi.advanceTimersByTimeAsync(3_000 + 30_000 + 47_000);
      expect(thread.notices).toEqual(['Latest messages unavailable · retrying…', '']);
      expect(gateway.offsets).toEqual([0, 0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([747, 748, 804, 826]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(gateway.offsets).toHaveLength(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  it('still reports a continuity page that never answers as a real failure', async () => {
    const gateway = slowGateway([15_000, null]);
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      void thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(15_000 + 60_000 - 1);
      expect(thread.notices).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(thread.notices).toEqual(['Latest messages unavailable · retrying…']);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  // A run still appending moves the tail between a read's pages, so offsets
  // counted from page one's tail no longer prove contiguity. That is not a
  // failed read and must not raise the retry notice.
  it('restarts once from the newest page when the transcript grows during a refresh', async () => {
    const gateway = slowGateway([15_000, 30_000, 15_000, 30_000], growing([1000, 1012, 1012, 1012]));
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(90_000);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets).toEqual([0, 80, 0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([747, 748, 804, 826]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(gateway.offsets).toHaveLength(4);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  it('publishes the newest window after one restart when the transcript keeps growing', async () => {
    const gateway = slowGateway([15_000, 30_000, 15_000, 30_000], growing([1000, 1012, 1024, 1036]));
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(90_000);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets).toEqual([0, 80, 0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([804, 819, 826]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(gateway.offsets).toHaveLength(4);
      expect(vi.getTimerCount()).toBe(0);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  it('restarts a prompt lookback the same way when the transcript grows under it', async () => {
    // The newest page holds the run's final but not its prompt, so the read looks back one page.
    const gateway = slowGateway([15_000, 30_000, 15_000, 30_000, 30_000], growing([1000, 1012, 1012, 1012, 1012], 790));
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(150_000);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets.slice(0, 4)).toEqual([0, 80, 0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([790, 826]));
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  // The restart's 80-record page ends at row 1000 and its prompt lookback is too
  // tall, so sizing asks for 40 records. That page already holds row 1001, then
  // its own lookback moves. Older paging cannot reach a newer row, so the read
  // must publish the 40-record page rather than the older 80-record one.
  it('publishes the newest offset-zero page fetched during sizing when its lookback moves', async () => {
    const tall = Array.from({ length: 500 }, (_, line) => `prompt line ${line}`).join('\n');
    const rows = (total: number, nextOffset: number, seqs: number[]) => ({
      sessionKey, sessionId: '00000000-0000-4000-8000-000000000330', hasMore: true, nextOffset, totalMessages: total,
      messages: seqs.map(seq => ({ role: seq === 950 ? 'user' : 'assistant', content: seq === 950 ? tall : `row ${seq}`,
        ...(seq === 950 ? { idempotencyKey: 'run-1000:user' } : seq === 1000 ? { runId: 'run-1000' } : {}),
        __openclaw: { id: `row-${seq}`, transcriptPosition: { source: 'sqlite', rawSeq: seq } } })),
    });
    const reads = [
      () => page([804, 819, 826], 80, 998),
      () => page([747, 748, 786, 790, 792], 160, 999),
      () => rows(1000, 80, [990, 1000]),
      () => rows(1000, 160, [950]),
      () => rows(1001, 40, [990, 1000, 1001]),
      () => rows(1002, 80, [950]),
    ];
    const gateway = slowGateway(reads.map(() => 5_000), (_offset, read) => reads[read]!());
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(60_000);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets).toEqual([0, 80, 0, 80, 0, 40]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([1000, 1001]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(gateway.offsets).toHaveLength(6);
      expect(vi.getTimerCount()).toBe(0);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });

  it('publishes the newest page without its prompt context when the lookback keeps moving', async () => {
    const gateway = slowGateway([15_000, 30_000, 15_000, 30_000], growing([1000, 1012, 1024, 1036], 790));
    vi.useFakeTimers();
    const thread = selectedThread(gateway.client);
    try {
      const read = thread.actions.loadHistory(sessionKey);
      await vi.advanceTimersByTimeAsync(90_000);
      await read;
      expect(thread.notices).toEqual([]);
      expect(gateway.offsets).toEqual([0, 80, 0, 80]);
      expect(thread.rawSeqs()).toEqual(expect.arrayContaining([804, 819, 826]));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(gateway.offsets).toHaveLength(4);
      expect(vi.getTimerCount()).toBe(0);
    } finally { thread.recovery.dispose(); gateway.close(); }
  });
});

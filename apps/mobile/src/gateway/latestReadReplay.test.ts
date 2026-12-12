import { afterEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { createLatestHistoryActions, type LatestHistoryActionsContext } from './latestHistoryLoading';
import { CanonicalHistoryFreshness, canonicalHistoryToken } from './canonicalHistoryFreshness';
import { GatewayRefreshBatch } from './gatewayRefreshBatch';
import { refreshIntentForGatewayEvent } from './gatewayEvents';
import { shouldHydrateSelectedHistory } from './historyRefreshPolicy';
import { SessionEventRevisions } from './sessionEventRevisions';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { HistoryArchiveRecovery } from './historyArchiveRecovery';
import { HistoryRefreshDeferral } from './historyRefreshDeferral';
import { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import { SessionHistoryCache } from './sessionHistoryCache';

// Deterministic replay of the selected thread's `latest` reads over 28 minutes
// (reads2). Real parts: event refresh intents, the 2 s/5 s refresh batch, the
// latest-history actions with their in-flight joining, and canonical freshness
// with the event revisions the transport counts. The census step follows
// useGatewaySessionRefresh: hydrate the selected thread unless a run owns it,
// reusing a fresh retained tail. Traffic: other sessions emit sessions.changed
// every 2 s, so a census lands every 5 s. The notes thread runs for 2 minutes
// in every 3 (a prompt starts it, a tool row and sessions.changed every 15 s, a
// terminal lifecycle and final end it), then gets a subagent completion while
// idle. As on the live Gateway, the row's lastActivityAt is its newest message's timestamp.
type Frame = { type: 'event'; event: string; payload: Record<string, unknown> };
const KEY = 'agent:main:notes';
const notes = (updatedAt: number): WorkspaceProject => ({
  id: KEY, sessionKey: KEY, sessionId: 'id-notes', name: KEY, path: '', branch: '', starred: false, threadCount: 0, state: 'idle', updatedAt,
});

/** `withProofs` gives the client the plugin's proof method: no proof while a run is active, else a digest of the rows. */
function harness(withProofs = false) {
  // `rows` holds each transcript row's timestamp. `lastActivityAt` is the session row's clock.
  // `metadataClock`, when set, replaces it on the page with only the updatedAt that read marks bump.
  const gateway: { lastActivityAt: number; rows: number[]; metadataClock?: number; active: boolean; proofCalls: number } = { lastActivityAt: 1, rows: [1], active: false, proofCalls: 0 };
  const census = { project: notes(1) };
  const revisions = new SessionEventRevisions();
  const freshness = new CanonicalHistoryFreshness();
  freshness.tokenFor = key => canonicalHistoryToken(revisions.revision(key), key === KEY ? census.project : undefined, null);
  const history = vi.fn(async () => ({
    sessionKey: KEY,
    sessionId: 'id-notes',
    sessionInfo: gateway.metadataClock === undefined
      ? { sessionId: 'id-notes', lastActivityAt: gateway.lastActivityAt }
      : { sessionId: 'id-notes', updatedAt: gateway.metadataClock },
    messages: gateway.rows.slice(-80).map((timestamp, i) => ({ role: 'assistant', content: `row ${i}`, timestamp, __openclaw: { id: `row-${timestamp}-${i}` } })),
  }));
  const request = vi.fn(async (_method: string, params: Record<string, unknown>) => {
    gateway.proofCalls += 1;
    return { schemaVersion: 1, sessions: (params.routes as string[]).map(sessionKey => gateway.active ? { sessionKey }
      : { sessionKey, sessionId: 'id-notes', proof: `${gateway.rows.length.toString(16)}a${gateway.rows.at(-1)!.toString(16)}`.padStart(64, '0') }) };
  });
  const client = { status: 'connected', connectionRevision: 1, history, followSession: async () => undefined, decorateMessages: (rows: unknown) => rows,
    ...(withProofs ? { request } : {}) };
  const latestTail = new SessionHistoryCache();
  const selection = { current: 0 };
  const context: LatestHistoryActionsContext = {
    client: client as unknown as OpenClawClient,
    historyFreshness: freshness,
    selectedRef: { current: KEY },
    publicationAuthority: { current: new HistoryPublicationAuthority() },
    latestRequestRevision: { current: 0 },
    historySelectionRevision: selection,
    windowMode: { current: 'latest' },
    reviewEntryIntent: { current: null },
    historyFailure: { current: null },
    cursor: { current: null },
    archive: { current: null },
    workspacePath: { current: '' },
    olderRequest: { current: new OlderHistoryRequestAuthority() },
    deferredLatestRefresh: { current: new HistoryRefreshDeferral() },
    archiveRecovery: { current: new HistoryArchiveRecovery() },
    latestTailCache: { current: latestTail },
    historyCache: { current: new SessionHistoryCache() },
    hydrateSharedNarration: async () => [],
    setHistoryMessages: (key, action) => {
      latestTail.store(key, typeof action === 'function' ? action(latestTail.restore(key) ?? []) : action);
    },
    setHistoryProblem: () => undefined,
    setCanLoadOlder: () => undefined,
    setLoadingOlder: () => undefined,
    onDetail: () => undefined,
    persistLater: () => undefined,
    persistHistoryReview: () => undefined,
    clearPersistedHistoryReview: () => undefined,
  };
  const { loadHistory } = createLatestHistoryActions(context);
  /** A transcript row written at the next activity tick. */
  const appendRow = () => {
    gateway.lastActivityAt += 1;
    gateway.rows.push(gateway.lastActivityAt);
  };
  /** The census learns the session row's clock, then hydrates the thread unless a run owns it. */
  const runCensus = async (runActive = false) => {
    census.project = notes(gateway.lastActivityAt);
    if (shouldHydrateSelectedHistory(false, runActive, latestTail.restore(KEY) ?? [])) await loadHistory(KEY, 'preserve-review', false, true);
  };
  return { gateway, revisions, history, client, selection, loadHistory, appendRow, runCensus, census };
}

async function replay(withProofs = false) {
  vi.useFakeTimers();
  const batch = new GatewayRefreshBatch();
  try {
    const { gateway, revisions, history, loadHistory, appendRow, runCensus } = harness(withProofs);
    let runActive = false;
    const setActive = (active: boolean) => { runActive = active; gateway.active = active; };
    const receive = (frame: Frame, terminal = false) => {
      revisions.note(frame);
      batch.schedule(refreshIntentForGatewayEvent(frame, KEY), KEY, terminal, () => {
        const plan = batch.take(KEY, runActive);
        if (plan.refreshHistory) void loadHistory(KEY, 'preserve-review', plan.requiredHistorySessionKey === KEY);
        if (plan.refreshSessions) void runCensus(runActive);
      }, runActive);
    };
    const write = (role: string, extra: Record<string, unknown> = {}) => {
      appendRow();
      receive({ type: 'event', event: 'session.message', payload: { sessionKey: KEY, message: { role, content: role, ...extra } } });
      receive({ type: 'event', event: 'sessions.changed', payload: { sessionKey: KEY, phase: 'message' } });
    };
    await loadHistory(KEY, 'reveal-current');
    for (let second = 1; second <= 28 * 60; second++) {
      await vi.advanceTimersByTimeAsync(1_000);
      const phase = second % 180;
      if (second % 2 === 0) receive({ type: 'event', event: 'sessions.changed', payload: { sessionKey: `other-${second % 7}` } });
      if (phase === 1) {
        setActive(true);
        write('user');
      }
      if (runActive && phase % 15 === 0 && phase < 120) {
        appendRow();
        receive({ type: 'event', event: 'sessions.changed', payload: { sessionKey: KEY } });
      }
      if (phase === 120) {
        setActive(false);
        write('assistant', { stopReason: 'stop' });
        receive({ type: 'event', event: 'agent', payload: { sessionKey: KEY, stream: 'lifecycle', data: { phase: 'end' } } }, true);
      }
      if (phase === 150) write('user', { provenance: { kind: 'inter_session' } });
    }
    return withProofs ? { reads: history.mock.calls.length, proofCalls: gateway.proofCalls } : history.mock.calls.length;
  } finally {
    batch.clear();
    vi.useRealTimers();
  }
}

afterEach(() => {
  vi.useRealTimers();
});

it('replays 28 minutes of the selected thread: a census that learns a clock the last read saw still reads (main)', async () => {
  // Rounds 1 and 2 reused the event read for that census (47 to 29). No page or census field proves the page
  // holds every row through the clock, so round 3 removed the reuse and keeps main's count.
  expect(await replay()).toBe(47);
});

// Each case: the census knows clock 1, a row written at 2 drives an event read whose page shows 2,
// then the census learns 2. Main reads that census again whenever any token part moved.
async function readThenCensus(between: (h: ReturnType<typeof harness>) => void) {
  const h = harness();
  await h.runCensus();
  h.appendRow();
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  between(h);
  await h.runCensus();
  return h.history.mock.calls.length - before;
}

it('reads the census after an event read when a delayed final with the same timestamp landed in between (Sol, fails on round 2)', async () => {
  // The page already held a row at 2. A final also stamped 2 lands without an event this thread saw.
  const reads = await readThenCensus(h => {
    h.gateway.rows.push(h.gateway.lastActivityAt);
  });
  expect(reads).toBe(1);
});

it('reads the census after a thread switch away and back (Neon scenario 1, fails on round 1)', async () => {
  // resetHistory bumps the selection revision on each selection change.
  const reads = await readThenCensus(h => {
    h.selection.current += 2;
  });
  expect(reads).toBe(1);
});

it('reads the census after a reconnect, although event revisions survive it (Neon scenario 1, fails on round 1)', async () => {
  const reads = await readThenCensus(h => {
    h.client.connectionRevision += 1;
  });
  expect(reads).toBe(1);
});

it('reads the census when a run end was saved before its last message (Neon scenario 2, fails on round 1)', async () => {
  const h = harness();
  await h.runCensus();
  h.appendRow();
  // The run end moves the row's clock to 3 before its final row reaches the transcript.
  h.gateway.lastActivityAt = 3;
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  // The final row lands at 3 with no further event, and the census reports 3.
  h.gateway.rows.push(3);
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('never lets a page row that has only the metadata clock cover a later message (Neon scenario 1, fails on round 1)', async () => {
  const h = harness();
  await h.runCensus();
  // A read mark moved the row's updatedAt to 500. The page has no explicit activity.
  h.gateway.metadataClock = 500;
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  // A message at 2 lands without an event this thread saw, and the census reports 2.
  h.appendRow();
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('replays the same 28 minutes with Gateway completeness proofs: a census that only learns the clock keeps the tail (BUG-337)', async () => {
  // The 18 census reads after run ends and idle subagent completions are kept from the tail (47 to 29). Each read takes
  // one small proof call first (waiting at most briefly for it), and a census that may keep the tail takes one more.
  // A kept tail is then recorded for that census state, so the following censuses at the same state ask nothing
  // (round 1 asked again on every census until the next read: 110 calls, now 47).
  expect(await replay(true)).toEqual({ reads: 29, proofCalls: 47 });
});

// Proof-enabled versions of the reads2 regressions: each still reads, because the proof moved or cannot vouch.
async function provenReadThenCensus(between: (h: ReturnType<typeof harness>) => void) {
  const h = harness(true);
  await h.runCensus();
  h.appendRow();
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  between(h);
  await h.runCensus();
  return h.history.mock.calls.length - before;
}

it('with proofs, keeps the tail when only the census clock moved since the read', async () => {
  expect(await provenReadThenCensus(() => undefined)).toBe(0);
});

it('with proofs, reads the census after a delayed final with the same timestamp (Sol, round 2 case)', async () => {
  expect(await provenReadThenCensus(h => { h.gateway.rows.push(h.gateway.lastActivityAt); })).toBe(1);
});

it('with proofs, reads when a run is active, the proof call fails, an event arrived or the run state changed', async () => {
  expect(await provenReadThenCensus(h => { h.gateway.active = true; })).toBe(1);
  expect(await provenReadThenCensus(h => { (h.client as { request: ReturnType<typeof vi.fn> }).request.mockRejectedValueOnce(new Error('timeout')); })).toBe(1);
  expect(await provenReadThenCensus(h => { h.revisions.note({ type: 'event', event: 'session.message', payload: { sessionKey: KEY, message: { role: 'assistant' } } }); })).toBe(1);
  const h = harness(true);
  await h.runCensus();
  h.appendRow();
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  h.census.project = { ...notes(h.gateway.lastActivityAt + 1), state: 'running' };
  await h.loadHistory(KEY, 'preserve-review', false, true);
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('with proofs, a row that lands between the proof and the read is covered: the next census reads again', async () => {
  const h = harness(true);
  await h.runCensus();
  h.appendRow();
  // The proof is read first, then the row lands before the page: the recorded proof predates the page.
  const request = (h.client as { request: ReturnType<typeof vi.fn> }).request;
  const original = request.getMockImplementation() as (method: string, params: Record<string, unknown>) => Promise<unknown>;
  request.mockImplementationOnce(async (method: string, params: Record<string, unknown>) => {
    const value = await original(method, params);
    h.gateway.rows.push(h.gateway.lastActivityAt);
    return value;
  });
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
  // That read recorded a current proof, so the following census keeps the tail.
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('with proofs, reads the census when a run end was saved before its last message (Neon scenario 2)', async () => {
  const h = harness(true);
  await h.runCensus();
  h.appendRow();
  h.gateway.lastActivityAt = 3;
  await h.loadHistory(KEY);
  const before = h.history.mock.calls.length;
  h.gateway.rows.push(3);
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

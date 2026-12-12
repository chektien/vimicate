import { afterEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { createLatestHistoryActions, type LatestHistoryActionsContext } from './latestHistoryLoading';
import { CanonicalHistoryFreshness, canonicalHistoryToken } from './canonicalHistoryFreshness';
import { SessionEventRevisions } from './sessionEventRevisions';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { HistoryArchiveRecovery } from './historyArchiveRecovery';
import { HistoryRefreshDeferral } from './historyRefreshDeferral';
import { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import { SessionHistoryCache } from './sessionHistoryCache';
import { PROOF_BRIEF_WAIT_MS, PROOF_TIMEOUT_MS } from './historyProof';
import type { LatestHistoryVouch } from './latestHistoryProof';

// BUG-337 r2: the latest owner's proof reads. Fable's r1 probe L1 showed a proof call that never answers holding every
// latest page for 10 s. These cases also pin the guards r1 left untested (Fable S5 A17, A19) and M3, M4.
const lookback = vi.hoisted(() => ({ problem: '' }));
vi.mock('./latestHistoryRead', async original => {
  const actual = await original<typeof import('./latestHistoryRead')>();
  return { ...actual, readLatestHistoryWindow: async (...args: Parameters<typeof actual.readLatestHistoryWindow>) => {
    const completed = await actual.readLatestHistoryWindow(...args);
    return completed && lookback.problem ? { ...completed, lookbackProblem: lookback.problem } : completed;
  } };
});

const KEY = 'agent:main:notes';
const notes = (updatedAt: number, state: WorkspaceProject['state'] = 'idle'): WorkspaceProject => ({
  id: KEY, sessionKey: KEY, sessionId: 'id-notes', name: KEY, path: '', branch: '', starred: false, threadCount: 0, state, updatedAt,
});

function harness() {
  const gateway = { lastActivityAt: 1, rows: [1] as number[], proof: undefined as (() => Promise<unknown>) | undefined };
  const census = { project: notes(1) };
  const revisions = new SessionEventRevisions();
  const freshness = new CanonicalHistoryFreshness();
  freshness.tokenFor = key => canonicalHistoryToken(revisions.revision(key), key === KEY ? census.project : undefined, null);
  const history = vi.fn(async () => ({ sessionKey: KEY, sessionId: 'id-notes', sessionInfo: { sessionId: 'id-notes', lastActivityAt: gateway.lastActivityAt },
    messages: gateway.rows.map((timestamp, i) => ({ role: 'assistant', content: `row ${i}`, timestamp, __openclaw: { id: `row-${timestamp}-${i}` } })) }));
  const digest = () => `${gateway.rows.length.toString(16)}a${gateway.rows.at(-1)!.toString(16)}`.padStart(64, '0');
  // Like the real client, a request that does not answer rejects at its own timeout.
  const request = vi.fn((_method: string, _params: Record<string, unknown>, timeoutMs: number) => gateway.proof
    ? gateway.proof().then(value => value ?? new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), timeoutMs)))
    : Promise.resolve({ schemaVersion: 1, sessions: [{ sessionKey: KEY, sessionId: 'id-notes', proof: digest() }] }));
  const client = { status: 'connected', connectionRevision: 1, history, request, followSession: async () => undefined, decorateMessages: (rows: unknown) => rows };
  const latestTail = new SessionHistoryCache();
  const selection = { current: 0 };
  const context: LatestHistoryActionsContext = {
    client: client as unknown as OpenClawClient, historyFreshness: freshness, selectedRef: { current: KEY },
    publicationAuthority: { current: new HistoryPublicationAuthority() }, latestRequestRevision: { current: 0 }, historySelectionRevision: selection,
    windowMode: { current: 'latest' }, reviewEntryIntent: { current: null }, historyFailure: { current: null }, cursor: { current: null }, archive: { current: null },
    workspacePath: { current: '' }, olderRequest: { current: new OlderHistoryRequestAuthority() }, deferredLatestRefresh: { current: new HistoryRefreshDeferral() },
    archiveRecovery: { current: new HistoryArchiveRecovery() }, latestTailCache: { current: latestTail }, historyCache: { current: new SessionHistoryCache() },
    hydrateSharedNarration: async () => [],
    setHistoryMessages: (key, action) => { latestTail.store(key, typeof action === 'function' ? action(latestTail.restore(key) ?? []) : action); },
    setHistoryProblem: () => undefined, setCanLoadOlder: () => undefined, setLoadingOlder: () => undefined, onDetail: () => undefined,
    persistLater: () => undefined, persistHistoryReview: () => undefined, clearPersistedHistoryReview: () => undefined,
  };
  const { loadHistory } = createLatestHistoryActions(context);
  const appendRow = () => { gateway.lastActivityAt += 1; gateway.rows.push(gateway.lastActivityAt); };
  const runCensus = (state: WorkspaceProject['state'] = 'idle') => { census.project = notes(gateway.lastActivityAt, state); return loadHistory(KEY, 'preserve-review', false, true); };
  /** Reads, then a row lands with its event and is read: the record now holds a proof, and the census knows an older clock. */
  const readThenClockOnly = async () => { await runCensus(); appendRow(); await loadHistory(KEY); return history.mock.calls.length; };
  const tail = () => latestTail.restore(KEY)?.length ?? 0;
  return { gateway, census, revisions, history, request, client, selection, loadHistory, appendRow, runCensus, readThenClockOnly, tail };
}

/** The plugin's answer for the rows as they are now. */
const answer = (h: ReturnType<typeof harness>) => ({ schemaVersion: 1, sessions: [{ sessionKey: KEY, sessionId: 'id-notes',
  proof: `${h.gateway.rows.length.toString(16)}a${h.gateway.rows.at(-1)!.toString(16)}`.padStart(64, '0') }] });

afterEach(() => { vi.useRealTimers(); lookback.problem = ''; });

it('does not hold a latest page behind a proof that never answers (Fable probe L1, fails on bf2ecdb3)', async () => {
  vi.useFakeTimers();
  const h = harness();
  h.gateway.proof = async () => undefined;
  const pending = h.loadHistory(KEY, 'reveal-current');
  await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS);
  expect(h.history).toHaveBeenCalledOnce();
  await pending;
  // After the proof call timed out, nobody asks again on this connection for a while, so the next read does not wait at all.
  await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS);
  const asked = h.request.mock.calls.length;
  h.appendRow();
  await h.loadHistory(KEY);
  expect(h.request.mock.calls.length).toBe(asked);
  expect(h.history).toHaveBeenCalledTimes(2);
});

it('asks for no proof while the census shows the run active, and reads', async () => {
  const h = harness();
  h.census.project = notes(1, 'running');
  await h.loadHistory(KEY);
  expect(h.request).not.toHaveBeenCalled();
  expect(h.history).toHaveBeenCalledOnce();
});

it('records no proof for a read that ended with a lookback problem, so a clock-only census still reads (Fable M4)', async () => {
  const h = harness();
  await h.runCensus();
  h.appendRow();
  lookback.problem = 'earlier prompt context: offline';
  await h.loadHistory(KEY);
  lookback.problem = '';
  const before = h.history.mock.calls.length;
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('reads when an event arrives while the reuse proof is read (Fable S5 A17)', async () => {
  const h = harness();
  const before = await h.readThenClockOnly();
  h.gateway.proof = async () => {
    h.gateway.proof = undefined;
    h.revisions.note({ type: 'event', event: 'session.message', payload: { sessionKey: KEY, message: { role: 'assistant' } } });
    return answer(h);
  };
  await h.runCensus();
  expect(h.history.mock.calls.length - before).toBe(1);
});

it('reads once the last real read is older than the reuse limit, though the proof is equal (Fable S5 A19)', async () => {
  vi.useFakeTimers();
  const h = harness();
  const before = await h.readThenClockOnly();
  await h.runCensus();
  expect(h.history.mock.calls.length).toBe(before);
  // The reuse limit is 10 minutes.
  await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
  h.gateway.lastActivityAt += 1;
  await h.runCensus();
  expect(h.history.mock.calls.length).toBe(before + 1);
});

it('records a kept tail for the state seen before its proof, so a row that moves the clock during the proof is read next', async () => {
  const h = harness();
  const before = await h.readThenClockOnly();
  h.gateway.lastActivityAt += 1;
  h.census.project = notes(h.gateway.lastActivityAt);
  // The census asks at clock 3. The row at 4 lands after the proof was answered, and a census that learns 4 arrives
  // before the reuse decision. The kept tail is recorded for clock 3, so the following census at 4 reads.
  h.gateway.proof = async () => { const value = answer(h); h.appendRow(); h.census.project = notes(h.gateway.lastActivityAt); h.gateway.proof = undefined; return value; };
  await h.loadHistory(KEY, 'preserve-review', false, true);
  expect(h.history.mock.calls.length).toBe(before);
  await h.runCensus();
  expect(h.history.mock.calls.length).toBe(before + 1);
  // The same state again needs neither a read nor a proof.
  const asked = h.request.mock.calls.length;
  await h.loadHistory(KEY, 'preserve-review', false, true);
  expect([h.history.mock.calls.length, h.request.mock.calls.length]).toEqual([before + 1, asked]);
});

it('reports a vouched read only when its own page was requested after the proof (Fable M3)', async () => {
  const h = harness();
  await h.runCensus();
  const proof = { sessionId: 'id-notes', proof: '1'.padStart(64, '0') };
  const fresh: LatestHistoryVouch = { proof };
  await h.loadHistory(KEY, 'keep-review', true, false, 'finalRecovery', fresh);
  expect(fresh.read).toBe(true);
  // A reader read is in flight when the check asks. It loses its authority before it completes, so the check
  // receives that older page, which started before the proof and vouches for nothing.
  let release: (() => void) | undefined;
  h.history.mockImplementationOnce(async () => { await new Promise<void>(resolve => { release = resolve; }); return { sessionKey: KEY, sessionId: 'id-notes', messages: [] } as never; });
  const older = h.loadHistory(KEY);
  for (let i = 0; i < 50 && !release; i++) await Promise.resolve();
  const joined: LatestHistoryVouch = { proof };
  const page = h.loadHistory(KEY, 'keep-review', true, false, 'finalRecovery', joined);
  h.selection.current += 1;
  release!();
  await Promise.all([older, page]);
  // No read of its own was made for the check: it received the older page.
  expect(h.history).toHaveBeenCalledTimes(3);
  expect(joined.read).not.toBe(true);
});

// Fable r2 SF2 (probe L8). The proof and the page are requested together, and the Gateway runs the two handlers
// concurrently. If the page were composed before the proof, a row landing between them would be in the recorded
// proof and missing from the tail, and the next clock-only census would keep that tail. The owner awaits the proof
// reply before it requests the page.
it('requests the page only after the proof answered, so a row landing in between is in the tail it vouches for (Fable probe L8)', async () => {
  vi.useFakeTimers();
  const h = harness();
  await h.runCensus();
  h.appendRow();
  // The Gateway answers the proof 50 ms after it is asked, for the rows as they are then. A row lands 25 ms in,
  // without an event and without moving the clock.
  h.gateway.proof = () => new Promise(resolve => setTimeout(() => resolve(answer(h)), 50));
  const reading = h.loadHistory(KEY);
  await vi.advanceTimersByTimeAsync(25);
  h.gateway.rows.push(h.gateway.lastActivityAt);
  await vi.advanceTimersByTimeAsync(200); await reading;
  h.gateway.proof = undefined;
  expect(h.tail()).toBe(h.gateway.rows.length);
  // A clock-only census with an equal proof keeps the tail. It must hold every row.
  h.gateway.lastActivityAt += 1;
  await h.runCensus();
  expect(h.tail()).toBe(h.gateway.rows.length);
});

// Fable r2 SF3 (probe L5). An equal proof keeps the tail and records the census state, but keeps the time of the last
// real read, so repeated equal proofs cannot stretch reuse past the 10 minute limit.
it('keeps the last real read time when an equal proof keeps the tail, so equal proofs never extend the reuse limit (Fable probe L5)', async () => {
  vi.useFakeTimers();
  const h = harness();
  const start = await h.readThenClockOnly();
  const kept: boolean[] = [];
  // A clock-only census every 4 minutes, each with an equal proof.
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    h.gateway.lastActivityAt += 1;
    const reads = h.history.mock.calls.length;
    await h.runCensus();
    kept.push(h.history.mock.calls.length === reads);
  }
  // Kept at 4 and 8 minutes, read at 12 (over 10 minutes since the last real read), kept again at 16.
  expect(kept).toEqual([true, true, false, true]);
  expect(h.history.mock.calls.length).toBe(start + 1);
});

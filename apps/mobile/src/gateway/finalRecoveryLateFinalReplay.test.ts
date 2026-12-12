import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import { createLatestHistoryActions, type LatestHistoryActionsContext } from './latestHistoryLoading';
import { CanonicalHistoryFreshness } from './canonicalHistoryFreshness';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { HistoryArchiveRecovery } from './historyArchiveRecovery';
import { HistoryRefreshDeferral } from './historyRefreshDeferral';
import { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { SessionHistoryCache } from './sessionHistoryCache';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { SessionRunRegistry } from './sessionRunRegistry';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nativeRequire = createRequire(require.resolve('react-native/package.json'));
const NativeAbortController = nativeRequire('abort-controller').AbortController as typeof AbortController;
const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[] }));
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
vi.mock('../async/guardedBackgroundTask', async (original) => ({
  ...await original<object>(),
  launchGuardedBackgroundTask: (run: () => unknown) => {
    background.tasks.push(Promise.resolve(run()).catch(() => undefined));
  },
}));
import { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';

// Sol's round 3 replay (reads2), with the real recovery owner reading through
// the real latest-history actions. Recovery reads only the newest 80 rows, so
// a final that lands without an event and is then pushed out of that window
// is seen only by a read in between. The thread holds an older obligation
// already decayed to the 15 minute cadence. A newer run ends and its final is
// in history at the first check. The older final lands silently at `landsAtS`.
// With `burst`, 80 tool rows follow at `burstAtS`. Main finds it on the newer
// run's fast ladder (11.5 s) or on the first steady probe after it (107.5 s).
type Row = { role: string; content: string; runId?: string; timestamp: number; __openclaw: { id: string } };
const MINUTE = 60_000;
const KEY = 'agent:main:notes';

async function replay({ landsAtS, burstAtS, burst = true, withProofs = false }: { landsAtS: number; burstAtS: number; burst?: boolean; withProofs?: boolean }) {
  const rows: Row[] = Array.from({ length: 10 }, (_, i) => ({ role: 'user', content: `old ${i}`, timestamp: i + 1, __openclaw: { id: `old-${i}` } }));
  const row = (role: string, content: string, runId?: string): Row => ({ role, content, ...(runId ? { runId } : {}), timestamp: rows.length + 1, __openclaw: { id: `row-${rows.length}` } });
  const history = vi.fn(async (_key: string, limit: number) => ({ sessionKey: KEY, sessionId: 'id-notes', sessionInfo: { sessionId: 'id-notes', lastActivityAt: rows.length }, messages: rows.slice(-limit) }));
  // With proofs, the plugin's digest moves with every row, the silently landed final and the burst included.
  const request = vi.fn(async (_method: string, params: Record<string, unknown>) => ({ schemaVersion: 1,
    sessions: (params.routes as string[]).map(sessionKey => ({ sessionKey, sessionId: 'id-notes', proof: rows.length.toString(16).padStart(64, '0') })) }));
  const client = { status: 'connected', connectionRevision: 1, history, followSession: async () => undefined, decorateMessages: (value: unknown) => value,
    ...(withProofs ? { request } : {}) };
  const selectedRef = { current: KEY };
  const scene = new HistoryPublicationAuthority();
  const latestTail = new SessionHistoryCache();
  const context: LatestHistoryActionsContext = {
    client: client as unknown as OpenClawClient, historyFreshness: new CanonicalHistoryFreshness(), selectedRef,
    publicationAuthority: { current: scene }, latestRequestRevision: { current: 0 }, historySelectionRevision: { current: 0 },
    windowMode: { current: 'latest' }, reviewEntryIntent: { current: null }, historyFailure: { current: null }, cursor: { current: null },
    archive: { current: null }, workspacePath: { current: '' }, olderRequest: { current: new OlderHistoryRequestAuthority() },
    deferredLatestRefresh: { current: new HistoryRefreshDeferral() }, archiveRecovery: { current: new HistoryArchiveRecovery() },
    latestTailCache: { current: latestTail }, historyCache: { current: new SessionHistoryCache() }, hydrateSharedNarration: async () => [],
    setHistoryMessages: (key, action) => latestTail.store(key, typeof action === 'function' ? action(latestTail.restore(key) ?? []) : action),
    setHistoryProblem: () => undefined, setCanLoadOlder: () => undefined, setLoadingOlder: () => undefined, onDetail: () => undefined,
    persistLater: () => undefined, persistHistoryReview: () => undefined, clearPersistedHistoryReview: () => undefined,
  };
  const { loadHistory } = createLatestHistoryActions(context);
  const pending = new PendingFinalAnswerRegistry();
  pending.restore(JSON.stringify([{ sessionKey: KEY, runId: 'old', registeredAtMs: 1, exhausted: true }]));
  // Four steady probes so far: the next one is owed at 15 minutes.
  for (let probe = 0; probe < 4; probe++) pending.noteSteadyProbe(KEY);
  const recovery = useGatewayFinalAnswerRecovery({
    client: client as unknown as OpenClawClient, selectedRef, runRegistry: { current: new SessionRunRegistry() },
    pendingFinalAnswers: { current: pending }, recoveryTasks: { current: new SessionRunMonitorOwners() }, scenePublicationAuthority: { current: scene },
    hasPublishedFinalForRun: () => false, loadHistory, updateSessionMessages: vi.fn(),
    persistPendingFinalAnswers: vi.fn(), persistRuns: vi.fn(), publishSelectedRun: vi.fn(), setDetail: vi.fn(),
    ...(withProofs ? { projectsRef: { current: [{ id: KEY, sessionKey: KEY, sessionId: 'id-notes', name: KEY, path: '', branch: '', starred: false, threadCount: 0, state: 'idle' as const }] } } : {}),
  });
  rows.push(row('user', 'go', 'new'), row('assistant', 'answer new', 'new'));
  pending.register(KEY, 'new');
  recovery.startFinalAnswerRecovery(KEY, 'new');
  let recoveredAtMs: number | undefined;
  for (let ms = 250; ms <= 32 * MINUTE; ms += 250) {
    await vi.advanceTimersByTimeAsync(250);
    if (ms === landsAtS * 1_000) rows.push(row('assistant', 'answer old', 'old'));
    if (burst && ms === burstAtS * 1_000) for (let i = 0; i < 80; i++) rows.push(row('toolResult', `tool ${i}`));
    if (recoveredAtMs === undefined && !pending.owns(KEY, 'old')) recoveredAtMs = ms;
  }
  scene.suspend();
  await Promise.all(background.tasks);
  return { recoveredAtMs, reads: history.mock.calls.length };
}

beforeEach(() => {
  vi.stubGlobal('AbortController', NativeAbortController);
  vi.useFakeTimers();
  background.tasks = [];
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('recovers an older final that lands silently during a newer run\'s ladder before a tool burst pushes it out (fails on round 3: still pending at 32 min)', async () => {
  expect((await replay({ landsAtS: 10, burstAtS: 30 })).recoveredAtMs).toBe(11_500);
}, 20_000);

it('recovers it at the first steady probe when it lands just after the ladder (fails with per-obligation decay: 15 min cadence, missed)', async () => {
  expect((await replay({ landsAtS: 50, burstAtS: 120 })).recoveredAtMs).toBe(107_500);
}, 20_000);

it('control without a burst: the late final stays in the newest 80 rows and is found at the same reads', async () => {
  expect((await replay({ landsAtS: 10, burstAtS: 30, burst: false })).recoveredAtMs).toBe(11_500);
}, 20_000);

for (const [label, options, at] of [
  ['lands during the ladder before a burst', { landsAtS: 10, burstAtS: 30 }, 11_500],
  ['lands just after the ladder', { landsAtS: 50, burstAtS: 120 }, 107_500],
  ['lands during the ladder without a burst', { landsAtS: 10, burstAtS: 30, burst: false }, 11_500],
] as const) {
  it(`with proofs, an older final that ${label} is found when main finds it, with fewer reads (BUG-337)`, async () => {
    const main = await replay(options);
    const proven = await replay({ ...options, withProofs: true });
    expect(proven.recoveredAtMs).toBe(at);
    expect(main.recoveredAtMs).toBe(at);
    expect(proven.reads).toBeLessThan(main.reads);
  }, 20_000);
}

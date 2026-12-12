import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { SessionRunRegistry } from './sessionRunRegistry';
import type { LatestHistoryVouch } from './latestHistoryProof';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nativeRequire = createRequire(require.resolve('react-native/package.json'));
const NativeAbortController = nativeRequire('abort-controller').AbortController as typeof AbortController;
const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[] }));
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
vi.mock('../async/guardedBackgroundTask', async (original) => ({
  ...await original<object>(),
  launchGuardedBackgroundTask: (run: () => unknown) => { background.tasks.push(Promise.resolve(run()).catch(() => undefined)); },
}));
import { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';

// BUG-337 r2: guards in the final-recovery proof gate that r1 left untested (Fable S5 A25, A27, and M3 at the hook).
// Each check below takes an equal proof, so a check is skipped only if the previous one was recorded as complete.
const KEY = 'agent:main:notes';
type Load = (sessionKey: string, presentation?: unknown, requireFreshSnapshot?: boolean, reuseUnchanged?: boolean, origin?: unknown, vouch?: LatestHistoryVouch) => Promise<WorkspaceMessage[] | undefined>;

function harness(load: Load) {
  const pending = new PendingFinalAnswerRegistry();
  const scene = new HistoryPublicationAuthority();
  const request = vi.fn(async () => ({ schemaVersion: 1, sessions: [{ sessionKey: KEY, sessionId: 'id-notes', proof: '1'.padStart(64, '0') }] }));
  const loadHistory = vi.fn(load);
  const recovery = useGatewayFinalAnswerRecovery({
    client: { status: 'connected', connectionRevision: 1, request } as unknown as OpenClawClient, selectedRef: { current: KEY },
    runRegistry: { current: new SessionRunRegistry() }, pendingFinalAnswers: { current: pending }, recoveryTasks: { current: new SessionRunMonitorOwners() },
    scenePublicationAuthority: { current: scene }, hasPublishedFinalForRun: () => false, loadHistory, updateSessionMessages: vi.fn(),
    persistPendingFinalAnswers: vi.fn(), persistRuns: vi.fn(), publishSelectedRun: vi.fn(), setDetail: vi.fn(),
    projectsRef: { current: [{ id: KEY, sessionKey: KEY, sessionId: 'id-notes', name: KEY, path: '', branch: '', starred: false, threadCount: 0, state: 'idle' }] },
  });
  /** Starts recovery for one run and lets its first two fast checks (250 ms, then 750 ms) run. */
  const twoChecks = async () => {
    pending.register(KEY, 'run');
    recovery.startFinalAnswerRecovery(KEY, 'run');
    await vi.advanceTimersByTimeAsync(1_000);
    scene.suspend();
    await Promise.all(background.tasks);
    return loadHistory.mock.calls.length;
  };
  return { loadHistory, twoChecks };
}

beforeEach(() => { vi.stubGlobal('AbortController', NativeAbortController); vi.useFakeTimers(); background.tasks = []; });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const fresh: Load = async (_key, _p, _f, _r, _o, vouch) => { if (vouch) vouch.read = true; return []; };

it('control: a complete check with an equal proof lets the next one skip its read', async () => {
  expect(await harness(fresh).twoChecks()).toBe(1);
});

it('asks for a page of its own after the proof, never one joined from an older request (Fable S5 A25)', async () => {
  const h = harness(fresh);
  await h.twoChecks();
  const [, presentation, requireFreshSnapshot, , origin, vouch] = h.loadHistory.mock.calls[0]!;
  expect([presentation, requireFreshSnapshot, origin, vouch?.proof?.proof]).toEqual(['keep-review', true, 'finalRecovery', '1'.padStart(64, '0')]);
});

it('records nothing after a check whose newest page failed, so the next check reads (Fable S5 A27)', async () => {
  let calls = 0;
  expect(await harness(async (...args) => (++calls === 1 ? undefined : fresh(...args))).twoChecks()).toBe(2);
});

it('records nothing after a check whose page did not start after its proof, so the next check reads (Fable M3)', async () => {
  let calls = 0;
  // The first page is an older joined request's (or had a lookback problem): the latest owner does not report it as read.
  expect(await harness(async (...args) => (++calls === 1 ? [] : fresh(...args))).twoChecks()).toBe(2);
});

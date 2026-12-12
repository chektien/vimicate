import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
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

// Deterministic replay of delayed-final recovery in the selected thread over
// 28 minutes (reads2). The thread carries one older obligation whose final
// never matches (exhausted, as restored after a relaunch). A run ends every
// 3 minutes and its own final reaches canonical history 1 s later. The user is in
// another thread from 30 s before each odd-numbered run end until 20 s after
// it, and thread entry recovers the pending finals. The scene suspends and
// resumes once at 14 minutes (the second Gateway connection).
const MINUTE = 60_000;
const KEY = 'agent:main:notes';
/** The plugin's proof: a digest of the canonical rows, which every landed final moves. */
const proofClient = (landed: readonly unknown[], calls: { proofs: number }) => ({ status: 'connected', connectionRevision: 1,
  request: async (_method: string, params: Record<string, unknown>) => {
    calls.proofs += 1;
    return { schemaVersion: 1, sessions: (params.routes as string[]).map(sessionKey => ({ sessionKey, sessionId: 'id-notes', proof: landed.length.toString(16).padStart(64, '0') })) };
  } });
const final = (runId: string): WorkspaceMessage => ({ id: `final-${runId}`, role: 'assistant', text: `answer ${runId}`, runId, source: 'history', sessionKey: KEY });

async function replay(withProofs = false) {
  const pending = new PendingFinalAnswerRegistry();
  const owners = new SessionRunMonitorOwners();
  const scene = new HistoryPublicationAuthority();
  const landed: WorkspaceMessage[] = [];
  pending.restore(JSON.stringify([{ sessionKey: KEY, runId: 'stuck', registeredAtMs: 1, exhausted: true }]));
  // A fresh page read after the check's proof, which the latest owner reports through the vouch it is given.
  const loadHistory = vi.fn(async (...args: unknown[]) => { const vouch = args[5] as { read?: boolean } | undefined; if (vouch) vouch.read = true; return [...landed]; });
  const selectedRef = { current: KEY };
  const calls = { proofs: 0 };
  const proofs = withProofs ? { client: proofClient(landed, calls), projectsRef: { current: [{ id: KEY, sessionKey: KEY, sessionId: 'id-notes', name: KEY, path: '', branch: '', starred: false, threadCount: 0, state: 'idle' as const }] } } : {};
  const controller = useGatewayFinalAnswerRecovery({
    client: (withProofs ? proofs.client : { status: 'connected' }) as unknown as OpenClawClient, selectedRef, ...(withProofs ? { projectsRef: proofs.projectsRef } : {}), runRegistry: { current: new SessionRunRegistry() },
    pendingFinalAnswers: { current: pending }, recoveryTasks: { current: owners }, scenePublicationAuthority: { current: scene },
    hasPublishedFinalForRun: () => false, loadHistory, updateSessionMessages: vi.fn(),
    persistPendingFinalAnswers: vi.fn(), persistRuns: vi.fn(), publishSelectedRun: vi.fn(), setDetail: vi.fn(),
  });
  controller.recoverPendingFinalAnswers();
  const runEnds = new Set(Array.from({ length: 9 }, (_, run) => 90 + run * 180));
  for (let second = 1; second <= 28 * 60; second++) {
    await vi.advanceTimersByTimeAsync(1_000);
    if (runEnds.has(second)) {
      pending.register(KEY, `run-${second}`);
      controller.startFinalAnswerRecovery(KEY, `run-${second}`);
    }
    if (runEnds.has(second - 1)) landed.push(final(`run-${second - 1}`));
    const away = [...runEnds].findIndex(end => second === end - 30);
    if (away >= 0 && away % 2 === 0) selectedRef.current = 'other';
    if (selectedRef.current === 'other' && runEnds.has(second - 20)) {
      selectedRef.current = KEY;
      controller.recoverPendingFinalAnswers();
    }
    if (second === 14 * 60) {
      scene.suspend();
      await Promise.resolve();
      scene.resume();
      controller.recoverPendingFinalAnswers();
    }
  }
  scene.suspend();
  await Promise.all(background.tasks);
  return { reads: loadHistory.mock.calls.length, pending: pending.entries().map(entry => entry.runId), ...(withProofs ? { proofCalls: calls.proofs } : {}) };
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

it('replays 28 minutes of run ends beside one stuck obligation and pins main\'s read count', async () => {
  const result = await replay();
  // Main: 46 reads, against the device's 47. Each return to the thread runs the whole 7-step ladder and each new
  // run restarts the stuck obligation's decay. Rounds 1 to 3 cut this to 12 by ending the ladder once only the
  // stuck obligation remained (19 alone) and keeping each obligation's own decay (39 alone). Both were removed in
  // round 4 because each misses a late final that main recovers (finalRecoveryLateFinalReplay.test.ts). This pins
  // the accounting so a later change in either direction is reviewed.
  expect(result).toEqual({ reads: 46, pending: ['stuck'] });
}, 20_000);

it('replays the same 28 minutes with Gateway completeness proofs: a check whose proof is unchanged since a complete check skips its reads (BUG-337)', async () => {
  // Each ladder still reads at its first check and whenever a final lands, the stuck obligation stays pending, and
  // checks after an unchanged proof skip their reads: 46 to 24, with one proof call per check (46).
  expect(await replay(true)).toEqual({ reads: 24, pending: ['stuck'], proofCalls: 46 });
}, 20_000);

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { FINAL_ANSWER_RECOVERY_DELAYS_MS, PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { SessionRunRegistry } from './sessionRunRegistry';
import { applySessionRegistryLifecycleSignal, sessionRegistryLifecycleSignals } from './sessionRegistryLifecycle';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { createRequire } from 'node:module';

// Exercise the same AbortController implementation installed by RN setUpXHR.
const require = createRequire(import.meta.url);
const nativeRequire = createRequire(require.resolve('react-native/package.json'));
const NativeAbortController = nativeRequire('abort-controller').AbortController as typeof AbortController;

const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[], dependencyLists: [] as unknown[][] }));
vi.mock('react', () => ({ useCallback: (callback: unknown, list: unknown[]) => { background.dependencyLists.push(list); return callback; } }));
vi.mock('../async/guardedBackgroundTask', async (original) => ({
  ...await original<object>(),
  launchGuardedBackgroundTask: (run: () => unknown, onFailure?: (error: unknown) => void) => {
    background.tasks.push(Promise.resolve(run()).catch(error => onFailure?.(error)));
  },
}));
import { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const final = (runId: string): WorkspaceMessage => ({ id: `final-${runId}`, role: 'assistant', text: `answer ${runId}`, runId, source: 'history', sessionKey: 'one' });
function setup(runIds = ['r1']) {
  const history = deferred<WorkspaceMessage[]>();
  const pending = new PendingFinalAnswerRegistry(); const owners = new SessionRunMonitorOwners();
  const scene = new HistoryPublicationAuthority(); const registry = new SessionRunRegistry();
  for (const id of runIds) pending.register('one', id);
  const dependencies: Parameters<typeof useGatewayFinalAnswerRecovery>[0] = {
    client: { status: 'connected' } as OpenClawClient,
    selectedRef: { current: 'one' }, runRegistry: { current: registry },
    pendingFinalAnswers: { current: pending }, recoveryTasks: { current: owners },
    scenePublicationAuthority: { current: scene },
    hasPublishedFinalForRun: vi.fn(() => false),
    loadHistory: vi.fn(() => history.promise), updateSessionMessages: vi.fn(),
    persistPendingFinalAnswers: vi.fn(), persistRuns: vi.fn(), publishSelectedRun: vi.fn(), setDetail: vi.fn(),
  };
  const controller = useGatewayFinalAnswerRecovery(dependencies);
  return { history, pending, owners, scene, registry, dependencies, controller };
}

describe('pending-final recovery task authority', () => {
  beforeEach(() => { vi.stubGlobal('AbortController', NativeAbortController); vi.useFakeTimers(); background.tasks = []; });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('recovers an answer after an overnight absence instead of expiring the durable obligation', async () => {
    const context = setup([]);
    context.pending.register('one', 'overnight', Date.now() - 24 * 60 * 60_000);
    context.controller.recoverPendingFinalAnswers();
    context.history.resolve([final('overnight')]);
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    expect(context.pending.entries()).toEqual([]);
  });

  const ladder = FINAL_ANSWER_RECOVERY_DELAYS_MS.reduce((total, delay) => total + delay, 0);

  it('looks briefly for a silent run\'s attachment, then ends its wait without a steady poll', async () => {
    const context = setup([]); context.pending.register('one', 'quiet', undefined, true); vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(6_000); await Promise.all(background.tasks);
    expect(context.dependencies.loadHistory).toHaveBeenCalledTimes(4); expect(context.pending.entries()).toEqual([]); expect(vi.getTimerCount()).toBe(0);
    const found = setup([]); found.pending.register('one', 'quiet', undefined, true);
    vi.mocked(found.dependencies.loadHistory).mockResolvedValueOnce([]).mockResolvedValue([{ ...final('quiet'), text: '', attachments: [{ id: 'x', name: 'x.png' } as never] }]);
    found.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(1_100); await Promise.all(background.tasks);
    expect(found.pending.entries()).toEqual([]); expect(vi.mocked(found.dependencies.setDetail).mock.calls.at(-1)).toEqual(['delayed final answer recovered']);
  });

  it('gives a run that joins a silent look its own full ladder, and a silent run that joins a steady wait one look', async () => {
    const context = setup([]); context.pending.register('one', 'quiet', undefined, true); vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(3_000); context.pending.register('one', 'normal'); context.controller.startFinalAnswerRecovery('one', 'normal');
    await vi.advanceTimersByTimeAsync(2_600); expect(context.pending.entries().map(entry => [entry.runId, entry.exhausted])).toEqual([['normal', undefined]]);
    const before = vi.mocked(context.dependencies.loadHistory).mock.calls.length; await vi.advanceTimersByTimeAsync(5_600); expect(vi.mocked(context.dependencies.loadHistory).mock.calls.length - before).toBe(4);
    await vi.advanceTimersByTimeAsync(ladder); expect(context.pending.entries()).toEqual([expect.objectContaining({ runId: 'normal', exhausted: true })]);
    context.pending.register('one', 'quiet-2', undefined, true); await vi.advanceTimersByTimeAsync(61_000); expect(context.pending.entries().map(entry => entry.runId)).toEqual(['normal']);
    context.scene.suspend(); await Promise.all(background.tasks);
  });

  it('counts only a page that came back, read after the silent run joined', async () => {
    const context = setup([]); context.pending.register('one', 'quiet', undefined, true); vi.mocked(context.dependencies.loadHistory).mockResolvedValue(undefined);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(6_000); expect(context.pending.owns('one', 'quiet')).toBe(true);
    // No page came back, so the ordinary ladder follows, and every request is fresh.
    const calls = vi.mocked(context.dependencies.loadHistory).mock.calls; const before = calls.length; await vi.advanceTimersByTimeAsync(6_000); expect(calls.length - before).toBeGreaterThanOrEqual(3);
    expect(calls.every(call => call[2] === true)).toBe(true);
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([{ ...final('quiet'), text: '', attachments: [{ id: 'x', name: 'x.png' } as never] }]);
    await vi.advanceTimersByTimeAsync(60_000); await Promise.all(background.tasks); expect(context.pending.entries()).toEqual([]);
    expect(vi.mocked(context.dependencies.setDetail).mock.calls.at(-1)).toEqual(['delayed final answer recovered']);
    const late = setup(['r1']); late.pending.markExhausted('one', 'r1'); const page = deferred<WorkspaceMessage[]>();
    vi.mocked(late.dependencies.loadHistory).mockResolvedValueOnce([]).mockImplementationOnce(() => page.promise).mockResolvedValue([]);
    late.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(60_500); late.pending.register('one', 'quiet', undefined, true); page.resolve([]); await vi.advanceTimersByTimeAsync(1_000);
    expect(late.pending.owns('one', 'quiet')).toBe(true); await vi.advanceTimersByTimeAsync(60_000); expect(late.pending.entries().map(entry => entry.runId)).toEqual(['r1']);
    late.scene.suspend(); await Promise.all(background.tasks);
  });

  it('takes a pending notice away with the silent run it named', async () => {
    const context = setup([]); context.pending.register('one', 'quiet', undefined, true); vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(6_000); await Promise.all(background.tasks);
    const notice: WorkspaceMessage = { id: 'live-run-quiet', role: 'run', text: '… run completed · final answer pending', state: 'streaming', runId: 'quiet', sessionKey: 'one', source: 'live' };
    const rows = vi.mocked(context.dependencies.updateSessionMessages).mock.calls.reduce<WorkspaceMessage[]>((current, [, update]) => typeof update === 'function' ? update(current) : update, [notice]);
    expect(rows).toEqual([]);
  });

  it('keeps the full ladder for an ordinary run that shares a thread with a silent one', async () => {
    const context = setup(['r1']); context.pending.register('one', 'quiet', undefined, true); vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(ladder + 1_000);
    expect(context.pending.entries().map(entry => [entry.runId, entry.exhausted])).toEqual([['r1', true]]); context.scene.suspend(); await Promise.all(background.tasks);
  });

  it('uses one session poll and timer for a backlog without discarding any run', async () => {
    const runs = Array.from({ length: 40 }, (_, index) => `run-${index}`);
    const context = setup(runs);
    context.controller.recoverPendingFinalAnswers();
    const timers = vi.getTimerCount();
    await vi.advanceTimersByTimeAsync(250);
    context.history.resolve(runs.map(final)); await Promise.all(background.tasks);
    expect(timers).toBe(1);
    expect(context.dependencies.loadHistory).toHaveBeenCalledOnce();
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledTimes(runs.length);
    expect(context.pending.entries()).toEqual([]);
  });

  it('checks a run added during an existing poll without starting a second timer', async () => {
    const context = setup(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    context.pending.register('one', 'new'); context.controller.startFinalAnswerRecovery('one', 'new');
    context.history.resolve([final('r1'), final('new')]); await Promise.all(background.tasks);
    expect(context.dependencies.loadHistory).toHaveBeenCalledOnce();
    expect(context.pending.entries()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('admits one recovery per selected session across repeated recovery sweeps', async () => {
    const context = setup(['r1', 'r2']);
    context.controller.recoverPendingFinalAnswers(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    const requests = vi.mocked(context.dependencies.loadHistory).mock.calls.length;
    context.history.resolve([final('r1'), final('r2')]); await Promise.all(background.tasks);
    expect(requests).toBe(1);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledTimes(2);
    expect(context.pending.entries()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps independent pending runs recoverable instead of retiring the older run', async () => {
    const context = setup(['r1', 'r2']); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    context.history.resolve([final('r1'), final('r2')]); await Promise.all(background.tasks);
    expect(context.dependencies.loadHistory).toHaveBeenCalledOnce();
    const settled = vi.mocked(context.dependencies.updateSessionMessages).mock.calls.flatMap(([, update]) => typeof update === 'function' ? update([]) : update);
    expect(settled.map(row => row.runId).sort()).toEqual(['r1', 'r2']);
    expect(context.pending.entries()).toEqual([]);
    expect(context.registry.phaseFor('one')).toBeUndefined();
  });

  it.each(['fast', 'steady'] as const)('readmits pending recovery immediately after resuming during its %s wait', async (cadence) => {
    const context = setup();
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers();
    if (cadence === 'steady') await vi.advanceTimersByTimeAsync(FINAL_ANSWER_RECOVERY_DELAYS_MS.reduce((total, delay) => total + delay, 0));
    const beforeResume = vi.mocked(context.dependencies.loadHistory).mock.calls.length;
    context.scene.suspend(); const suspendedTimers = vi.getTimerCount(); context.scene.resume();
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([final('r1')]);
    context.controller.recoverPendingFinalAnswers(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    const afterResume = vi.mocked(context.dependencies.loadHistory).mock.calls.length;
    const recovered = !context.pending.owns('one', 'r1');
    context.scene.suspend(); await vi.advanceTimersByTimeAsync(60_000); await Promise.all(background.tasks);
    expect(suspendedTimers).toBe(0);
    expect(afterResume - beforeResume).toBe(1);
    expect(recovered).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('readmits before a retired history request returns and keeps its late final inert', async () => {
    const context = setup(); const resumed = deferred<WorkspaceMessage[]>();
    vi.mocked(context.dependencies.loadHistory).mockReturnValueOnce(context.history.promise).mockReturnValue(resumed.promise);
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(250);
    context.scene.suspend(); context.scene.resume(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    const requests = vi.mocked(context.dependencies.loadHistory).mock.calls.length;
    context.history.resolve([final('r1')]); await background.tasks[0];
    expect(context.pending.owns('one', 'r1')).toBe(true);
    resumed.resolve([final('r1')]); await Promise.all(background.tasks);
    expect(requests).toBe(2);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    expect(context.pending.entries()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects an old history result after its exact recovery ticket was replaced', async () => {
    const context = setup(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    context.owners.clear(); context.controller.recoverPendingFinalAnswers();
    context.history.resolve([final('r1')]); await background.tasks[0];
    const pendingBeforeSuccessor = context.pending.owns('one', 'r1');
    const stalePublications = vi.mocked(context.dependencies.updateSessionMessages).mock.calls.length;
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(pendingBeforeSuccessor).toBe(true);
    expect(stalePublications).toBe(0);
    expect(context.dependencies.loadHistory).toHaveBeenCalledTimes(2);
    expect(context.pending.entries()).toEqual([]);
  });

  it('ignores an old rejected history request after its ticket was replaced', async () => {
    const context = setup(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    context.owners.clear(); context.controller.recoverPendingFinalAnswers();
    context.history.reject(new Error('retired history failed'));
    await vi.advanceTimersByTimeAsync(0);
    const staleDetails = vi.mocked(context.dependencies.setDetail).mock.calls.slice();
    context.scene.suspend(); await vi.advanceTimersByTimeAsync(1_000); await Promise.all(background.tasks);
    expect(staleDetails).toEqual([]);
    expect(context.pending.owns('one', 'r1')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['scene', 'selection', 'pending'] as const)('retires a history continuation when %s authority changes', async (authority) => {
    const context = setup(); context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    if (authority === 'scene') { context.scene.suspend(); context.scene.resume(); }
    if (authority === 'selection') context.dependencies.selectedRef.current = 'two';
    if (authority === 'pending') context.pending.settle('one', 'r1');
    context.history.resolve([final('r1')]); await Promise.all(background.tasks);
    expect(context.dependencies.updateSessionMessages).not.toHaveBeenCalled();
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.registry.phaseFor('one')).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues after one transient history failure and recovers the current final', async () => {
    const context = setup();
    vi.mocked(context.dependencies.loadHistory).mockRejectedValueOnce(new Error('temporary history failure'));
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(250);
    expect(context.pending.owns('one', 'r1')).toBe(true);
    context.history.resolve([final('r1')]); await vi.advanceTimersByTimeAsync(750); await Promise.all(background.tasks);
    expect(context.dependencies.loadHistory).toHaveBeenCalledTimes(2);
    expect(context.dependencies.setDetail).toHaveBeenLastCalledWith('delayed final answer recovered');
    expect(context.pending.entries()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settles from the published transcript without injecting a stale pending row', async () => {
    const context = setup();
    vi.mocked(context.dependencies.hasPublishedFinalForRun).mockReturnValue(true);
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    const recoveredAfterFirstPoll = !context.pending.owns('one', 'r1');
    context.scene.suspend(); await vi.runOnlyPendingTimersAsync(); await Promise.all(background.tasks);
    expect(recoveredAfterFirstPoll).toBe(true);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    const [, update] = vi.mocked(context.dependencies.updateSessionMessages).mock.calls[0]!;
    const rows = typeof update === 'function' ? update([final('r1')]) : update;
    expect(rows).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ text: '… run completed · final answer pending' }),
    ]));
  });

  it('publishes one pending row for the tracked run rather than one per backlog entry', async () => {
    const context = setup(['r1', 'r2', 'r3']);
    context.registry.registerRun('one', 'r2');
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers();
    // Every poller shares one ladder, so they exhaust together and each used to
    // append its own identical row at the transcript tail.
    await vi.advanceTimersByTimeAsync(FINAL_ANSWER_RECOVERY_DELAYS_MS.reduce((total, delay) => total + delay, 0));

    const pendingRows = vi.mocked(context.dependencies.updateSessionMessages).mock.calls
      .flatMap(([, update]) => typeof update === 'function' ? update([]) : update)
      .filter(row => row.text === '… run completed · final answer pending');
    expect(pendingRows.map(row => row.runId)).toEqual(['r2']);

    context.scene.suspend(); await vi.advanceTimersByTimeAsync(60_000); await Promise.all(background.tasks);
  });

  it('rechecks the tracked run when an exhausted pending notice commits after a handoff', async () => {
    const context = setup(); context.registry.registerRun('one', 'r1');
    vi.mocked(context.dependencies.loadHistory).mockResolvedValue([]);
    context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(FINAL_ANSWER_RECOVERY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    const [, update] = vi.mocked(context.dependencies.updateSessionMessages).mock.calls[0]!;
    context.registry.registerRun('one', 'newer');
    expect(typeof update === 'function' ? update([]) : update).toEqual([]);
    context.scene.suspend(); await vi.advanceTimersByTimeAsync(60_000); await Promise.all(background.tasks);
  });

  it('reports a current settlement callback failure before releasing task authority', async () => {
    const context = setup();
    vi.mocked(context.dependencies.persistPendingFinalAnswers).mockImplementation(() => { throw new Error('pending persistence failed'); });
    context.controller.recoverPendingFinalAnswers(); context.history.resolve([final('r1')]);
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(context.dependencies.setDetail).toHaveBeenLastCalledWith('pending persistence failed');
    context.pending.register('one', 'r1'); context.controller.recoverPendingFinalAnswers();
    expect(background.tasks).toHaveLength(2);
    context.scene.suspend(); await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
  });

  it('settles an older pending final without replacing a newer terminal lifecycle identity', async () => {
    const context = setup(); context.registry.registerRun('one', 'newer'); context.registry.finishRun('one', 'newer');
    context.controller.recoverPendingFinalAnswers(); context.history.resolve([final('r1')]);
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(context.pending.entries()).toEqual([]);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    expect(context.registry.ownsRun('one', 'newer')).toBe(true);
    expect(context.registry.ownsRun('one', 'r1')).toBe(false);
  });

  it('still completes a matching tracked run when its delayed final arrives', async () => {
    const context = setup(); context.registry.registerRun('one', 'r1');
    context.controller.recoverPendingFinalAnswers(); context.history.resolve([final('r1')]);
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(context.registry.phaseFor('one')).toBe('completed');
    expect(context.registry.runFor('one')).toBe('');
    expect(context.pending.entries()).toEqual([]);
  });

  it('recovers a prior answer while a census confirms a newer run is active', async () => {
    const context = setup(['older']);
    const [signal] = sessionRegistryLifecycleSignals({ sessions: [{ key: 'one', hasActiveRun: true, activeRunIds: ['newer'] }] });
    applySessionRegistryLifecycleSignal(context.registry, signal!);
    context.controller.recoverPendingFinalAnswers();
    context.history.resolve(messagesFromPayload({ sessionKey: 'one', messages: [
      { id: 'older-final', role: 'assistant', content: 'Recovered older answer', __openclaw: { runId: 'older' } },
    ] }));
    await vi.advanceTimersByTimeAsync(250); await Promise.all(background.tasks);
    expect(context.pending.entries()).toEqual([]);
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    expect(context.registry.runFor('one')).toBe('newer');
    expect(context.registry.phaseFor('one')).toBe('running');
  });
});

describe('repeat-launch recovery cost', () => {
  beforeEach(() => { vi.useFakeTimers(); background.tasks = []; });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
  it('checks an already exhausted obligation once, then reads the source at the steady cadence', async () => {
    const context = setup([]);
    context.pending.register('one', 'stale', Date.now() - 60_000); context.pending.markExhausted('one', 'stale');
    context.history.resolve([]);
    context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250);
    expect(context.dependencies.loadHistory).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(context.dependencies.loadHistory).toHaveBeenCalledTimes(2);
    expect(context.dependencies.loadHistory).toHaveBeenLastCalledWith('one', 'keep-review', false, false, 'finalRecovery');
    expect(context.pending.owns('one', 'stale')).toBe(true);
  });

  function unanswered() {
    const context = setup([]);
    context.pending.register('one', 'stale', Date.now() - 60_000); context.pending.markExhausted('one', 'stale');
    const start = Date.now(); const reads: number[] = [];
    vi.mocked(context.dependencies.loadHistory).mockImplementation(async () => { reads.push(Date.now() - start); return []; });
    return { ...context, reads };
  }

  it('decays an unanswered obligation from a reread every minute to one every 15 minutes, with no write per probe', async () => {
    const context = unanswered();
    context.controller.recoverPendingFinalAnswers();
    await vi.advanceTimersByTimeAsync(250); vi.mocked(context.dependencies.persistPendingFinalAnswers).mockClear();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    // 60 s, 2 m, 4 m, 8 m, then capped at 15 m. A fixed 60 s steady delay made this 61 reads.
    expect(context.reads).toEqual([250, 60_250, 180_250, 420_250, 900_250, 1_800_250, 2_700_250, 3_600_250]);
    expect(context.dependencies.persistPendingFinalAnswers).not.toHaveBeenCalled();
    expect(context.pending.owns('one', 'stale')).toBe(true);
    expect(context.dependencies.updateSessionMessages).not.toHaveBeenCalled();
    context.scene.suspend(); await Promise.all(background.tasks);
  });

  it('checks a run that joins a decayed wait within one minute and restarts the decay for it', async () => {
    const context = unanswered();
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(1_800_250 + 5 * 60_000);
    expect(context.reads.at(-1)).toBe(1_800_250);
    context.pending.register('one', 'fresh'); context.controller.startFinalAnswerRecovery('one', 'fresh');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(context.reads.slice(-2)).toEqual([1_800_250, 2_160_250]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(context.reads.slice(-2)).toEqual([2_160_250, 2_280_250]);
    expect(context.pending.entries().map(entry => entry.runId)).toEqual(['stale', 'fresh']);
    context.scene.suspend(); await Promise.all(background.tasks);
  });

  it.each(['active', 'run truth unavailable', 'offline'] as const)('never ends an obligation on its own while %s', async (variant) => {
    const context = unanswered(); const client = context.dependencies.client as { status: string; readSessionRunTruth?: unknown };
    if (variant === 'active') client.readSessionRunTruth = vi.fn(async () => ({ session: { key: 'one', hasActiveRun: true, activeRunIds: ['stale'] } }));
    context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(10 * 60_000);
    if (variant === 'offline') client.status = 'idle';
    const reads = context.reads.length;
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    if (variant === 'offline') {
      expect(context.reads).toHaveLength(reads);
      client.status = 'connected'; context.controller.recoverPendingFinalAnswers(); await vi.advanceTimersByTimeAsync(250);
      expect(context.reads).toHaveLength(reads + 1);
    } else expect(context.reads.length).toBeGreaterThan(reads);
    expect(context.pending.owns('one', 'stale')).toBe(true);
    expect(context.dependencies.updateSessionMessages).not.toHaveBeenCalled();
    expect(context.dependencies.setDetail).not.toHaveBeenCalledWith('delayed final answer recovered');
    context.scene.suspend(); await Promise.all(background.tasks);
  });

  it('lists the project reference among the recovery callback\'s dependencies, as it lists the other references (fails on round 3)', () => {
    background.dependencyLists = [];
    const projectsRef = { current: [] };
    useGatewayFinalAnswerRecovery({ ...setup([]).dependencies, projectsRef });
    // The first of the hook's two callbacks starts recovery and reads the reference.
    expect(background.dependencyLists.at(-2)).toContain(projectsRef);
  });
});

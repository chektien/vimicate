import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentWaitResult } from './agentWaitResult';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { SessionRunRegistry } from './sessionRunRegistry';

const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[] }));
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
vi.mock('../async/guardedBackgroundTask', async (original) => ({
  ...await original<object>(),
  launchGuardedBackgroundTask: (run: () => unknown, onFailure: (error: unknown) => void) => {
    background.tasks.push(Promise.resolve(run()).catch(onFailure));
  },
}));
import { retainSilentTerminalRun, sessionRunIdentity, useGatewayRunMonitor } from './useGatewayRunMonitor';

function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function setup() {
  const wait = deferred<AgentWaitResult>();
  const history = deferred<WorkspaceMessage[] | undefined>();
  const registry = new SessionRunRegistry(); const owners = new SessionRunMonitorOwners();
  const pending = new PendingFinalAnswerRegistry(); const scene = new HistoryPublicationAuthority();
  registry.registerRun('one', 'old-run');
  const dependencies: Parameters<typeof useGatewayRunMonitor>[0] = {
    client: { status: 'connected', waitForRun: vi.fn(() => wait.promise) } as unknown as OpenClawClient,
    selectedRef: { current: 'one' }, runRegistry: { current: registry },
    recoveryTasks: { current: owners }, pendingFinalAnswers: { current: pending },
    silentTerminalRuns: { current: new Set<string>() },
    hasPublishedFinalForRun: vi.fn(() => false),
    loadHistory: vi.fn(() => history.promise), updateSessionMessages: vi.fn(),
    persistPendingFinalAnswers: vi.fn(), persistRuns: vi.fn(), publishSelectedRun: vi.fn(),
    settleVisibleCompletion: vi.fn(), startFinalAnswerRecovery: vi.fn(), setDetail: vi.fn(),
    scenePublicationAuthority: { current: scene },
  };
  const monitor = useGatewayRunMonitor(dependencies);
  monitor.startRunMonitor('old-run', 'one');
  const replace = () => {
    registry.observePhase('one', 'completed', 'old-run');
    registry.beginSubmission('one'); registry.registerRun('one', 'new-run');
    owners.claim('one', 'new-run');
  };
  return { wait, history, registry, owners, pending, scene, dependencies, monitor, replace };
}

describe('run-monitor continuation authority', () => {
  beforeEach(() => { background.tasks = []; });

  it('does not refresh or recover an old run after its replacement owns the thread', async () => {
    const context = setup(); context.replace(); context.history.resolve([]);
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.loadHistory).not.toHaveBeenCalled();
    expect(context.dependencies.startFinalAnswerRecovery).not.toHaveBeenCalled();
    expect(context.pending.entries()).toEqual([]);
    expect(context.registry.runFor('one')).toBe('new-run');
    expect(context.owners.runFor('one')).toBe('new-run');
  });

  it('does not publish an old wait rejection over the replacement run detail', async () => {
    const context = setup(); context.replace();
    context.wait.reject(new Error('socket closed')); await background.tasks[0];
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.dependencies.publishSelectedRun).not.toHaveBeenCalled();
    expect(context.registry.phaseFor('one')).toBe('accepted');
  });

  it('drops a run whose thread no longer exists instead of asking about it forever', async () => {
    const context = setup();
    const waitForRun = vi.fn(async () => ({ status: 'timeout' }) as AgentWaitResult);
    const readSessionRunTruth = vi.fn(async () => ({ session: null }));
    Object.assign(context.dependencies.client, { waitForRun, readSessionRunTruth });
    context.registry.registerRun('gone', 'archived-run');
    context.monitor.startRunMonitor('archived-run', 'gone');
    await background.tasks[1];
    expect(waitForRun).toHaveBeenCalledOnce();
    expect(readSessionRunTruth).toHaveBeenCalledWith('gone');
    expect(context.registry.entries()).toEqual([['one', 'old-run']]);
    expect(context.registry.phaseFor('gone')).toBeUndefined();
    expect(context.dependencies.persistRuns).toHaveBeenCalled();
    // Nothing is left to read, recover or announce.
    expect(context.dependencies.loadHistory).not.toHaveBeenCalled();
    expect(context.pending.entries()).toEqual([]);
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
  });

  it.each([
    ['is still running', async () => ({ session: { key: 'one', hasActiveRun: true, status: 'running' } })],
    ['cannot be checked', async () => { throw new Error('timeout'); }],
    ['is answered by an older Gateway without the session field', async () => ({})],
  ])('keeps waiting for a run whose thread %s', async (_label, read) => {
    const context = setup(); let waits = 0;
    const last = deferred<AgentWaitResult>();
    Object.assign(context.dependencies.client, { waitForRun: vi.fn(() => ++waits < 3 ? Promise.resolve({ status: 'timeout' }) : last.promise), readSessionRunTruth: vi.fn(read) });
    context.registry.registerRun('two', 'live-run');
    context.monitor.startRunMonitor('live-run', 'two');
    await vi.waitFor(() => expect(waits).toBe(3));
    expect(context.registry.runFor('two')).toBe('live-run');
  });

  it('settles a run of an unlisted thread only when a second check finds it idle too, so a run that just ended is read as usual', async () => {
    const idle = { session: { key: 'two', hasActiveRun: false, status: 'done' } };
    const archived = setup(); const reads = vi.fn(async () => idle);
    Object.assign(archived.dependencies.client, { waitForRun: vi.fn(async () => ({ status: 'timeout' })), readSessionRunTruth: reads });
    archived.registry.registerRun('two', 'stale'); archived.monitor.startRunMonitor('stale', 'two'); await background.tasks[1];
    expect(reads).toHaveBeenCalledTimes(2); expect(archived.registry.runFor('two')).toBe('');
    // The run ended between the expired wait and the check. The next wait reports it, and its answer is read.
    background.tasks = []; const ended = setup(); let waits = 0;
    Object.assign(ended.dependencies.client, { waitForRun: vi.fn(async () => ++waits === 1 ? { status: 'timeout' } : { status: 'completed' }), readSessionRunTruth: vi.fn(async () => idle) });
    ended.registry.registerRun('two', 'done'); ended.monitor.startRunMonitor('done', 'two'); ended.history.resolve([]); await background.tasks[1];
    expect(ended.dependencies.loadHistory).toHaveBeenCalledOnce();
  });

  it('checks a run that keeps going once and then only after every tenth wait', async () => {
    const context = setup(); let waits = 0; const last = deferred<AgentWaitResult>();
    const read = vi.fn(async () => ({ session: { key: 'two', hasActiveRun: true, status: 'running' } }));
    Object.assign(context.dependencies.client, { waitForRun: vi.fn(() => ++waits <= 21 ? Promise.resolve({ status: 'timeout' }) : last.promise), readSessionRunTruth: read });
    context.registry.registerRun('two', 'long'); context.monitor.startRunMonitor('long', 'two');
    await vi.waitFor(() => expect(waits).toBe(22));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('leaves a run that started while the check was in flight alone', async () => {
    const context = setup(); const read = deferred<Record<string, unknown>>();
    Object.assign(context.dependencies.client, { waitForRun: vi.fn(async () => ({ status: 'timeout' })), readSessionRunTruth: vi.fn(() => read.promise) });
    context.registry.registerRun('two', 'first'); context.monitor.startRunMonitor('first', 'two');
    await vi.waitFor(() => expect(context.dependencies.client.readSessionRunTruth).toHaveBeenCalled());
    context.registry.observePhase('two', 'completed', 'first'); context.registry.registerRun('two', 'second');
    read.resolve({ session: null }); await background.tasks[1];
    expect(context.registry.runFor('two')).toBe('second');
  });

  it('releases transient silent-terminal coordination when its monitor exits without history settlement', async () => {
    const context = setup();
    context.dependencies.silentTerminalRuns.current.add(sessionRunIdentity('one', 'old-run'));
    context.wait.reject(new Error('socket closed')); await background.tasks[0];
    expect(context.dependencies.silentTerminalRuns.current).toEqual(new Set());
  });

  it.each(['silent', 'empty', 'visible', undefined] as const)('a wait result whose reply is %s keeps its recovery, and only a silent one shows no pending notice', async disposition => {
    const context = setup(); context.history.resolve([]);
    context.wait.resolve({ status: 'ok', ...(disposition ? { terminalReply: { disposition } } : {}) }); await background.tasks[0];
    expect(context.pending.entries().map(entry => [entry.runId, entry.silent])).toEqual([['old-run', disposition === 'silent' ? true : undefined]]);
    expect(context.dependencies.startFinalAnswerRecovery).toHaveBeenCalledOnce();
    expect(vi.mocked(context.dependencies.settleVisibleCompletion).mock.calls[0]).toEqual(['one', 'old-run', disposition !== 'silent']);
  });

  it('retains silent-terminal coordination only for the exact current monitor', () => {
    const owners = new SessionRunMonitorOwners(); const silent = new Set<string>();
    expect(retainSilentTerminalRun(silent, owners, 'one', 'old-run')).toBe(false);
    owners.claim('one', 'old-run');
    expect(retainSilentTerminalRun(silent, owners, 'one', 'old-run')).toBe(true);
    owners.claim('one', 'new-run');
    expect(retainSilentTerminalRun(silent, owners, 'one', 'new-run')).toBe(true);
    expect(silent).toEqual(new Set([sessionRunIdentity('one', 'new-run')]));
  });

  it('retires old final recovery when a replacement starts during the history await', async () => {
    const context = setup(); context.wait.resolve({ status: 'completed' });
    await vi.waitFor(() => expect(context.dependencies.loadHistory).toHaveBeenCalledOnce());
    context.replace(); context.history.resolve([]); await background.tasks[0];
    expect(context.dependencies.settleVisibleCompletion).not.toHaveBeenCalled();
    expect(context.pending.entries()).toEqual([]);
    expect(context.dependencies.startFinalAnswerRecovery).not.toHaveBeenCalled();
  });

  it('does not publish an old failed wait after its history request loses ownership', async () => {
    const context = setup(); context.wait.resolve({ status: 'failed', error: 'old failure' });
    await vi.waitFor(() => expect(context.dependencies.loadHistory).toHaveBeenCalledOnce());
    context.replace(); vi.mocked(context.dependencies.setDetail).mockClear();
    context.history.reject(new Error('old history unavailable')); await background.tasks[0];
    expect(context.dependencies.updateSessionMessages).not.toHaveBeenCalled();
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.registry.runFor('one')).toBe('new-run');
  });

  it('does not let a retired same-run ticket regain authority after replacement', async () => {
    const context = setup(); context.owners.clear(); context.owners.claim('one', 'old-run');
    context.history.resolve([]); context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.loadHistory).not.toHaveBeenCalled();
    expect(context.registry.phaseFor('one')).toBe('accepted');
    expect(context.owners.runFor('one')).toBe('old-run');
  });

  it('preserves a successor submission before that new run can claim a monitor', async () => {
    const context = setup();
    context.registry.observePhase('one', 'completed', 'old-run');
    context.registry.beginSubmission('one');
    context.history.resolve([]); context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.registry.phaseFor('one')).toBe('submitting');
    expect(context.dependencies.loadHistory).not.toHaveBeenCalled();
    expect(context.pending.entries()).toEqual([]);
  });

  it('does not admit an old monitor over the replacement owner', async () => {
    const context = setup(); context.replace();
    context.monitor.startRunMonitor('old-run', 'one');
    expect(context.owners.runFor('one')).toBe('new-run');
    expect(context.dependencies.client.waitForRun).toHaveBeenCalledOnce();
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
  });

  it('settles the current final exactly once and releases its monitor', async () => {
    const context = setup();
    context.monitor.startRunMonitor('old-run', 'one');
    context.history.resolve([{ id: 'final', role: 'assistant', text: 'answer', runId: 'old-run', sessionKey: 'one', source: 'history' }]);
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.client.waitForRun).toHaveBeenCalledOnce();
    expect(context.dependencies.settleVisibleCompletion).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
    expect(context.dependencies.startFinalAnswerRecovery).not.toHaveBeenCalled();
    expect(context.registry.runFor('one')).toBe('');
    expect(context.registry.phaseFor('one')).toBe('completed');
    expect(context.owners.runFor('one')).toBe('');
    expect(context.pending.entries()).toEqual([]);
  });

  it('does not start stale recovery when the published transcript already has the exact final', async () => {
    const context = setup();
    vi.mocked(context.dependencies.hasPublishedFinalForRun).mockReturnValue(true);
    context.history.resolve([]);
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.settleVisibleCompletion).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
    expect(context.dependencies.startFinalAnswerRecovery).not.toHaveBeenCalled();
    expect(context.pending.entries()).toEqual([]);
  });

  it('continues current missing-final recovery after run terminal state clears active ownership', async () => {
    const context = setup(); context.history.resolve([]);
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.settleVisibleCompletion).toHaveBeenCalledExactlyOnceWith('one', 'old-run', true);
    expect(context.dependencies.startFinalAnswerRecovery).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
    expect(context.pending.owns('one', 'old-run')).toBe(true);
    expect(context.registry.isBusy('one')).toBe(false);
    expect(context.owners.runFor('one')).toBe('');
  });

  it('preserves a current definitive failure when history cannot be fetched', async () => {
    const context = setup(); context.wait.resolve({ status: 'failed', error: 'provider denied request' });
    await vi.waitFor(() => expect(context.dependencies.loadHistory).toHaveBeenCalledOnce());
    context.history.reject(new Error('history unavailable')); await background.tasks[0];
    expect(context.registry.phaseFor('one')).toBe('failed');
    expect(context.dependencies.updateSessionMessages).toHaveBeenCalledOnce();
    const [sessionKey, update] = vi.mocked(context.dependencies.updateSessionMessages).mock.calls[0]!;
    const rows = typeof update === 'function' ? update([]) : update;
    expect(sessionKey).toBe('one');
    expect(rows).toEqual([expect.objectContaining({ role: 'error', runId: 'old-run', sessionKey: 'one', text: expect.stringContaining('provider denied request') })]);
    expect(context.owners.runFor('one')).toBe('');
  });

  it('retries a current wait timeout then settles without admitting overlapping monitors', async () => {
    const context = setup();
    vi.mocked(context.dependencies.client.waitForRun).mockResolvedValueOnce({ status: 'completed' });
    context.history.resolve([]); context.wait.resolve({ status: 'timeout', timeoutPhase: 'queue' });
    await background.tasks[0];
    expect(context.dependencies.client.waitForRun).toHaveBeenCalledTimes(2);
    expect(context.dependencies.setDetail).toHaveBeenCalledWith('running: queue');
    expect(context.dependencies.startFinalAnswerRecovery).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
  });

  it.each(['running', 'waiting', 'needs-user', 'uncertain'] as const)('preserves %s through routine poll and transport timeouts', async (phase) => {
    const context = setup();
    context.registry.observePhase('one', phase, 'old-run');
    const next = deferred<AgentWaitResult>();
    vi.mocked(context.dependencies.client.waitForRun)
      .mockRejectedValueOnce(new Error('agent.wait timed out'))
      .mockReturnValueOnce(next.promise);
    context.wait.resolve({ status: 'timeout' });
    await vi.waitFor(() => expect(context.dependencies.client.waitForRun).toHaveBeenCalledTimes(3));
    const observed = context.registry.phaseFor('one');
    context.history.resolve([]); next.resolve({ status: 'completed' });
    await background.tasks[0];
    expect(observed).toBe(phase);
  });

  it('settles the originating run while another thread is selected without overwriting its detail', async () => {
    const context = setup(); context.dependencies.selectedRef.current = 'two';
    context.registry.registerRun('two', 'other-run'); context.history.resolve([]);
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.dependencies.startFinalAnswerRecovery).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
    expect(context.registry.runFor('two')).toBe('other-run');
    expect(context.registry.phaseFor('two')).toBe('accepted');
  });

  it.each(['completed', 'rejected'] as const)('rejects a %s wait from a retired foreground epoch after resuming', async (outcome) => {
    const context = setup(); context.scene.suspend(); context.scene.resume();
    if (outcome === 'completed') context.wait.resolve({ status: 'completed' });
    else context.wait.reject(new Error('socket closed'));
    await background.tasks[0];
    expect(context.dependencies.loadHistory).not.toHaveBeenCalled();
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.dependencies.publishSelectedRun).not.toHaveBeenCalled();
    expect(context.registry.phaseFor('one')).toBe('accepted');
    expect(context.owners.runFor('one')).toBe('');
  });

  it('readmits the same active run on resume before its old request has drained', async () => {
    const context = setup(); const resumed = deferred<AgentWaitResult>();
    vi.mocked(context.dependencies.client.waitForRun).mockReturnValue(resumed.promise);
    context.scene.suspend(); context.scene.resume();
    context.monitor.recoverActiveRuns(); context.monitor.recoverActiveRuns();
    const requests = vi.mocked(context.dependencies.client.waitForRun).mock.calls.length;
    context.wait.reject(new Error('old connection closed')); await background.tasks[0];
    const ownerAfterOldDrain = context.owners.runFor('one');
    context.history.resolve([]); resumed.resolve({ status: 'completed' }); await Promise.all(background.tasks);
    expect(requests).toBe(2);
    expect(ownerAfterOldDrain).toBe('old-run');
    expect(context.dependencies.setDetail).not.toHaveBeenCalledWith('run interrupted; waiting to reconnect');
    expect(context.dependencies.startFinalAnswerRecovery).toHaveBeenCalledExactlyOnceWith('one', 'old-run');
    expect(context.owners.runFor('one')).toBe('');
  });

  it('does not publish failure or recovery when backgrounded during the history await', async () => {
    const context = setup(); context.wait.resolve({ status: 'failed', error: 'old failure' });
    await vi.waitFor(() => expect(context.dependencies.loadHistory).toHaveBeenCalledOnce());
    context.scene.suspend(); vi.mocked(context.dependencies.publishSelectedRun).mockClear();
    vi.mocked(context.dependencies.setDetail).mockClear();
    context.history.reject(new Error('socket closed')); await background.tasks[0];
    expect(context.dependencies.updateSessionMessages).not.toHaveBeenCalled();
    expect(context.dependencies.publishSelectedRun).not.toHaveBeenCalled();
    expect(context.dependencies.setDetail).not.toHaveBeenCalled();
    expect(context.owners.runFor('one')).toBe('');
  });

  it('contains a current publication callback failure before releasing its exact ticket', async () => {
    const context = setup();
    vi.mocked(context.dependencies.persistRuns).mockImplementation(() => { throw new Error('run persistence failed'); });
    context.wait.resolve({ status: 'completed' }); await background.tasks[0];
    expect(context.dependencies.setDetail).toHaveBeenLastCalledWith('run persistence failed');
    expect(context.owners.runFor('one')).toBe('');
  });
});

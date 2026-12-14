import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { SessionRunRegistry } from './sessionRunRegistry';

vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'model-command' }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ latestFatalDiagnostic: () => null, recentViewportDiagnostics: () => [] }));
import { useGatewaySubmission } from './useGatewaySubmission';

const billingKey = 'agent:sample:billing-thread';
const model = 'claude-opus-fixture';
const project = (sessionKey: string, sessionId: string): WorkspaceProject => ({
  id: sessionKey,
  sessionKey,
  sessionId,
  name: sessionKey,
  path: `~/${sessionKey}`,
  branch: 'main',
  starred: false,
  threadCount: 1,
  state: 'idle',
});

function submission(models = [
  { provider: 'opencode-go', id: 'kimi-k3' },
  { provider: 'openai', id: 'gpt-6-astra', name: 'GPT Astra', aliases: ['flagship'] },
], key = 'work-one') {
  const projects = [project(key, 'generation-one'), project('work-two', 'generation-two')];
  const route = { key, sessionId: 'generation-one', lifecycleRevision: 'lifecycle-one',
    modelProvider: 'anthropic', model, agentRuntime: { id: 'claude-cli' }, hasActiveRun: false };
  let pin = '';
  const client = {
    status: 'connected',
    connectionRevision: 1,
    listModels: vi.fn(async () => ({ models })),
    describeSession: vi.fn(async () => ({ session: { ...route } })),
    patchSessionModel: vi.fn(async () => ({})),
    request: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'models.authStatus') return { providers: [{ provider: 'anthropic',
        profileOrder: ['anthropic:fixture-home'], profiles: ['fixture-home', 'fixture-work', 'claude-cli', 'bad@example.test'].map(id =>
          ({ profileId: `anthropic:${id}`, type: 'token', status: 'static' })) }] };
      if (method === 'vimicate.billing.read') return { sessions: [{ found: true, sessionKey: key, sessionId: route.sessionId,
        ...(pin ? { authProfileId: pin, authProfileSource: 'user' } : {}) }] };
      if (method === 'sessions.patch') { pin = String(params?.model).split('@')[1] ?? ''; return {}; }
      throw new Error('Unexpected RPC');
    }),
    send: vi.fn(async () => ({ runId: 'should-not-run' })),
  };
  const loadSessions = vi.fn(async () => {});
  const recordLocalInteraction = vi.fn();
  const setDetail = vi.fn(); const updateSessionMessages = vi.fn(); const selectedRef = { current: key };
  const submit = useGatewaySubmission({
      client: client as never,
      status: 'connected',
      commands: [],
      projects,
      messages: [],
      selectedRef,
      registrySnapshot: { current: null },
      runRegistry: { current: new SessionRunRegistry() },
      setDetail,
      updateSessionMessages,
      preparePromptSubmission: vi.fn(),
      publishSelectedRun: vi.fn(),
      persistRuns: vi.fn(),
      loadHistory: vi.fn(async () => []),
      loadPendingApprovals: vi.fn(async () => {}),
      decideApproval: vi.fn(async () => false),
      loadSessions,
      acceptThreadRegistryMutation: vi.fn(),
      startRunMonitor: vi.fn(),
      reconnect: vi.fn(async () => {}),
      repair: vi.fn(async () => {}),
      recordLocalInteraction,
      scenePublicationAuthority: { current: new HistoryPublicationAuthority() },
      models: { catalog: { fetch: () => client.listModels() } }, nativeArchive: { isArchived: () => false },
  });
  return { submit, client, loadSessions, recordLocalInteraction, setDetail, updateSessionMessages, route, selectedRef };
}

describe('per-thread Claude billing', () => {
  it('lists eligible accounts and the current account without writing or sending a prompt', async () => {
    const { submit, client, updateSessionMessages } = submission(undefined, billingKey);
    await expect(submit(':model-billing')).resolves.toBe(true);
    const text = JSON.stringify(updateSessionMessages.mock.calls[0]?.[1]([]));
    expect(text).toContain('fixture-home (Gateway default)');
    expect(text).toContain(':model-billing fixture-work');
    expect(text).not.toMatch(/bad@example|:model-billing claude-cli/);
    expect(client.request.mock.calls.some(([method]) => method === 'sessions.patch')).toBe(false);
    expect(client.send).not.toHaveBeenCalled();
  });

  it('pins the account with the same model and verifies billing on the original generation', async () => {
    const { submit, client, updateSessionMessages } = submission(undefined, billingKey);
    await expect(submit(':model-billing fixture-work')).resolves.toBe(true);
    expect(client.request).toHaveBeenCalledWith('sessions.patch', {
      key: billingKey, model: `anthropic/${model}@anthropic:fixture-work`,
      expectedSessionId: 'generation-one', expectedLifecycleRevision: 'lifecycle-one',
    }, 20000);
    expect(client.request.mock.calls.filter(([method]) => method === 'vimicate.billing.read')).toHaveLength(2);
    expect(JSON.stringify(updateSessionMessages.mock.calls[0]?.[1]([]))).toContain('fixture-work pinned');
    expect(client.send).not.toHaveBeenCalled();
    expect(client.listModels).not.toHaveBeenCalled();
  });

  it.each(['omitted', 'null'])('pins a thread whose lifecycle revision is %s and asserts it is still absent', async shape => {
    const { submit, client, route } = submission(undefined, billingKey);
    if (shape === 'omitted') delete (route as { lifecycleRevision?: string }).lifecycleRevision;
    else Object.assign(route, { lifecycleRevision: null });
    await expect(submit(':model-billing fixture-work')).resolves.toBe(true);
    expect(client.request).toHaveBeenCalledWith('sessions.patch', {
      key: billingKey, model: `anthropic/${model}@anthropic:fixture-work`,
      expectedSessionId: 'generation-one', expectedLifecycleRevision: null,
    }, 20000);
  });

  it.each<[string, string | null | undefined, string | null | undefined]>([['absent then present', null, 'lifecycle-two'], ['present then absent', 'lifecycle-one', undefined]])('refuses when the lifecycle revision goes from %s', async (_name, first, second) => {
    const { submit, client, route, setDetail } = submission(undefined, billingKey);
    client.describeSession.mockResolvedValueOnce({ session: { ...route, lifecycleRevision: first } as never })
      .mockResolvedValueOnce({ session: { ...route, lifecycleRevision: second } as never });
    await expect(submit(':model-billing fixture-work')).resolves.toBe(false);
    expect(client.describeSession).toHaveBeenCalledTimes(2);
    expect(setDetail).toHaveBeenCalledWith(expect.stringContaining('This thread changed'));
    expect(client.request.mock.calls.some(([method]) => method === 'sessions.patch')).toBe(false);
  });

  it('does not claim success or retry if the Gateway accepts the patch without applying the pin', async () => {
    const { submit, client, setDetail, updateSessionMessages } = submission(undefined, billingKey);
    const handle = client.request.getMockImplementation()!;
    client.request.mockImplementation((method, params) => method === 'sessions.patch' ? Promise.resolve({}) : handle(method, params));
    await expect(submit(':model-billing fixture-work')).resolves.toBe(false);
    expect(client.request.mock.calls.filter(([method]) => method === 'sessions.patch')).toHaveLength(1);
    expect(setDetail).toHaveBeenCalledWith(expect.stringContaining('could not be verified'));
    expect(updateSessionMessages).not.toHaveBeenCalled();
  });

  it('refuses a model change observed between reading accounts and preparing the patch', async () => {
    const { submit, client, route } = submission(undefined, billingKey);
    client.describeSession.mockResolvedValueOnce({ session: route }).mockResolvedValueOnce({ session: { ...route, model: 'another-claude' } });
    await expect(submit(':model-billing fixture-work')).resolves.toBe(false);
    expect(client.request.mock.calls.some(([method]) => method === 'sessions.patch')).toBe(false);
  });

  it.each(['replaced', 'active', 'locked', 'not-claude', 'unavailable', 'navigated', 'reconnected'])('never writes to a %s target', async condition => {
    const { submit, client, route, selectedRef } = submission(undefined, billingKey);
    if (condition === 'replaced') route.sessionId = 'generation-two';
    if (condition === 'active') route.hasActiveRun = true;
    if (condition === 'locked') Object.assign(route, { runtimeSelectionLocked: true });
    if (condition === 'not-claude') route.agentRuntime.id = 'openclaw';
    if (condition === 'navigated' || condition === 'reconnected') client.describeSession.mockImplementation(async () => {
      if (condition === 'navigated') selectedRef.current = 'work-two';
      else client.connectionRevision++;
      return { session: route };
    });
    await expect(submit(`:model-billing ${condition === 'unavailable' ? 'fixture-missing' : 'fixture-work'}`)).resolves.toBe(false);
    expect(client.request.mock.calls.some(([method]) => method === 'sessions.patch')).toBe(false);
    expect(client.send).not.toHaveBeenCalled();
  });
});

describe('model selection scope', () => {
  it('patches only the selected concrete session and never sends the global /model command', async () => {
    const { submit, client, loadSessions, recordLocalInteraction } = submission();

    await expect(submit(':model opencode-go/kimi-k3')).resolves.toBe(true);
    expect(client.patchSessionModel).toHaveBeenCalledExactlyOnceWith('work-one', 'opencode-go/kimi-k3', 'generation-one');
    expect(client.send).not.toHaveBeenCalled();
    expect(loadSessions).toHaveBeenCalledExactlyOnceWith(false, 'work-one', false);
    expect(recordLocalInteraction).not.toHaveBeenCalled();
  });

  it('resets the selected session with a null model instead of sending the literal "default"', async () => {
    const { submit, client, loadSessions } = submission();

    await expect(submit(':models default')).resolves.toBe(true);
    expect(client.patchSessionModel).toHaveBeenCalledExactlyOnceWith('work-one', null, 'generation-one');
    expect(client.send).not.toHaveBeenCalled();
    expect(loadSessions).toHaveBeenCalledExactlyOnceWith(false, 'work-one', false);
  });
});


describe('fuzzy model submission', () => {
  it.each(['astra', 'ASTRA', 'g6ast', 'GPT Astra', 'flagship', 'openai/astra'])('resolves %s to the canonical model for this session only', async input => {
    const { submit, client } = submission();
    await expect(submit(`:model ${input}`)).resolves.toBe(true);
    expect(client.patchSessionModel).toHaveBeenCalledExactlyOnceWith('work-one', 'openai/gpt-6-astra', 'generation-one');
    expect(client.send).not.toHaveBeenCalled();
  });
  it('does not mutate a session or ask the agent when shorthand is ambiguous', async () => {
    const { submit, client, setDetail } = submission([
      { provider: 'openai', id: 'gpt-6-astra' },
      { provider: 'openai', id: 'gpt-5-astra' },
    ]);
    await expect(submit(':model astra')).resolves.toBe(false);
    expect(client.patchSessionModel).not.toHaveBeenCalled();
    expect(client.send).not.toHaveBeenCalled();
    expect(setDetail).toHaveBeenCalledWith(expect.stringContaining('Multiple models match astra:'));
  });
  it('rejects no match without changing the model', async () => {
    const { submit, client, setDetail } = submission();
    await expect(submit(':model zzz')).resolves.toBe(false);
    expect(client.patchSessionModel).not.toHaveBeenCalled();
    expect(setDetail).toHaveBeenCalledWith(expect.stringContaining('No model matches zzz.'));
  });
});

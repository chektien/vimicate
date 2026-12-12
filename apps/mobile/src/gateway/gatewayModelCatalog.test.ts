// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
import { commandCompletionOptions } from './commandCompletion';
import { GatewayModelCatalog } from './gatewayModelCatalog';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { ModelChoice } from './modelMatching';
import { runModelCommand } from './runModelCommand';
import { useGatewayCommands } from './useGatewayCommands';

const original = [{ provider: 'openai', id: 'gpt-6.2-astra' }, { provider: 'anthropic', id: 'claude-opus-5-5' }];
const added = [...original, { provider: 'acp-antigravity', id: 'gemini-4-neon' }, { provider: 'acp-antigravity', id: 'gemini-4-carbon' }];

function harness() {
  let models = original;
  const client = { connectionRevision: 1, listModels: vi.fn(async () => ({ models })), patchSessionModel: vi.fn(async () => ({})) };
  const authority = { current: new HistoryPublicationAuthority() };
  let vocabulary: ModelChoice[] = [];
  const catalog = new GatewayModelCatalog(client as never, authority, (next) => { vocabulary = next; });
  const tab = (query: string) => commandCompletionOptions([], { query }, { models: vocabulary }).options.map(option => option.value);
  return { client, authority, catalog, tab, configure: (next: typeof original) => { models = next; }, vocabulary: () => vocabulary };
}

const target = { sessionKey: 'agent:main:thread', sessionId: 'generation', owns: () => true };
const owned = <T>(operation: Promise<T>) => operation;

describe('model catalog completion owner', () => {
  it('offers a model configured after connect once :models reads the fresh catalog', async () => {
    const test = harness();
    await test.catalog.load();
    expect(test.tab('model gemini')).toEqual([]);
    test.configure(added);
    expect(test.tab('model gemini')).toEqual([]);
    await runModelCommand(test.client as never, { type: 'catalog' }, target, owned, { catalog: test.catalog });
    expect(test.tab('model gemini')).toEqual(['acp-antigravity/gemini-4-neon', 'acp-antigravity/gemini-4-carbon']);
  });

  it('publishes the catalog that :model <x> resolved against', async () => {
    const test = harness();
    await test.catalog.load();
    test.configure(added);
    const reply = await runModelCommand(test.client as never, { type: 'switch', model: 'gemini-4-neon', displayText: '' }, target, owned, { catalog: test.catalog });
    expect(reply).toContain('acp-antigravity/gemini-4-neon');
    expect(test.tab('model 4-carbon')).toEqual(['acp-antigravity/gemini-4-carbon']);
  });

  it('offers the new model after a reconnect or resume reload', async () => {
    const test = harness();
    await test.catalog.load();
    test.configure(added);
    test.client.connectionRevision = 2;
    await test.catalog.load();
    expect(test.tab('model gemini-4-neon')).toEqual(['acp-antigravity/gemini-4-neon']);
  });

  it('drops a catalog read on a socket generation that has since been replaced', async () => {
    const test = harness();
    await test.catalog.load();
    let release: (value: { models: typeof added }) => void = () => undefined;
    test.client.listModels.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = test.catalog.fetch();
    test.client.connectionRevision = 2;
    release({ models: added });
    await pending;
    expect(test.tab('model gemini')).toEqual([]);
  });

  it('drops a catalog read that finishes after the scene suspends', async () => {
    const test = harness();
    let release: (value: { models: typeof added }) => void = () => undefined;
    test.client.listModels.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = test.catalog.fetch();
    test.authority.current.suspend();
    release({ models: added });
    await pending;
    expect(test.vocabulary()).toEqual([]);
  });

  it('keeps completion on a failed command read and clears it on a failed connect load', async () => {
    const test = harness();
    await test.catalog.load();
    test.client.listModels.mockRejectedValueOnce(new Error('models.list failed'));
    await expect(test.catalog.fetch()).rejects.toThrow('models.list failed');
    expect(test.tab('model claude')).toEqual(['anthropic/claude-opus-5-5']);
    test.client.listModels.mockRejectedValueOnce(new Error('models.list failed'));
    await test.catalog.load();
    expect(test.vocabulary()).toEqual([]);
  });

  it('keeps a newer catalog when an earlier read finishes after it', async () => {
    const test = harness();
    await test.catalog.load();
    let release: (value: { models: typeof original }) => void = () => undefined;
    test.client.listModels.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const resume = test.catalog.load();
    test.configure(added);
    await runModelCommand(test.client as never, { type: 'catalog' }, target, owned, { catalog: test.catalog });
    release({ models: original });
    await resume;
    expect(test.tab('model gemini-4-neon')).toEqual(['acp-antigravity/gemini-4-neon']);
  });

  it('does not clear a newer catalog when an earlier load fails after it', async () => {
    const test = harness();
    let fail: (error: Error) => void = () => undefined;
    test.client.listModels.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    const resume = test.catalog.load();
    test.configure(added);
    await test.catalog.fetch();
    fail(new Error('models.list timed out'));
    await resume;
    expect(test.tab('model gemini-4-neon')).toEqual(['acp-antigravity/gemini-4-neon']);
  });

  it('drops advertised commands read on a socket that a reconnect replaced', async () => {
    const test = harness();
    const client = { ...test.client, status: 'connected', listCommands: vi.fn(async () => ({ commands: [{ name: 'stale', acceptsArgs: false }] })) };
    let release: (value: { models: typeof original }) => void = () => undefined;
    client.listModels = vi.fn(() => new Promise(resolve => { release = resolve; }));
    const setCommands = vi.fn(); const setDetail = vi.fn();
    const catalog = new GatewayModelCatalog(client as never, test.authority, () => undefined);
    const pending = useGatewayCommands(client as never, test.authority, setCommands, catalog, setDetail)();
    await Promise.resolve();
    client.connectionRevision = 2;
    release({ models: original });
    await pending;
    expect(setCommands).not.toHaveBeenCalled();
  });

  it('routes every app catalog read through the owner, including resume', () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source('./runModelCommand.ts')).not.toContain('client.listModels');
    expect(source('./useGatewayCommands.ts')).not.toContain('client.listModels');
    const workspace = source('./useGatewayWorkspace.ts');
    const resume = workspace.slice(workspace.indexOf('const resumeKeptConnection'), workspace.indexOf('const canPublishScene'));
    expect(resume).toContain('void loadCommands();');
    expect(resume).not.toContain('await Promise.all([loadPendingApprovals(), hydrateQuestions.current(), loadCommands()])');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACP_IDENTITY_METHOD, needsAcpChildIdentity, parseAcpIdentity, readAcpChildIdentity, withAcpChildIdentity } from './acpChildIdentity';
import { providerChrome } from './providerChrome';
import { providerKeyForProject } from './providerQuota';
import { readUsage } from './providerUsagePolicy';
import { agentRuntimeLabel } from '../workspace/acpSessionIdentity';
import { projectsFromPayload } from '../workspace/workspaceTypes';

// OpenClaw 2026.12.7 rows: a spawned Antigravity child of a Sol project thread, which the
// Gateway projects with the parent's model, and "example upgrade", switched with `:model neon`.
const now = Date.UTC(2026, 11, 11, 2, 0);
const rootKey = 'agent:main:direct:vimicate-ios:project:example';
const childKey = 'agent:main:acp:00000000-0000-4000-8000-0000000000a1';
const perfKey = 'agent:main:direct:vimicate-ios:project:example:thread:perf';
const child = { key: childKey, sessionId: 'gen-1', label: 'repair review (Neon)', classification: 'acp', parentSessionKey: rootKey, modelProvider: 'openai', model: 'gpt-6.2-sol',
  modelOverrideSource: 'inherited', runtimeSelectionLocked: true, agentRuntime: { id: 'acpx', source: 'session-key' }, contextTokens: 272000, thinkingDefault: 'high' };
const perf = { key: perfKey, sessionId: 'perf-1', label: 'example upgrade', classification: 'direct', parentSessionKey: rootKey, modelProvider: 'acp-antigravity', model: 'gemini-4-neon',
  modelOverrideSource: 'user', thinkingLevel: 'high', thinkingDefault: 'high', agentRuntime: { id: 'acp-antigravity', source: 'session-key' } };
const root = { key: rootKey, sessionId: 'root-1', modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'codex' } };
const projects = projectsFromPayload({ defaults: { modelProvider: 'openai', model: 'gpt-6.2-astra', thinkingDefault: 'high', agentRuntime: { id: 'codex' } }, sessions: [root, child, perf] });
const rowFor = (key: string) => projects.find(project => project.sessionKey === key)!;
/** The plugin's answer for the child, as `vimicate.acp.identity` sends it. */
const answer = (fields: Record<string, unknown> = {}, identity: Record<string, unknown> = {}) => ({ schemaVersion: 1, sessionKey: childKey, sessionId: 'gen-1',
  identity: { provider: 'acp-antigravity', model: 'gemini-4-neon', modelRef: 'acp-antigravity/gemini-4-neon', runtime: 'acp-antigravity', thinking: 'high', ...identity }, ...fields });
const resolvedChild = () => {
  const read = parseAcpIdentity(answer(), childKey, 'gen-1');
  return withAcpChildIdentity(rowFor(childKey), read.kind === 'resolved' ? read.identity : null);
};
/** Everything the header, runtime label, billing chip and quota read from a project. */
const shown = (project: ReturnType<typeof rowFor>) => ({ runtime: agentRuntimeLabel(project), model: project.model, thinking: project.thinkingLevel,
  provider: providerKeyForProject(project), modelProvider: project.modelProvider, contextTokens: project.contextTokens });
const unknownMethod = () => Object.assign(new Error(`unknown method: ${ACP_IDENTITY_METHOD}`), { gatewayCode: 'INVALID_REQUEST' });

describe('spawned ACP child identity from the Vimicate plugin', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });

  it('renders a resolved child exactly like the :model-switched example upgrade thread', () => {
    expect(needsAcpChildIdentity(rowFor(childKey))).toBe(true);
    expect(shown(resolvedChild())).toEqual(shown(rowFor(perfKey)));
    expect(shown(resolvedChild())).toEqual({ runtime: 'acp-antigravity', model: 'gemini-4-neon', thinking: 'high', provider: 'acp-antigravity', modelProvider: 'acp-antigravity', contextTokens: undefined });
    // Resolved once, it is no longer asked about.
    expect(needsAcpChildIdentity(resolvedChild())).toBe(false);
  });

  it('shows the Antigravity Gemini quota a resolved child draws from, like example upgrade, and none before', async () => {
    const request = vi.fn(async (method: string) => {
      if (method === 'models.authStatus') return { ts: now, providers: [] };
      if (method === 'usage.status') return { updatedAt: now, providers: [{ provider: 'openai', windows: [{ label: '168h', usedPercent: 10 }] }] };
      return { schemaVersion: 1, observedAt: now - 10_000, groups: [{ id: 'gemini', name: 'Gemini Models', windows: [{ label: '5h', percentLeft: 92 }, { label: 'Week', percentLeft: 97.6 }] },
        { id: '3p', name: 'Claude and GPT models', windows: [{ label: '5h', percentLeft: 40 }] }] };
    });
    const { payload } = await readUsage(request, 'wss://home.example', [], now, [], () => true, 'main');
    const usage = { phase: 'ready' as const, snapshot: { payload, receivedAt: now } };
    const chrome = (project: ReturnType<typeof rowFor>) => providerChrome(usage, project, 'connected', null, now);
    expect(chrome(resolvedChild()).quota).toEqual({ provider: 'acp-antigravity', text: '5h 92% · Week 98%', tone: 'normal' });
    expect(chrome(resolvedChild())).toEqual(chrome({ ...rowFor(perfKey), sessionKey: childKey, sessionId: 'gen-1' }));
    // Unresolved, the child shows no quota at all, never Sol's OpenAI quota.
    expect(chrome(rowFor(childKey)).quota?.text ?? '').not.toContain('90%');
  });

  it('falls back to ACP when the plugin cannot resolve the child or lacks the method', async () => {
    expect(await readAcpChildIdentity(async () => ({ schemaVersion: 1, sessionKey: childKey }), childKey, 'gen-1')).toEqual({ kind: 'unresolved' });
    expect(await readAcpChildIdentity(async () => { throw unknownMethod(); }, childKey, 'gen-1')).toEqual({ kind: 'unsupported' });
    expect(await readAcpChildIdentity(async () => { throw new Error(`${ACP_IDENTITY_METHOD} timed out`); }, childKey, 'gen-1')).toEqual({ kind: 'failed' });
    for (const identity of [null, undefined]) expect(shown(withAcpChildIdentity(rowFor(childKey), identity))).toMatchObject({ runtime: 'ACP', model: undefined, provider: '' });
  });

  it('never shows the inherited parent model, whatever the plugin answers', async () => {
    const request = vi.fn(async (_method: string, _params?: Record<string, unknown>) => answer());
    await readAcpChildIdentity(request, childKey, 'gen-1');
    expect(request).toHaveBeenCalledWith(ACP_IDENTITY_METHOD, { sessionKey: childKey }, 5000);
    const refused = [
      answer({}, { provider: 'openai', model: 'gpt-6.2-sol', modelRef: 'openai/gpt-6.2-sol', runtime: 'openai' }),
      answer({}, { modelRef: 'acp-antigravity/gemini-4-carbon' }), answer({}, { runtime: 'acpx' }), answer({}, { model: '' }),
      answer({}, { thinking: 7 }), answer({ schemaVersion: 2 }), answer({ sessionKey: 'agent:main:acp:other' }), answer({ identity: 'acp-antigravity/gemini-4-neon' }),
    ];
    for (const payload of refused) expect(parseAcpIdentity(payload, childKey, 'gen-1')).toEqual({ kind: 'unresolved' });
    // An identity for another generation is not applied to this one.
    expect(parseAcpIdentity(answer({ sessionId: 'gen-0' }), childKey, 'gen-1')).toEqual({ kind: 'failed' });
    const read = parseAcpIdentity(answer(), childKey, 'gen-1');
    const identity = read.kind === 'resolved' ? read.identity : null;
    expect(withAcpChildIdentity({ ...rowFor(childKey), sessionId: 'gen-2' }, identity).model).toBeUndefined();
    for (const project of [rowFor(childKey), withAcpChildIdentity({ ...rowFor(childKey), sessionId: 'gen-2' }, identity), resolvedChild()]) {
      expect(JSON.stringify(shown(project))).not.toMatch(/gpt-6\.2|openai|272000/);
    }
    // Only spawned ACP children of a known generation are overlaid.
    expect(withAcpChildIdentity(rowFor(perfKey), identity)).toBe(rowFor(perfKey));
    expect(withAcpChildIdentity(rowFor(rootKey), identity)).toBe(rowFor(rootKey));
    const { sessionId: _generation, ...unknownGeneration } = rowFor(childKey);
    expect(needsAcpChildIdentity(unknownGeneration)).toBe(false);
  });
});

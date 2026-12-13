import { describe, expect, it } from 'vitest';
import { projectsFromPayload } from './workspaceTypes';
import { providerKeyForProject } from '../gateway/providerQuota';
import { sessionStatusText, workspaceContextText } from '../gateway/sessionCommandProjection';

// Shapes copied from OpenClaw 2026.12.7 `sessions.list` / `sessions.describe`
// for a spawned Antigravity child of a Codex (Sol) project thread. The Gateway
// projects the parent's stored model onto the child and names no harness.
const rootKey = 'agent:main:direct:vimicate-ios:project:example';
const childKey = 'agent:main:acp:00000000-0000-4000-8000-0000000000a1';
const acpChild = {
  key: childKey,
  label: 'repair review (Neon)',
  classification: 'acp',
  parentSessionKey: rootKey,
  spawnedBy: rootKey,
  modelProvider: 'openai',
  model: 'gpt-6.2-sol',
  modelDisplayName: 'GPT-6.2 Sol',
  modelOverrideSource: 'inherited',
  runtimeSelectionLocked: true,
  agentRuntime: { id: 'acpx', cloudPlacementSupported: false, devicePlacementSupported: false, source: 'session-key' },
  contextTokens: 272000,
  thinkingDefault: 'high',
};
const defaults = { modelProvider: 'openai', model: 'gpt-6.2-astra', contextTokens: 272000, thinkingDefault: 'high', agentRuntime: { id: 'codex', source: 'implicit' } };
const root = { key: rootKey, modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'codex' } };
const projected = (child: Record<string, unknown>) => projectsFromPayload({ defaults, sessions: [root, child] }).find(entry => entry.sessionKey === child.key)!;

describe('spawned ACP child identity', () => {
  it('never shows the parent model the Gateway inherits onto an ACP child', () => {
    const child = projected(acpChild);
    expect(child.kind).toBe('thread');
    expect(child.model).toBeUndefined();
    expect(child.modelProvider).toBeUndefined();
    expect(child.agentRuntime).toBe('acpx');
    expect(child.contextTokens).toBeUndefined();
    expect(child.thinkingLevel).toBeUndefined();
  });

  it('does not fall back to Gateway defaults when a compact ACP row omits its model and runtime', () => {
    const { model: _model, modelProvider: _provider, agentRuntime: _runtime, ...compactRow } = acpChild;
    const child = projected(compactRow);
    expect(child.model).toBeUndefined();
    expect(child.modelProvider).toBeUndefined();
    expect(child.agentRuntime).toBe('acpx');
  });

  it('shows no OpenAI quota or billing account for an ACP child', () => {
    expect(providerKeyForProject(projected(acpChild))).toBe('');
  });

  it('keeps a harness model the Gateway attributes to an ACP provider', () => {
    const child = projected({ ...acpChild, modelProvider: 'acp-antigravity', model: 'gemini-4-neon', modelOverrideSource: 'user', contextTokens: 1000000 });
    expect(child).toMatchObject({ modelProvider: 'acp-antigravity', model: 'gemini-4-neon', agentRuntime: 'acpx', contextTokens: 1000000 });
    expect(providerKeyForProject(child)).toBe('acp-antigravity');
  });

  it('leaves a user thread switched to an ACP harness model unchanged', () => {
    const switched = { key: 'agent:main:dashboard:switched', parentSessionKey: rootKey, classification: 'direct', modelProvider: 'acp-antigravity', model: 'gemini-4-neon', modelOverrideSource: 'user', agentRuntime: { id: 'acp-antigravity' } };
    expect(projected(switched)).toMatchObject({ modelProvider: 'acp-antigravity', model: 'gemini-4-neon', agentRuntime: 'acp-antigravity', thinkingLevel: 'high' });
  });

  it('reports the ACP runtime without the inherited model in :status and :context', () => {
    const status = sessionStatusText({ session: { ...acpChild, status: 'done' } }, childKey);
    expect(status).not.toContain('gpt-6.2-sol');
    expect(status).toContain('runtime ACP');
    expect(status).toContain('model not reported by the Gateway');
    const context = workspaceContextText(projected(acpChild), 'connected', false, 3);
    expect(context).toContain('model=not reported (ACP)');
    expect(context).not.toContain('model=default');
  });
});

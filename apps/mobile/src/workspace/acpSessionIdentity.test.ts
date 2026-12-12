import { describe, expect, it } from 'vitest';
import { ACP_RUNTIME_LABEL, agentRuntimeLabel, isAcpBackendRuntime, sessionModelIdentity } from './acpSessionIdentity';

const defaults = { modelProvider: 'openai', model: 'gpt-6.2-astra', contextTokens: 272000, thinkingDefault: 'high', agentRuntime: { id: 'codex' } };

describe('ACP session identity', () => {
  it('passes an ordinary row through with its Gateway defaults', () => {
    expect(sessionModelIdentity('agent:main:dashboard:one', { modelProvider: 'anthropic', model: 'claude-opus-5-5', agentRuntime: { id: 'claude-cli' } }, defaults))
      .toEqual({ modelProvider: 'anthropic', model: 'claude-opus-5-5', agentRuntime: 'claude-cli', thinkingLevel: 'high', contextTokens: 272000 });
    expect(sessionModelIdentity('agent:main:dashboard:two', {}, defaults))
      .toEqual({ modelProvider: 'openai', model: 'gpt-6.2-astra', agentRuntime: 'codex', thinkingLevel: 'high', contextTokens: 272000 });
  });

  it('recognises an ACP child by runtime, classification or key, and keeps only its own thinking level', () => {
    const inherited = { modelProvider: 'openai', model: 'gpt-6.2-sol', modelOverrideSource: 'inherited', thinkingLevel: 'medium' };
    expect(sessionModelIdentity('agent:main:dashboard:x', { ...inherited, agentRuntime: { id: 'ACPX' } }, defaults)).toEqual({ agentRuntime: 'ACPX', thinkingLevel: 'medium' });
    expect(sessionModelIdentity('agent:main:dashboard:x', { ...inherited, classification: 'acp' }, defaults)).toEqual({ agentRuntime: 'acpx', thinkingLevel: 'medium' });
    expect(sessionModelIdentity('agent:main:acp:x', inherited, defaults)).toEqual({ agentRuntime: 'acpx', thinkingLevel: 'medium' });
  });

  it('does not take the stored acpx placeholder or an inherited harness model as the harness model', () => {
    expect(sessionModelIdentity('agent:main:acp:x', { modelProvider: 'acpx', model: 'main-acp', agentRuntime: { id: 'acpx' } }, defaults)).toEqual({ agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:acp:x', { modelProvider: 'acp-antigravity', model: 'gemini-4-neon', modelOverrideSource: 'inherited', agentRuntime: { id: 'acpx' } }, defaults)).toEqual({ agentRuntime: 'acpx' });
  });

  it('matches ACP keys and flags the way OpenClaw does', () => {
    const plain = { modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'codex' } };
    for (const key of ['AGENT:main:ACP:x', 'acp:x', 'Acp:x']) expect(sessionModelIdentity(key, plain, defaults)).toEqual({ agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:dashboard:x', { ...plain, acpRuntime: true }, defaults)).toEqual({ agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:dashboard:x', { ...plain, classification: 'ACP' }, defaults)).toEqual({ agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:dashboard:acp:x', plain, defaults).agentRuntime).toBe('codex');
  });

  it('keeps a non-backend runtime only for a confident harness model of that harness', () => {
    const harness = { modelProvider: 'acp-antigravity', model: 'gemini-4-neon' };
    expect(sessionModelIdentity('agent:main:acp:x', { ...harness, agentRuntime: { id: 'acp-antigravity' } }, defaults))
      .toEqual({ ...harness, agentRuntime: 'acp-antigravity' });
    expect(sessionModelIdentity('agent:main:acp:x', { ...harness, agentRuntime: { id: 'codex' } }, defaults)).toEqual({ ...harness, agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:acp:x', { ...harness, modelOverrideSource: 'inherited', agentRuntime: { id: 'acp-antigravity' } }, defaults))
      .toEqual({ agentRuntime: 'acpx' });
    expect(sessionModelIdentity('agent:main:acp:x', { modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'acp-antigravity' } }, defaults))
      .toEqual({ agentRuntime: 'acpx' });
  });

  it('labels the generic backend ACP unless an ACP harness provider is known', () => {
    expect(isAcpBackendRuntime(' acpx ')).toBe(true);
    expect(isAcpBackendRuntime('acp-antigravity')).toBe(false);
    expect(agentRuntimeLabel({ agentRuntime: 'acpx' })).toBe(ACP_RUNTIME_LABEL);
    expect(agentRuntimeLabel({ agentRuntime: 'acpx', modelProvider: 'openai' })).toBe(ACP_RUNTIME_LABEL);
    expect(agentRuntimeLabel({ agentRuntime: 'acpx', modelProvider: 'acp-antigravity' })).toBe('acp-antigravity');
    expect(agentRuntimeLabel({ agentRuntime: 'acp-antigravity', modelProvider: 'acp-antigravity' })).toBe('acp-antigravity');
    expect(agentRuntimeLabel({ agentRuntime: 'codex' })).toBe('codex');
    expect(agentRuntimeLabel(undefined)).toBe('');
  });
});

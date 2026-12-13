import { describe, expect, it } from 'vitest';
import { projectsFromPayload, type WorkspaceMessage } from './workspaceTypes';
import { billingForProject } from '../gateway/billingAccount';
import { providerKeyForProject } from '../gateway/providerQuota';
import { sessionStatusText, workspaceContextText } from '../gateway/sessionCommandProjection';
import { markToolBoundaryCandidate } from '../gateway/toolBoundaryLiveSeal';

// OpenClaw 2026.12.7 sets `agentRuntime: acpx` only when the row has ACP meta.
// An ACP child row without it (failed or cleared initialisation) is still
// classified `acp`, but its runtime is derived from the inherited parent model.
const rootKey = 'agent:main:direct:vimicate-ios:project:example';
const childKey = 'agent:main:acp:00000000-0000-4000-8000-0000000000b1';
const metaless = (runtime: string, provider: string, model: string) => ({
  key: childKey,
  label: 'review (Neon)',
  classification: 'acp',
  parentSessionKey: rootKey,
  modelProvider: provider,
  model,
  modelOverrideSource: 'inherited',
  agentRuntime: { id: runtime, source: 'implicit' },
  contextTokens: 272000,
  thinkingDefault: 'high',
});
const codexChild = metaless('codex', 'openai', 'gpt-6.2-sol');
const claudeChild = metaless('claude-cli', 'anthropic', 'claude-opus-5-5');
const defaults = { modelProvider: 'openai', model: 'gpt-6.2-astra', thinkingDefault: 'high', agentRuntime: { id: 'codex' } };
const projected = (child: Record<string, unknown>) => projectsFromPayload({ defaults, sessions: [{ key: rootKey, agentRuntime: { id: 'codex' } }, child] }).find(entry => entry.sessionKey === childKey)!;
const now = 1_794_304_000_000;
const billing = (provider: string) => ({
  receivedAt: now,
  billing: [{ provider, agentId: 'main', labels: ['primary'], keys: ['key'], explicitSingle: true }],
});

describe('ACP child without ACP meta', () => {
  it('shows the ACP backend runtime, never the inherited codex or claude-cli runtime', () => {
    for (const child of [codexChild, claudeChild]) {
      expect(projected(child)).toMatchObject({ agentRuntime: 'acpx' });
      expect(projected(child).model).toBeUndefined();
    }
  });

  it('shows no parent quota or billing account', () => {
    expect(providerKeyForProject(projected(codexChild))).toBe('');
    expect(providerKeyForProject(projected(claudeChild))).toBe('');
    expect(billingForProject(billing('openai'), projected(codexChild), 'connected', now, null)).toBeNull();
    expect(billingForProject(billing('anthropic'), projected(claudeChild), 'connected', now, null)).toBeNull();
  });

  it('reports ACP in :status and :context without the parent thinking default', () => {
    for (const child of [codexChild, claudeChild]) {
      const status = sessionStatusText({ session: child }, childKey);
      expect(status).toContain('runtime ACP');
      expect(status).toContain('model not reported by the Gateway');
      expect(status).toContain('thinking default');
      expect(status).not.toMatch(/codex|claude-cli|thinking high/);
      expect(workspaceContextText(projected(child), 'connected', false, 0)).toContain('model=not reported (ACP)');
    }
  });

  it('is not treated as a Claude CLI run for steering or live sealing', () => {
    const child = projected(claudeChild);
    // useGatewaySubmission seals a steered run only for `agentRuntime === 'claude-cli'`.
    expect(child.agentRuntime).not.toBe('claude-cli');
    const live: WorkspaceMessage = { id: 'live-chat-run-1', role: 'assistant', text: 'Looking.', source: 'live', sessionKey: childKey, runId: 'run-1' };
    expect(markToolBoundaryCandidate(live, child.agentRuntime)).toBe(live);
  });
});

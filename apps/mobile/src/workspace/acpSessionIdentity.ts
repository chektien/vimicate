import { isRecord, numberAt, stringAt } from './workspacePayloadFields';

/**
 * The model and runtime a session row may show. OpenClaw 2026.12.7 projects a
 * spawned ACP child (runtime `acpx`) with its parent's stored model, marked
 * `modelOverrideSource: "inherited"`, and no RPC reports the ACP harness or
 * its model. Such a row shows the ACP runtime alone, never the inherited
 * parent model nor the Gateway defaults. A model the Gateway attributes to an
 * ACP harness provider (`acp-…`) is still shown, so a Gateway that starts
 * projecting the harness model needs no app change.
 */
export type SessionModelIdentity = {
  modelProvider?: string;
  model?: string;
  agentRuntime?: string;
  thinkingLevel?: string;
  contextTokens?: number;
};

/** The Gateway's generic ACP backend runtime, which names no harness. */
export const ACP_BACKEND_RUNTIME = 'acpx';
/** Shown when the Gateway does not say which ACP harness model a thread runs. */
export const ACP_RUNTIME_LABEL = 'ACP';

/** OpenClaw's `isAcpSessionKey`: `acp:…` or `agent:<id>:acp:…`, any case. */
const ACP_SESSION_KEY = /^(?:agent:[^:]+:)?acp:/i;
const ACP_HARNESS_PROVIDER = /^acp-[a-z0-9]/i;

export function isAcpBackendRuntime(agentRuntime: string | undefined) {
  return (agentRuntime ?? '').trim().toLocaleLowerCase() === ACP_BACKEND_RUNTIME;
}

/** Any ACP runtime: the generic backend (`acpx`) or a named harness (`acp-antigravity`). */
export function isAcpRuntime(agentRuntime: string | undefined) {
  return isAcpBackendRuntime(agentRuntime) || ACP_HARNESS_PROVIDER.test((agentRuntime ?? '').trim());
}

export function sessionModelIdentity(sessionKey: string, raw: Record<string, unknown>, defaults: Record<string, unknown>): SessionModelIdentity {
  const runtime = isRecord(raw.agentRuntime) ? raw.agentRuntime : undefined;
  const runtimeId = stringAt(runtime ?? {}, ['id']);
  if (isAcpSessionRow(sessionKey, raw, runtimeId)) return acpSessionIdentity(raw, runtimeId);
  const defaultRuntime = isRecord(defaults.agentRuntime) ? defaults.agentRuntime : {};
  return compact({
    modelProvider: stringAt(raw, ['modelProvider']) || stringAt(defaults, ['modelProvider']),
    model: stringAt(raw, ['model']) || stringAt(defaults, ['model']),
    agentRuntime: stringAt(runtime ?? defaultRuntime, ['id']),
    thinkingLevel: stringAt(raw, ['thinkingLevel']) || stringAt(defaults, ['thinkingDefault']),
    contextTokens: numberAt(raw, ['contextTokens']) || numberAt(defaults, ['contextTokens']),
  });
}

function isAcpSessionRow(sessionKey: string, raw: Record<string, unknown>, runtimeId: string) {
  if (isAcpBackendRuntime(runtimeId) || raw.acpRuntime === true) return true;
  return stringAt(raw, ['classification']).trim().toLocaleLowerCase() === 'acp' || ACP_SESSION_KEY.test(sessionKey.trim());
}

/**
 * Only the row's own facts: Gateway defaults describe the agent's model, not
 * the harness. An ACP row without ACP meta gets a runtime derived from the
 * inherited parent model (`codex`, `claude-cli`), so the runtime is the
 * generic ACP backend unless the row names a non-inherited harness model and
 * a runtime that is that harness's.
 *
 * Wire limitation: a parent with no stored override inherits the agent's
 * configured default, which 12.7 reports without `modelOverrideSource`. If
 * that default is itself `acp-…/…`, it is indistinguishable from a projected
 * harness model and is shown, even when the child runs another harness.
 */
function acpSessionIdentity(raw: Record<string, unknown>, runtimeId: string): SessionModelIdentity {
  const provider = stringAt(raw, ['modelProvider']).trim();
  const model = stringAt(raw, ['model']).trim();
  const harnessModel = ACP_HARNESS_PROVIDER.test(provider) && model !== '' && raw.modelOverrideSource !== 'inherited';
  const harnessRuntime = harnessModel && ACP_HARNESS_PROVIDER.test(runtimeId);
  return compact({
    agentRuntime: isAcpBackendRuntime(runtimeId) || harnessRuntime ? runtimeId : ACP_BACKEND_RUNTIME,
    thinkingLevel: stringAt(raw, ['thinkingLevel']),
    ...(harnessModel ? { modelProvider: provider, model, contextTokens: numberAt(raw, ['contextTokens']) } : {}),
  });
}

/** The runtime a reader sees: the ACP harness provider when known, else `ACP` for the generic backend. */
export function agentRuntimeLabel(project: { agentRuntime?: string; modelProvider?: string } | undefined) {
  if (!isAcpBackendRuntime(project?.agentRuntime)) return project?.agentRuntime ?? '';
  return project?.modelProvider && ACP_HARNESS_PROVIDER.test(project.modelProvider) ? project.modelProvider : ACP_RUNTIME_LABEL;
}

function compact(identity: SessionModelIdentity): SessionModelIdentity {
  return Object.fromEntries(Object.entries(identity).filter(([, value]) => value !== '' && value !== 0 && value !== undefined)) as SessionModelIdentity;
}

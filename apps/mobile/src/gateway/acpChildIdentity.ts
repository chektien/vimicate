import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { isAcpBackendRuntime } from '../workspace/acpSessionIdentity';
import type { GatewayRequestFailure } from './gatewayRequestDelivery';

/**
 * A spawned ACP child's harness identity, from the Vimicate plugin's
 * `vimicate.acp.identity`. The Gateway projects such a child with its parent's
 * model, so the app shows a generic "ACP" for it. The plugin resolves the
 * harness and the model it ran from the child's own ACP metadata and acpx run
 * record, and answers only when those agree. With an answer the child reads
 * exactly like a thread switched to that model with `:model`: the same header,
 * runtime label and quota. Without one, or from an older plugin that lacks the
 * method, it stays "ACP". The inherited parent model is never shown either way.
 */
export const ACP_IDENTITY_METHOD = 'vimicate.acp.identity';
export type AcpChildIdentity = { sessionId: string; modelProvider: string; model: string; agentRuntime: string; thinkingLevel?: string };
/** `resolved` and `unresolved` are the plugin's answer for one generation; `unsupported` is an older
 * plugin; `failed` (transport, timeout, a reply for another generation) is retried on the next trigger. */
export type AcpIdentityRead = { kind: 'resolved'; identity: AcpChildIdentity } | { kind: 'unresolved' } | { kind: 'unsupported' } | { kind: 'failed' };
type Request = (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;

const ACP_CHILD_KEY = /^agent:[A-Za-z0-9_-]+:acp:[A-Za-z0-9_-]{1,128}$/;
const PROVIDER = /^acp-[a-z0-9][a-z0-9-]{0,31}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const THINKING = /^(?:off|minimal|low|medium|high|xhigh|max)$/;

/** A spawned ACP child of a known generation whose row names no harness model: the only threads the plugin is asked about. */
export function needsAcpChildIdentity(project: WorkspaceProject | undefined): project is WorkspaceProject & { sessionId: string } {
  return Boolean(project?.sessionId && ACP_CHILD_KEY.test(project.sessionKey) && isAcpBackendRuntime(project.agentRuntime) && !project.model);
}

/** An older plugin answers this way; it simply has no ACP identity. */
export function acpIdentityUnsupported(error: unknown) {
  return error instanceof Error && (error as GatewayRequestFailure).gatewayCode === 'INVALID_REQUEST'
    && error.message.includes(`unknown method: ${ACP_IDENTITY_METHOD}`);
}

export async function readAcpChildIdentity(request: Request, sessionKey: string, sessionId: string): Promise<AcpIdentityRead> {
  let payload: unknown;
  try { payload = await request(ACP_IDENTITY_METHOD, { sessionKey }, 5000); } catch (error) {
    return acpIdentityUnsupported(error) ? { kind: 'unsupported' } : { kind: 'failed' };
  }
  return parseAcpIdentity(payload, sessionKey, sessionId);
}

/** Exact checks only: an identity must name an `acp-…` provider that is also its runtime, and its `:model` form. */
export function parseAcpIdentity(payload: unknown, sessionKey: string, sessionId: string): AcpIdentityRead {
  if (!record(payload) || payload.schemaVersion !== 1 || payload.sessionKey !== sessionKey) return { kind: 'unresolved' };
  if (payload.identity === undefined) return { kind: 'unresolved' };
  // An identity for another generation of this route belongs to a row the app has not seen yet.
  if (payload.sessionId !== sessionId) return { kind: 'failed' };
  const identity = payload.identity;
  if (!record(identity)) return { kind: 'unresolved' };
  const { provider, model, modelRef, runtime, thinking } = identity;
  if (typeof provider !== 'string' || !PROVIDER.test(provider) || typeof model !== 'string' || !MODEL.test(model)
    || modelRef !== `${provider}/${model}` || runtime !== provider || (thinking !== undefined && (typeof thinking !== 'string' || !THINKING.test(thinking)))) return { kind: 'unresolved' };
  return { kind: 'resolved', identity: { sessionId, modelProvider: provider, model, agentRuntime: provider, ...(thinking ? { thinkingLevel: thinking } : {}) } };
}

/** The project as a `:model`-switched thread on that harness would read, for the identity's own generation only. */
export function withAcpChildIdentity(project: WorkspaceProject, identity: AcpChildIdentity | null | undefined): WorkspaceProject {
  if (!identity || !needsAcpChildIdentity(project) || project.sessionId !== identity.sessionId) return project;
  const { sessionId: _generation, ...fields } = identity;
  return { ...project, ...fields };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

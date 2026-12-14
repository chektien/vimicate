/**
 * The bound thread's work route from `vimicate.talk.route.read`. The plugin's
 * `before_model_resolve` guard, or the Gateway's own Talk route, applies the
 * same decision, so the app names what will really happen to a spoken request,
 * and starts a call only when the route is enforced for this exact thread
 * generation. On a stock OpenClaw route nothing refuses a consult the thread
 * cannot take, so the plugin reports that thread's reason as inactive
 * enforcement and the call does not start.
 */
export type VoiceDelegationReason = 'runtime-unsupported' | 'acp-session' | 'auth-profile-pinned' | 'model-selection-locked' | 'unresolved';
export type VoiceEnforcementReason = 'hook-grant-missing' | 'hook-not-registered' | 'runtime-unavailable' | 'model-selection-locked' | 'acp-session'
  | 'unresolved' | 'unknown';

export type VoiceRouteRead =
  | { kind: 'found'; sessionId: string; provider: string | null; model: string | null; runtime: string | null;
    delegation: { available: true } | { available: false; reason: VoiceDelegationReason };
    enforcement: { active: true } | { active: false; reason: VoiceEnforcementReason } }
  | { kind: 'missing' }
  | { kind: 'unsupported' };

const DELEGATION_REASONS: readonly VoiceDelegationReason[] = ['runtime-unsupported', 'acp-session', 'auth-profile-pinned', 'model-selection-locked', 'unresolved'];
const ENFORCEMENT_REASONS: readonly VoiceEnforcementReason[] = ['hook-grant-missing', 'hook-not-registered', 'runtime-unavailable', 'model-selection-locked',
  'acp-session', 'unresolved'];
const name = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 128 ? value : null;
const record = (value: unknown) => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Validates an untrusted route read for `sessionKey`. A plugin without the v2 contract is `unsupported`. */
export function parseVoiceRouteRead(payload: unknown, sessionKey: string): VoiceRouteRead {
  const raw = record(payload);
  if (raw.sessionKey !== sessionKey) return { kind: 'unsupported' };
  if (raw.found === false) return { kind: 'missing' };
  const sessionId = name(raw.sessionId);
  if (raw.found !== true || raw.contract !== 'talk-consult-route-v2' || !sessionId) return { kind: 'unsupported' };
  const delegation = record(raw.delegation), enforcement = record(raw.enforcement);
  const provider = name(raw.provider), model = name(raw.model), runtime = name(raw.runtime);
  const delegationReason = DELEGATION_REASONS.find(reason => reason === delegation.reason) ?? 'unresolved';
  const enforcementReason = ENFORCEMENT_REASONS.find(reason => reason === enforcement.reason) ?? 'unknown';
  return {
    kind: 'found', sessionId, provider, model, runtime,
    delegation: delegation.available === true && provider && model && runtime ? { available: true } : { available: false, reason: delegationReason },
    enforcement: enforcement.active === true ? { active: true } : { active: false, reason: enforcementReason },
  };
}

export type VoiceStartDecision = { allowed: true; delegates: boolean; workLine: string } | { allowed: false; message: string };

const BLOCKED = "This Gateway can't keep voice work on the thread's model yet";
// The thread, not the Gateway, is why an ACP-bound call is refused.
const ACP_REFUSAL = "Live Voice can't start in this thread because it runs on an external ACP agent, which Live Voice does not hand work to. Type requests in the thread instead.";
const ENFORCEMENT_CAUSE: Record<Exclude<VoiceEnforcementReason, 'acp-session'>, string> = {
  'hook-grant-missing': "the Vimicate plugin's conversation hook grant (hooks.allowConversationAccess) is off",
  'hook-not-registered': "the Vimicate plugin's route hook isn't registered",
  'runtime-unavailable': "the Vimicate plugin can't verify this OpenClaw version",
  'model-selection-locked': "this thread's model selection is locked, so the Vimicate plugin can't confirm where voice work would run",
  unresolved: "the Vimicate plugin couldn't confirm this thread's model",
  unknown: 'it reported no reason',
};

/** Whether a call may start for this thread generation, and what the call bar says about work. */
export function voiceStartDecision(read: VoiceRouteRead, expectedSessionId?: string): VoiceStartDecision {
  if (read.kind === 'unsupported') return { allowed: false, message: `${BLOCKED}: its Vimicate plugin doesn't report the voice route. Update the plugin.` };
  if (read.kind === 'missing') return { allowed: false, message: 'Live Voice could not find this thread on the Gateway.' };
  if (expectedSessionId && read.sessionId !== expectedSessionId) return { allowed: false, message: 'This thread just changed. Try Live Voice again.' };
  if (!read.enforcement.active) {
    return { allowed: false, message: read.enforcement.reason === 'acp-session' ? ACP_REFUSAL : `${BLOCKED}: ${ENFORCEMENT_CAUSE[read.enforcement.reason]}.` };
  }
  const route = read.model && read.runtime ? `${read.model} through ${read.runtime}` : null;
  if (read.delegation.available) return { allowed: true, delegates: true, workLine: `Work runs on ${read.model} · ${read.provider} (${read.runtime}).` };
  switch (read.delegation.reason) {
    case 'runtime-unsupported': return { allowed: true, delegates: false, workLine: `Requests won't run: this thread uses ${route ?? 'a runtime'} that Live Voice can't hand work to yet. Talk only.` };
    case 'acp-session': return { allowed: true, delegates: false, workLine: "Requests won't run: this thread runs on an external ACP agent. Talk only." };
    case 'auth-profile-pinned': return { allowed: true, delegates: false, workLine: `Requests won't run: this thread pins an auth profile${route ? ` for ${route}` : ''}, which Live Voice can't carry yet. Talk only.` };
    case 'model-selection-locked': return { allowed: true, delegates: false, workLine: "Requests won't run: this thread's model selection is locked. Talk only." };
    case 'unresolved': return { allowed: true, delegates: false, workLine: "Requests won't run: the Gateway couldn't confirm this thread's model. Talk only." };
  }
}

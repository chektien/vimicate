import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
import { isHiddenSessionError } from './session-run-truth-dispatch.mjs';

/**
 * Read-only per-session billing selection. OpenClaw keeps a session's pinned
 * auth profile in its entry (`authProfileOverride`), but no public RPC returns
 * it. For each requested session this reports the pinned profile id and
 * whether the user pinned it or the runtime bound it automatically.
 *
 * Native `sessions.describe` decides visibility for the original caller, as
 * `vimicate.runs.read` does, and the entry must belong to the described
 * generation. Hidden, missing and replaced sessions answer identically. The
 * request names its sessions `routes`, not a Gateway-recognized session field,
 * so the per-key describe check is the only visibility decision and cannot be
 * preempted by a whole-request rejection that would distinguish existence.
 * It never writes, and reveals nothing about credentials beyond the profile id.
 */
export const SESSION_BILLING_METHOD = 'vimicate.billing.read';
const MAX_SESSION_KEYS = 50;
const ROUTE = /^agent:([A-Za-z0-9_-]+):.+$/u;

function invalid(respond) {
  respond(false, undefined, { code: 'INVALID_REQUEST', message: `Up to ${MAX_SESSION_KEYS} canonical session routes are required.` });
}

/** OpenClaw's provenance rule: an explicit source wins; a compaction counter marks an automatic binding. */
export function sessionAuthProfileSource(entry) {
  const profileId = typeof entry?.authProfileOverride === 'string' ? entry.authProfileOverride.trim() : '';
  if (!profileId) return undefined;
  const source = typeof entry.authProfileOverrideSource === 'string' && entry.authProfileOverrideSource
    ? entry.authProfileOverrideSource
    : typeof entry.authProfileOverrideCompactionCount === 'number' ? 'auto' : 'user';
  return { authProfileId: profileId, authProfileSource: source === 'user-link' ? 'user' : source };
}

/** The session native describe shows this caller, or null when hidden or missing.
 * Operational failures (UNAVAILABLE and the like) fail the call rather than
 * reading as "not found". */
async function visibleSession(describe, options, key) {
  let session = null;
  let failure;
  await describe({ ...options, params: { key }, respond: (ok, payload, error) => {
    if (ok) {
      if (payload?.session === null) return;
      if (payload?.session?.key === key) session = payload.session;
      else failure = new Error('Malformed session description.');
    } else if (!isHiddenSessionError(error) && error?.code !== 'NOT_FOUND') failure = new Error(error?.message || 'Session description unavailable.');
  } });
  if (failure) throw failure;
  return session;
}

export function createSessionBillingReader({ describe, getSessionEntry }) {
  return async options => {
    const { params, respond, signal } = options;
    const keys = params?.routes;
    if (!params || Object.keys(params).some(name => name !== 'routes') || !Array.isArray(keys) || keys.length === 0 || keys.length > MAX_SESSION_KEYS
      || !keys.every(key => typeof key === 'string' && key.length <= 1024 && !/[\r\n]/u.test(key) && ROUTE.test(key))) { invalid(respond); return; }
    const sessions = [];
    for (const sessionKey of new Set(keys)) {
      signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
      const session = await visibleSession(describe, options, sessionKey);
      const generation = typeof session?.sessionId === 'string' && session.sessionId ? session.sessionId : '';
      // A pin belongs to one concrete generation; without one there is nothing to attribute it to.
      const entry = generation ? await getSessionEntry({ agentId: ROUTE.exec(sessionKey)[1], sessionKey }) : undefined;
      signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
      if (!entry || entry.sessionId !== generation) { sessions.push({ sessionKey, found: false }); continue; }
      sessions.push({ sessionKey, found: true, sessionId: generation, ...sessionAuthProfileSource(entry) });
    }
    respond(true, { sessions }, undefined);
  };
}

export function registerSessionBilling(api, { packageRoot }) {
  let pending;
  api.registerGatewayMethod(SESSION_BILLING_METHOD, async options => {
    try {
      pending ??= loadSessionRunTruthRuntime(packageRoot).then(({ describe }) => createSessionBillingReader({
        describe, getSessionEntry: params => api.runtime.agent.session.getSessionEntryAsync(params) }))
        // A failed load is retried on the next call instead of being cached.
        .catch(error => { pending = undefined; throw error; });
      await (await pending)(options);
    } catch (error) {
      options.respond(false, undefined, { code: 'UNAVAILABLE', message: error instanceof Error ? error.message : 'Session billing unavailable.' });
    }
  }, { scope: 'operator.read' });
}

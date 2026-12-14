import { loadTalkConsultRuntime } from './talk-consult-runtime.mjs';
import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
import { visibleSession } from './session-billing.mjs';

/**
 * Talk consult route guard. On 2026.11.7 a Live Voice (Talk) consult runs the
 * embedded runner with no provider, model or session runtime, so delegated
 * voice work would run on the agent default instead of the thread's own
 * selection. `before_model_resolve` is the single enforcement point:
 *
 * - Admitted (the thread's effective runtime is the embedded `openclaw`, not
 *   ACP, no auth profile pinned, model selection not locked, the run's
 *   generation is the entry's current one): always override to the thread's
 *   own provider and model with `fallbacksOverride: []`, even when equal, so
 *   no configured fallback can move the work elsewhere.
 * - Anything else, including an unaudited runtime, a load failure, missing
 *   context or a thrown error: override to the reserved unresolvable route
 *   `vimicate-live-voice/blocked-<reason>`, also with no fallback.
 *
 * Why this point, from the installed 2026.11.7 dist:
 * - The consult's embedded run carries no `trigger`, so claiming hooks never
 *   see it; `before_model_resolve` is the hook with run identity on this path
 *   (`setup-CJtsRiS_.mjs:115-149`, `resolveHookModelSelection`).
 * - Hooks run highest `priority` first and the first defined provider, model
 *   and fallback list win (`hooks-DLNfEDTL.mjs:565-566`, `:1078-1082`). The
 *   guard registers with the largest safe priority. A plugin registering the
 *   same priority earlier, or a higher one, would still win the merge.
 * - The hook is fail-open: a throw is logged and the run keeps its default
 *   model (`hooks-DLNfEDTL.mjs:593`, `setup-CJtsRiS_.mjs:134-136`). The
 *   handler therefore never throws, and the pinned runtime loads at service
 *   start so the first consult is not slow. No hook timeout applies unless an
 *   operator configures `hooks.timeoutMs`; a timeout would also fail open.
 * - Hooks are skipped when the run's model selection is locked
 *   (`setup-CJtsRiS_.mjs:120`), and a session-pinned native harness, which
 *   exists only with that lock (`agent-harness-session-key-BRYGtzM6.mjs:38`),
 *   replaces the model after the hook (`embedded-agent-CDQuFfSR.mjs:5695-5701`).
 *   Such threads are reported as not enforceable.
 * - A reserved route fails in model resolution against local catalogs, before
 *   any transport or provider call. Harness selection before it is local and
 *   returns early for an unowned provider (`runtime-plugin-eaRHf_HM.mjs:104`);
 *   then `resolveTieredModel` finds no
 *   model and the run throws `FailoverError("Unknown model:
 *   vimicate-live-voice/blocked-<reason>", reason "model_not_found")`
 *   (`embedded-agent-CDQuFfSR.mjs:5779-5805`); the empty fallback list is
 *   applied at `setup-CJtsRiS_.mjs:147`, so
 *   nothing else is tried. The relay then receives a generic consult failure;
 *   no supported hook on this path returns custom speakable text without a
 *   model call, so the app states the accurate reason.
 *
 * The round-1 `before_agent_run` gate is removed. It ran only after model
 * resolution and could only refuse, while the reserved route refuses earlier
 * with no provider call, so one enforcement point keeps the policy
 * single-sourced. (Review disputed whether the 2026.11.7 gate context carries
 * the run id; `attempt-BeInIVQk.mjs:1392` and `:1433` suggest it does, but the
 * design no longer depends on it.)
 * `vimicate.talk.route.read` reports the same decision and whether
 * enforcement is active for the thread.
 *
 * A core that owns the consult route itself (exact audited bytes, see
 * `TALK_CONSULT_CORE_ROUTE_PROFILES`) runs the consult as the thread's own turn on
 * every runtime, including its auth profile and fallbacks, refuses ACP threads and
 * still refuses model-selection-locked threads. There the guard never overrides a
 * consult, and the read reports that core's policy with enforcement
 * `core-session-route`. A load failure still blocks: the core is then unknown.
 *
 * A release whose profile sets `coreRouteRequired` (2026.11.11) admits Live Voice
 * only on its exact core-route owners or, from 2026.12.7, on a stock session route.
 * Otherwise every consult gets the reserved route, the read reports delegation
 * `core-route-unverified` and enforcement `runtime-unavailable`, and
 * `hooks.allowConversationAccess` is neither needed nor honoured. The hook path above
 * was audited on 11.7 only.
 *
 * A stock session route (`TALK_CONSULT_STOCK_ROUTE_PROFILES`, a listed version whose
 * route owner keeps the shape of openclaw#199379) already runs the consult as the
 * thread's own turn, with its auth profile and fallbacks, so the guard never overrides
 * there either. For an ACP-bound, model-selection-locked or unresolved thread on a
 * stock route, the read reports enforcement inactive with the delegation reason, and
 * the app refuses the whole call. An ACP-bound thread reports `acp-session`.
 */
export const TALK_ROUTE_METHOD = 'vimicate.talk.route.read';
export const TALK_ROUTE_CONTRACT = 'talk-consult-route-v2';
export const TALK_CONSULT_RUN_ID = /^talk-realtime-(?:relay-)?consult-/u;
export const TALK_CONSULT_HOOK_PRIORITY = Number.MAX_SAFE_INTEGER;
export const RESERVED_PROVIDER = 'vimicate-live-voice';
const PLUGIN_ID = 'vimicate-history-family';
const EMBEDDED_RUNTIME = 'openclaw';
const ROUTE = /^agent:([A-Za-z0-9_-]+):.+$/u;

export function isTalkConsultRun(runId) {
  return typeof runId === 'string' && TALK_CONSULT_RUN_ID.test(runId);
}

const nonEmpty = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256;

/**
 * Pure route policy. `selection` is the thread's route as `sessions.describe`
 * reports it (`{ provider, model, runtime, acp? }`); `entry` is the current
 * session entry. Reasons: unresolved, runtime-unsupported, auth-profile-pinned,
 * model-selection-locked.
 */
export function talkConsultRoute(selection, entry) {
  if (!selection || !nonEmpty(selection.provider) || !nonEmpty(selection.model) || !nonEmpty(selection.runtime)) {
    return { delegation: { available: false, reason: 'unresolved' } };
  }
  const route = { provider: selection.provider, model: selection.model, runtime: selection.runtime };
  if (entry?.modelSelectionLocked === true) return { ...route, delegation: { available: false, reason: 'model-selection-locked' } };
  if (selection.acp === true || selection.runtime !== EMBEDDED_RUNTIME) return { ...route, delegation: { available: false, reason: 'runtime-unsupported' } };
  // Stock Talk passes no auth profile, so any pin (user, auto or linked) would be bypassed.
  if (typeof entry?.authProfileOverride === 'string' && entry.authProfileOverride.trim()) {
    return { ...route, delegation: { available: false, reason: 'auth-profile-pinned' } };
  }
  return { ...route, delegation: { available: true } };
}

/** Route policy of a core that owns the consult route (see `talkConsultRoute`). */
export function talkConsultCoreRoute(selection, entry) {
  if (!selection || !nonEmpty(selection.provider) || !nonEmpty(selection.model) || !nonEmpty(selection.runtime)) {
    return { delegation: { available: false, reason: 'unresolved' } };
  }
  const route = { provider: selection.provider, model: selection.model, runtime: selection.runtime };
  if (entry?.modelSelectionLocked === true) return { ...route, delegation: { available: false, reason: 'model-selection-locked' } };
  // The core does not run a Talk consult on an ACP-bound thread.
  if (selection.acp === true) return { ...route, delegation: { available: false, reason: 'runtime-unsupported' } };
  return { ...route, delegation: { available: true } };
}

/** Route policy of a stock session route (see `talkConsultRoute` and the header). */
export function talkConsultStockRoute(selection, entry) {
  const route = talkConsultCoreRoute(selection, entry);
  // On a stock session route the plugin reports an ACP-bound thread as `acp-session`, and the app refuses the call.
  return selection?.acp === true && route.delegation.reason === 'runtime-unsupported'
    ? { ...route, delegation: { available: false, reason: 'acp-session' } } : route;
}

/** The reserved route every non-admitted consult resolves to. */
export function blockedTalkConsultOverride(reason = 'unresolved') {
  return { providerOverride: RESERVED_PROVIDER, modelOverride: `blocked-${reason}`, fallbacksOverride: [] };
}

/** `before_model_resolve` result for a Talk consult run. Always explicit. */
export function talkConsultModelOverride(route) {
  return route?.delegation?.available
    ? { providerOverride: route.provider, modelOverride: route.model, fallbacksOverride: [] }
    : blockedTalkConsultOverride(route?.delegation?.reason);
}

function grantConfigured(cfg) {
  return cfg?.plugins?.entries?.[PLUGIN_ID]?.hooks?.allowConversationAccess === true;
}

/**
 * Hook and method owner. `loadRuntime` and `loadDescribe` are injectable for
 * tests. A failed runtime load is retried on the next call, never cached, and
 * meanwhile every Talk consult gets the reserved route.
 */
export function registerTalkConsultRoute(api, { packageRoot, loadRuntime = () => loadTalkConsultRuntime(packageRoot),
  loadDescribe = () => loadSessionRunTruthRuntime(packageRoot).then(runtime => runtime.describe) } = {}) {
  let runtime;
  let runtimeFailure;
  let coreSessionRoute = false;
  let stockSessionRoute = false;
  let coreRouteRequired = false;
  const runtimeReady = () => (runtime ??= loadRuntime().then(loaded => {
    runtimeFailure = undefined;
    coreSessionRoute = loaded?.coreSessionRoute === true;
    stockSessionRoute = loaded?.stockSessionRoute === true;
    coreRouteRequired = loaded?.coreRouteRequired === true;
    return loaded;
  }, error => {
    runtime = undefined;
    runtimeFailure = error instanceof Error ? error.message : String(error);
    throw error;
  }));
  const warn = error => api.logger?.warn?.(`vimicate talk consult route unavailable: ${error instanceof Error ? error.message : String(error)}`);

  /** Never throws. `sessionId` is the concrete generation the caller holds. */
  async function resolveRoute({ agentId, sessionKey, sessionId }) {
    try {
      if (!nonEmpty(agentId) || !nonEmpty(sessionKey) || ROUTE.exec(sessionKey)?.[1] !== agentId || !nonEmpty(sessionId)) {
        return { ...talkConsultRoute(undefined), entry: undefined };
      }
      const loaded = await runtimeReady();
      const entry = await api.runtime.agent.session.getSessionEntryAsync({ agentId, sessionKey });
      // The route belongs to one concrete generation; a missing or replaced entry has none.
      if (!entry || entry.sessionId !== sessionId) return { ...talkConsultRoute(undefined), entry };
      const cfg = api.runtime.config.current();
      // A child inheriting its parent's model reads the parent entry, as sessions.describe does.
      const readEntry = key => api.runtime.agent.session.getSessionEntryAsync({ agentId: ROUTE.exec(key)?.[1] ?? agentId, sessionKey: key });
      if (loaded.coreSessionRoute !== true && loaded.stockSessionRoute === true) {
        return { ...talkConsultStockRoute(await loaded.resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry }), entry), entry };
      }
      if (loaded.coreRouteRequired === true && loaded.coreSessionRoute !== true) {
        const selection = await loaded.resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry });
        const route = talkConsultRoute(selection, entry);
        return { ...route, delegation: { available: false, reason: 'core-route-unverified' }, entry };
      }
      const policy = loaded.coreSessionRoute === true ? talkConsultCoreRoute : talkConsultRoute;
      return { ...policy(await loaded.resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry }), entry), entry };
    } catch (error) {
      warn(error);
      return { ...talkConsultRoute(undefined), entry: undefined };
    }
  }

  async function onModelResolve(_event, ctx) {
    try {
      if (!isTalkConsultRun(ctx?.runId)) return undefined;
      // A core or stock session route runs the thread's own turn; overriding would drop its fallbacks.
      const loaded = await runtimeReady();
      if (loaded?.coreSessionRoute === true || loaded?.stockSessionRoute === true) return undefined;
      // This release's hook path is unaudited: refuse before reading the thread.
      if (loaded?.coreRouteRequired === true) return blockedTalkConsultOverride('core-route-unverified');
      return talkConsultModelOverride(await resolveRoute(ctx));
    } catch (error) {
      // The hook fails open in OpenClaw; this handler must never throw for a consult.
      warn(error);
      return isTalkConsultRun(ctx?.runId) ? blockedTalkConsultOverride() : undefined;
    }
  }

  let hookRegistered = false;
  try {
    api.on('before_model_resolve', onModelResolve, { priority: TALK_CONSULT_HOOK_PRIORITY });
    hookRegistered = true;
  } catch (error) { warn(error); }

  // Load the pinned runtime before the first consult needs it.
  api.registerService?.({ id: 'vimicate-talk-consult-route', start: () => runtimeReady().catch(warn), stop() {} });

  function enforcement(route) {
    const entry = route?.entry;
    if (runtimeFailure === undefined && coreSessionRoute) return { active: true, reason: 'core-session-route' };
    // On a stock route the app refuses the whole call for a non-admitted thread, not just its consults.
    if (runtimeFailure === undefined && stockSessionRoute) {
      return route?.delegation?.available === true ? { active: true, reason: 'stock-session-route' }
        : { active: false, reason: route?.delegation?.reason ?? 'unresolved' };
    }
    // Stock or mixed owners on a release that needs its core route: the plugin cannot verify it.
    if (runtimeFailure === undefined && coreRouteRequired) return { active: false, reason: 'runtime-unavailable' };
    if (!hookRegistered) return { active: false, reason: 'hook-not-registered' };
    if (!grantConfigured(api.runtime.config.current())) return { active: false, reason: 'hook-grant-missing' };
    if (runtimeFailure !== undefined) return { active: false, reason: 'runtime-unavailable' };
    if (entry?.modelSelectionLocked === true) return { active: false, reason: 'model-selection-locked' };
    return { active: true };
  }

  let describePending;
  api.registerGatewayMethod(TALK_ROUTE_METHOD, async options => {
    const { params, respond } = options;
    const sessionKey = params?.sessionKey;
    if (!params || Object.keys(params).some(name => name !== 'sessionKey') || typeof sessionKey !== 'string'
      || sessionKey.length > 1024 || /[\r\n]/u.test(sessionKey) || !ROUTE.test(sessionKey)) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: 'One canonical session route is required.' });
      return;
    }
    try {
      describePending ??= loadDescribe().catch(error => { describePending = undefined; throw error; });
      const session = await visibleSession(await describePending, options, sessionKey);
      options.signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
      if (!session || !nonEmpty(session.sessionId)) { respond(true, { sessionKey, found: false }, undefined); return; }
      const route = await resolveRoute({ agentId: ROUTE.exec(sessionKey)[1], sessionKey, sessionId: session.sessionId });
      respond(true, { sessionKey, found: true, sessionId: session.sessionId, contract: TALK_ROUTE_CONTRACT,
        ...(route.provider ? { provider: route.provider, model: route.model, runtime: route.runtime } : {}),
        delegation: route.delegation, enforcement: enforcement(route) }, undefined);
    } catch (error) {
      respond(false, undefined, { code: 'UNAVAILABLE', message: error instanceof Error ? error.message : 'Talk route unavailable.' });
    }
  }, { scope: 'operator.read' });

  return { resolveRoute, onModelResolve };
}

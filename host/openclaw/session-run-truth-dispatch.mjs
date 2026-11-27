import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NOVEMBER_7_DISPATCH_PINS } from './session-run-truth-profiles-november7.mjs';

/**
 * From 2026.11.5 (#175837) plugin RPC handlers no longer see the native run
 * registries: reading `context.chatAbortControllers` throws, and the session
 * controller has no public read port. Supported composition is
 * `dispatchGatewayMethod`, which runs an existing Gateway method as the
 * current client with its own scopes (manifest contract
 * `gatewayMethodDispatch: ["authenticated-request"]`). Native
 * `sessions.describe` then decides visibility and publishes the exact active
 * run set (`activeRunIds`). The dispatch owners are pinned so a changed
 * runtime refuses instead of guessing.
 */
export const DISPATCH_PROFILES = {
  '2026.11.6': {
    pins: {
      'plugin-sdk/gateway-method-runtime.js': 'eaf54f965fb52690dd374cc243d07f93311a751058ef69b5a98031cf4e5948b7',
      'gateway-method-runtime-D1CJ_twa.mjs': '72ff0a67d3ffca79160b813e5f5c72b95f0535b9daa1ed7a29829ae4a81f8370',
      'server-plugin-in-process-dispatch-BkOfPo0F.mjs': '5b3000a3d71f4dfa82dfd429c5d3c390a74d84f5a1b25e7151733befb7ea5820',
      'sessions-read-D2gBer2d.mjs': 'cb185d4508faccba986829abe2c49a47653ce41491afa64b64553a4dec80b5ab',
    },
  },
  // 11.7 keeps the 11.6 contract: dispatch disables the synthetic client and requires the
  // scoped caller, and sessions.describe is unchanged. The pins cover every module a
  // dispatched describe executes (see runtime-reach-november7 for the boundary).
  '2026.11.7': { pins: NOVEMBER_7_DISPATCH_PINS },
};

/** Native describe hides a session it will not show this caller with this error. */
export function isHiddenSessionError(error) {
  return error?.code === 'INVALID_REQUEST' && typeof error.message === 'string' && /^(?:Incognito session|Session) ".*" was not found\.$/u.test(error.message);
}

/**
 * A describe reply is either an explicit `{ session: null }` or a row whose
 * fields have the native types. Anything else is malformed and never forwarded.
 */
export function validDescribePayload(payload, key) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Object.hasOwn(payload, 'session')) return false;
  const session = payload.session;
  if (session === null) return true;
  if (!session || typeof session !== 'object' || session.key !== key) return false;
  if (session.sessionId !== undefined && typeof session.sessionId !== 'string') return false;
  if (session.hasActiveRun !== undefined && typeof session.hasActiveRun !== 'boolean') return false;
  if (session.status !== undefined && typeof session.status !== 'string') return false;
  const ids = session.activeRunIds;
  return ids === undefined || ids === null || (Array.isArray(ids) && ids.every(id => typeof id === 'string' && id.length > 0));
}

/** A `sessions.describe` handler-shaped function backed by authorized dispatch. */
export async function loadDispatchDescribe(root, version) {
  const profile = DISPATCH_PROFILES[version];
  for (const [name, hash] of Object.entries(profile.pins)) {
    const bytes = await fs.readFile(path.join(root, 'dist', name));
    if (![hash].flat().includes(crypto.createHash('sha256').update(bytes).digest('hex'))) throw new Error(`Active-run identity runtime integrity mismatch: ${name}`);
  }
  // Load from the package identity so the request-scope store is the host's own.
  const { dispatchGatewayMethod } = createRequire(path.join(root, 'package.json'))(path.join(root, 'dist', 'plugin-sdk/gateway-method-runtime.js'));
  if (typeof dispatchGatewayMethod !== 'function') throw new Error('Active-run identity read ports unavailable.');
  return async ({ params, respond, signal, hasCurrentClientAuthority }) => {
    const result = await dispatchGatewayMethod('sessions.describe', { key: params.key });
    signal?.throwIfAborted();
    if (hasCurrentClientAuthority && !hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
    if (result?.ok === true) {
      if (!validDescribePayload(result.payload, params.key)) { respond(false, undefined, { code: 'UNAVAILABLE', message: 'Malformed session description.' }); return; }
      respond(true, result.payload, undefined);
    } else respond(false, undefined, result?.error && typeof result.error.code === 'string' ? result.error : { code: 'UNAVAILABLE', message: 'Session description unavailable.' });
  };
}

/**
 * Run truth on 11.5+. Native `activeRunIds` counts queued work and can match a
 * run by route across generations, and no public read port proves which run a
 * control would target. So this never publishes `activeRunId`,
 * `attachedRunId` or a scheduled origin: consumers treat them as unknown and
 * fall back to their unfenced paths. Native activity and status pass through
 * unchanged.
 */
export function createDispatchRunTruthReader({ describe }) {
  return async options => {
    const { params, respond } = options;
    const key = params?.sessionKey;
    if (typeof key !== 'string' || !/^agent:[A-Za-z0-9_-]+:.+$/u.test(key) || key.length > 1024 || /[\r\n]/u.test(key) || Object.keys(params).some(name => name !== 'sessionKey')) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: 'One canonical session route is required.' }); return;
    }
    await describe({ ...options, params: { key }, respond: (ok, payload, error) => {
      options.signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
      if (!ok) { respond(false, undefined, error); return; }
      if (!validDescribePayload(payload, key)) { respond(false, undefined, { code: 'UNAVAILABLE', message: 'Malformed session description.' }); return; }
      if (payload.session === null) { respond(true, { session: null }, undefined); return; }
      const session = payload.session;
      respond(true, { session: { key, ...(session.sessionId?.trim() ? { sessionId: session.sessionId } : {}),
        ...(typeof session.hasActiveRun === 'boolean' ? { hasActiveRun: session.hasActiveRun } : {}),
        ...(typeof session.status === 'string' ? { status: session.status } : {}) } }, undefined);
    } });
  };
}

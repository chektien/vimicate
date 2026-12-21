import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NOVEMBER_7_DISPATCH_PINS } from './session-run-truth-profiles-november7.mjs';
import { HOST_CLOSURE_NOVEMBER_11, verifyPinnedClosure } from './runtime-closure-november11.mjs';
import { HOST_CLOSURE_DECEMBER_3 } from './runtime-closure-december3.mjs';
import { HOST_CLOSURE_DECEMBER_4 } from './runtime-closure-december4.mjs';
import { HOST_CLOSURE_DECEMBER_5 } from './runtime-closure-december5.mjs';
import { HOST_CLOSURE_DECEMBER_6 } from './runtime-closure-december6.mjs';
import { HOST_CLOSURE_DECEMBER_7 } from './runtime-closure-december7.mjs';
import { HOST_CLOSURE_DECEMBER_10 } from './runtime-closure-december10.mjs';
import { HOST_CLOSURE_DECEMBER_11 } from './runtime-closure-december11.mjs';
import { HOST_CLOSURE_DECEMBER_13 } from './runtime-closure-december13.mjs';
import { HOST_CLOSURE_DECEMBER_14 } from './runtime-closure-december14.mjs';
import { HOST_CLOSURE_DECEMBER_15 } from './runtime-closure-december15.mjs';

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
  // 11.11 keeps `dispatchGatewayMethod` byte-for-byte in function and the describe row shape. Every
  // module of the provisional host read closure is verified, which covers dispatch, authorization,
  // visibility, sanitation, worker readers and the row backfill.
  '2026.11.11': { pins: {}, closure: HOST_CLOSURE_NOVEMBER_11 },
  // 12.3 keeps `dispatchGatewayMethod` and the `sessions.describe` handler byte-for-byte apart from
  // chunk names. In-process dispatch now prepares operator run authority instead of capturing it and
  // adds an abort assertion; the caller's scopes still decide visibility. The 12.3 host read closure
  // covers dispatch, authorization, visibility, row materialization and the worker readers.
  '2026.12.3': { pins: {}, closure: HOST_CLOSURE_DECEMBER_3 },
  // 12.4 keeps every top-level function of `sessions-read`, in-process dispatch and the dispatch SDK
  // byte-for-byte apart from chunk names. The 12.4 host read closure covers the same owners as 12.3.
  '2026.12.4': { pins: {}, closure: HOST_CLOSURE_DECEMBER_4 },
  // 12.5 keeps every top-level function of `sessions-read`, in-process dispatch and the dispatch SDK
  // byte-for-byte apart from chunk names. `sessions-read` only renames its import letters. The 12.5 host
  // read closure covers the same owners as 12.4.
  '2026.12.5': { pins: {}, closure: HOST_CLOSURE_DECEMBER_5 },
  // 12.6 keeps every top-level function of in-process dispatch. `dispatchGatewayMethod` only throws a
  // named forbidden error class, and the SDK adds `sendToResolvedSession`, which reads never call. In
  // `sessions-read` only the transcript search changed (metadata-only selection and personal pins).
  // The 12.6 host read closure covers the same owners as 12.5.
  '2026.12.6': { pins: {}, closure: HOST_CLOSURE_DECEMBER_6 },
  // 12.7 keeps in-process dispatch and the dispatch SDK equal to 12.6 apart from chunk names, and
  // `sessions-read` only renames its import letters. The 12.7 host read closure covers the same owners.
  '2026.12.7': { pins: {}, closure: HOST_CLOSURE_DECEMBER_7 },
  // 12.10 keeps in-process dispatch and the dispatch SDK equal to 12.7 apart from chunk names and import order.
  // `sessions-read` adds a missing-worktree recovery to describe, words a describe failure without native
  // subagents differently and reads entry summaries with named fields. Visibility is still the caller's.
  '2026.12.10': { pins: {}, closure: HOST_CLOSURE_DECEMBER_10 },
  // 12.11 keeps the dispatch SDK and `sessions-read` equal to 12.10 apart from chunk names. In-process dispatch
  // only extends the created-input source check to the `wake` method, which reads never call.
  '2026.12.11': { pins: {}, closure: HOST_CLOSURE_DECEMBER_11 },
  // 12.13 keeps the dispatch SDK equal to 12.11 apart from chunk names. In-process dispatch only names a session a
  // mutation did not find, which reads never reach. In `sessions-read` describe is unchanged: `sessions.get` gained input
  // receipts and search errors are worded in one place. Visibility is still the caller's.
  '2026.12.13': { pins: {}, closure: HOST_CLOSURE_DECEMBER_13 },
  // 12.14 keeps the dispatch SDK, in-process dispatch and the describe handler in `sessions-read` equal to 12.13 apart
  // from chunk names and moved code. Visibility is still the caller's, and session membership facts are now read in
  // pages of 128 keys with the same rows.
  '2026.12.14': { pins: {}, closure: HOST_CLOSURE_DECEMBER_14 },
  // 12.15 keeps the dispatch SDK, in-process dispatch and the describe handler in `sessions-read` equal to 12.14 apart
  // from chunk names. The only change in `sessions-read` is detached-archive timing on cold-storage status, which
  // `sessions.describe` does not call. Visibility is still the caller's.
  '2026.12.15': { pins: {}, closure: HOST_CLOSURE_DECEMBER_15 },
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
  if (profile.closure) await verifyPinnedClosure(path.join(root, 'dist'), profile.closure, 'Active-run identity runtime integrity mismatch');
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

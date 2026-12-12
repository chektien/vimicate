import fs from 'node:fs';
import { spawn as spawnChild } from 'node:child_process';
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
export async function visibleSession(describe, options, key) {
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

/**
 * Read-only Antigravity quota. The Gateway's `usage.status` has no Antigravity
 * provider, so this reports what Google's own CLI reports: `agy usage --json`
 * on this host, signed in as the account the `acp-antigravity` runtime uses.
 * The Gemini app's usage page is a separate meter and is not read.
 *
 * Cost is bounded. One run is shared by concurrent callers and its outcome,
 * success or failure, is reused for 30 s from when the run started, so polling
 * clients start at most two runs a minute. The CLI runs without a shell as the
 * leader of its own process group, which is killed on a 6 s deadline, on
 * oversized output and when the service stops. A failure answers `error` with
 * no figures, never older figures as current ones. `observedAt` is this
 * Gateway's clock when the run started, so a reading never claims to be newer
 * than the quota state it may have sampled.
 */
export const ANTIGRAVITY_USAGE_METHOD = 'vimicate.antigravity.usage';
export const ANTIGRAVITY_USAGE_SCHEMA = 1;
export const AGY_PATHS = Object.freeze(['/opt/homebrew/bin/agy', '/usr/local/bin/agy']);
export const AGY_CACHE_MS = 30_000;
export const AGY_TIMEOUT_MS = 6_000;
const AGY_MAX_OUTPUT_BYTES = 256 * 1024;
const AGY_WINDOWS = Object.freeze({ '5h': '5h', weekly: 'Week' });
const WINDOW_ORDER = ['5h', 'Week'];
const GROUP_ID = /^([a-z0-9]+)-(?:5h|weekly)$/u;

/** One quota group per bucket-id prefix (`gemini-5h` → `gemini`); windows are `quotaWindow`-shaped.
 * Buckets of windows this reader does not know are ignored, never a reason to drop their group. */
export function parseAntigravityUsage(stdout) {
  let parsed;
  try { parsed = JSON.parse(String(stdout)); } catch { throw new Error('agy usage returned invalid JSON'); }
  if (parsed?.status !== 'SUCCESS' || parsed?.command?.name !== 'usage' || !Array.isArray(parsed.command.data?.groups)) throw new Error('agy usage returned no quota groups');
  const groups = parsed.command.data.groups.flatMap(group => {
    const buckets = (Array.isArray(group?.buckets) ? group.buckets : [])
      .filter(bucket => typeof bucket?.window === 'string' && Object.hasOwn(AGY_WINDOWS, bucket.window));
    const ids = new Set(buckets.map(bucket => GROUP_ID.exec(typeof bucket.id === 'string' ? bucket.id : '')?.[1]));
    if (ids.size !== 1 || ids.has(undefined)) return [];
    const windows = buckets.flatMap(bucket => {
      const fraction = bucket.remaining_fraction;
      if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return [];
      const resetAt = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : Number.NaN;
      return [{ label: AGY_WINDOWS[bucket.window], percentLeft: Math.round(fraction * 1000) / 10, ...(Number.isFinite(resetAt) ? { resetAt } : {}) }];
    }).sort((a, b) => WINDOW_ORDER.indexOf(a.label) - WINDOW_ORDER.indexOf(b.label));
    const name = typeof group.name === 'string' ? group.name.replace(/[\u0000-\u001f\u007f]/gu, '').trim().slice(0, 80) : '';
    return windows.length ? [{ id: [...ids][0], name, windows }] : [];
  });
  if (!groups.length) throw new Error('agy usage returned no quota groups');
  return groups;
}

/** The first installed CLI of `paths`, or undefined. */
export function findAgy(paths = AGY_PATHS, exists = file => { try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; } }) {
  return paths.find(file => exists(file));
}

/**
 * Runs `agy usage --json`, one process group per run, and owns every group it
 * started until it settles. The group is signalled only while its leader is an
 * unreaped child, which keeps the group id ours: once reaped, the id may be
 * reused by an unrelated group. Output is destroyed on every early finish, so a
 * descendant still holding the pipe after the leader exits is never waited on
 * and meets a closed pipe if it writes.
 */
export function createAgyRunner({ spawn = spawnChild, kill = process.kill.bind(process), schedule = setTimeout, cancel = clearTimeout, locate = findAgy, env = process.env } = {}) {
  const active = new Set();
  function stopGroup(run) {
    if (run.child?.pid && !run.exited) { try { kill(-run.child.pid, 'SIGKILL'); } catch { /* already gone */ } }
    run.child?.stdout?.destroy?.();
  }
  return {
    run() {
      return new Promise((resolve, reject) => {
        const agy = locate();
        if (!agy) { reject(new Error('agy is not installed on this host')); return; }
        const run = { child: undefined, exited: false, settled: false, timer: undefined, bytes: 0, chunks: [] };
        const finish = (error, value, stop = false) => {
          if (run.settled) return;
          run.settled = true; cancel(run.timer); run.chunks.length = 0;
          if (stop) stopGroup(run);
          active.delete(run);
          if (error) reject(error); else resolve(value);
        };
        run.fail = error => finish(error, undefined, true);
        try { run.child = spawn(agy, ['usage', '--json'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env }); }
        catch (error) { finish(error); return; }
        active.add(run);
        run.timer = schedule(() => run.fail(new Error('agy usage timed out')), AGY_TIMEOUT_MS);
        run.timer?.unref?.();
        run.child.stdout?.on('data', chunk => {
          if (run.settled) return;
          run.bytes += chunk.length;
          if (run.bytes > AGY_MAX_OUTPUT_BYTES) { run.fail(new Error('agy usage output too large')); return; }
          run.chunks.push(chunk);
        });
        run.child.once('exit', () => { run.exited = true; });
        run.child.once('error', error => run.fail(error));
        run.child.once('close', (code, signal) => {
          run.exited = true;
          if (run.settled) return;
          const stdout = Buffer.concat(run.chunks).toString('utf8');
          finish(code === 0 ? undefined : new Error(`agy usage exited ${signal ?? code}`), code === 0 ? stdout : undefined);
        });
      });
    },
    dispose() { for (const run of [...active]) run.fail(new Error('agy usage stopped')); },
  };
}

/** Shares one run and reuses its outcome for 30 s from the run's start. Ages use the monotonic
 * clock; `observedAt` is wall time at the start. */
export function createAntigravityUsage({ runner = createAgyRunner(), now = () => performance.now(), wallNow = () => Date.now() } = {}) {
  let cached, pending, disposed = false;
  const failure = error => ({ schemaVersion: ANTIGRAVITY_USAGE_SCHEMA, error: error instanceof Error && error.message ? error.message.slice(0, 200) : 'agy usage failed' });
  return {
    read() {
      if (disposed) return Promise.resolve(failure(new Error('agy usage stopped')));
      const at = now();
      if (cached && at >= cached.at && at - cached.at < AGY_CACHE_MS) return Promise.resolve(cached.value);
      pending ??= (async () => {
        const startedAt = now(), observedAt = wallNow();
        let value;
        try { value = { schemaVersion: ANTIGRAVITY_USAGE_SCHEMA, observedAt, groups: parseAntigravityUsage(await runner.run()) }; }
        catch (error) { value = failure(error); }
        // A run that finished as the service stopped hands out no figures.
        if (disposed) return failure(new Error('agy usage stopped'));
        cached = { at: startedAt, value };
        return value;
      })().finally(() => { pending = undefined; });
      return pending;
    },
    dispose() { disposed = true; cached = undefined; runner.dispose(); },
  };
}

/** The method answers only while its service runs; each start owns a fresh reader and runner. */
export function registerAntigravityUsage(api, { createUsage = () => createAntigravityUsage() } = {}) {
  let usage;
  api.registerGatewayMethod(ANTIGRAVITY_USAGE_METHOD, async ({ params, respond }) => {
    if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params) || Object.keys(params).length)) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: `${ANTIGRAVITY_USAGE_METHOD} takes no parameters.` });
      return;
    }
    if (!usage) { respond(false, undefined, { code: 'UNAVAILABLE', message: 'Antigravity usage is not running.' }); return; }
    respond(true, await usage.read(), undefined);
  }, { scope: 'operator.read' });
  api.registerService({ id: 'vimicate-antigravity-usage',
    start() { usage ??= createUsage(); },
    stop() { const current = usage; usage = undefined; current?.dispose(); } });
}

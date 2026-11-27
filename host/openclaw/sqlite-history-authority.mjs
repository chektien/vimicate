import crypto from 'node:crypto';
import path from 'node:path';
import { setImmediate as yieldToGateway } from 'node:timers/promises';
import { archiveRecordsDigest } from './session-archive-verification.mjs';
import { loadSqliteHistoryRuntime, sqliteHistoryCheck as check, sqliteHistoryRevision } from './sqlite-history-runtime.mjs';
import { readSqliteArchiveEvidence, readSqliteNativeSegments } from './sqlite-history-evidence.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const MAX_BYTES = 32 * 1024 * 1024;
/** The census must finish under the app's 20 s registry timeout. */
export const CENSUS_DEADLINE_MS = 15_000;
/** Read-only scope/evidence port; no session-store writes or JSONL fallback. */
export function createSqliteHistoryAuthority({ stateDir, env, native }) {
  check(typeof stateDir === 'string' && path.isAbsolute(stateDir), 'absolute state directory required');
  for (const name of ['current', 'owner', 'stats', 'revision', 'events']) check(typeof native?.[name] === 'function', `missing native ${name}`);
  function scope(key, sessionId) {
    check(typeof key === 'string' && key.length <= 1024 && !/[\r\n]/.test(key), 'invalid route scope');
    const match = /^agent:([A-Za-z0-9_-]+):.+$/.exec(key);
    check(match, 'invalid route scope');
    check(sessionId === undefined || (typeof sessionId === 'string' && UUID.test(sessionId)), 'invalid concrete scope');
    return { agentId: match[1], sessionKey: key, ...(sessionId ? { sessionId } : {}),
      env, storePath: path.join(stateDir, 'agents', match[1], 'sessions', 'sessions.json') };
  }
  function currentFrom(entry) {
    check(typeof entry.sessionId === 'string' && UUID.test(entry.sessionId)
      && integer(entry.sessionStartedAt, 1, Number.MAX_SAFE_INTEGER)
      && (entry.lifecycleRevision === undefined || (typeof entry.lifecycleRevision === 'string'
        && entry.lifecycleRevision.length > 0 && entry.lifecycleRevision.length <= 256)), 'invalid current lifecycle metadata');
    return { sessionId: entry.sessionId, sessionStartedAtMs: entry.sessionStartedAt,
      lifecycleRevision: entry.lifecycleRevision ?? null };
  }
  function readCurrent(key) {
    const entry = native.current({ ...scope(key), readOnly: true });
    if (!entry) return null;
    const current = currentFrom(entry);
    check(native.owner(scope(key, entry.sessionId)) === key, 'current session belongs to another route');
    return current;
  }
  const asyncPorts = typeof native.listAsync === 'function' && typeof native.currentAsync === 'function' && typeof native.ownerAsync === 'function';
  // Every unsettled SDK worker call. Worker calls cannot be cancelled, so a read
  // that hits its deadline leaves calls pending, and every new census (full or
  // projects-only) waits for all of them within its own deadline instead of
  // stacking more worker work.
  const outstanding = new Set();
  const settled = () => Promise.all([...outstanding]);
  function withDeadline(promise, deadline) {
    if (deadline === undefined) return promise;
    const remaining = deadline - performance.now();
    if (remaining <= 0) return Promise.reject(new Error('vimicate sqlite history: current census exceeded its deadline'));
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('vimicate sqlite history: current census exceeded its deadline')), remaining);
    })]).finally(() => clearTimeout(timer));
  }
  function sdk(start, deadline, track = true) {
    // Dispatch synchronously, right after the caller's own signal and deadline checks.
    let call;
    try { call = Promise.resolve(start()); } catch (error) { call = Promise.reject(error); }
    if (track) {
      const tracked = call.then(() => {}, () => {}).finally(() => outstanding.delete(tracked));
      outstanding.add(tracked);
    }
    return withDeadline(call, deadline);
  }
  const same = (a, b) => a && b && a.sessionId === b.sessionId && a.sessionStartedAtMs === b.sessionStartedAtMs && a.lifecycleRevision === b.lifecycleRevision;
  /**
   * The same exact read through the session owner's worker, off the Gateway
   * thread. The generation is read again after the ownership lookup: a reset
   * can leave the archived transcript owned by the same route, and an owner
   * miss is only fatal once the generation is confirmed unchanged. A change
   * retries once, then fails. `inTime` and the signal guard every SDK call,
   * including the result.
   */
  async function readCurrentAsync(key, signal, deadline) {
    const guard = () => { signal?.throwIfAborted(); if (deadline !== undefined) check(performance.now() <= deadline, 'current census exceeded its deadline'); };
    if (!asyncPorts) { guard(); const current = readCurrent(key); guard(); return current; }
    const target = scope(key);
    const read = async () => {
      guard();
      const entry = await sdk(() => native.currentAsync({ agentId: target.agentId, sessionKey: key, env, storePath: target.storePath }), deadline);
      guard();
      // A row without a UUID generation and epoch is not a Vimicate-addressable
      // current session (as the census skips it), not a corrupt one.
      if (!entry || !UUID.test(entry.sessionId ?? '') || !integer(entry.sessionStartedAt, 1, Number.MAX_SAFE_INTEGER)) return null;
      return currentFrom(entry);
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await read();
      if (!current) return null;
      guard();
      const owner = await sdk(() => native.ownerAsync(scope(key, current.sessionId)), deadline);
      guard();
      const confirmed = await read();
      if (!same(current, confirmed)) continue;
      check(owner === key, 'current session belongs to another route');
      return current;
    }
    check(false, 'current session changed during the read');
  }
  function evidence(key, sessionId) {
    const target = scope(key, sessionId);
    check(native.owner(target) === key, 'archive belongs to another route or is missing');
    const stats = native.stats(target);
    check(stats && integer(stats.eventCount, 1, 32_768) && integer(stats.maxSeq, 0, Number.MAX_SAFE_INTEGER)
      && integer(stats.sizeBytes, 1, MAX_BYTES), 'archive exceeds verification bounds or is missing');
    const watermark = native.revision(target);
    check(watermark?.generation !== null && watermark?.maxSeq === stats.maxSeq, 'archive watermark is unavailable');
    const revision = crypto.createHash('sha256').update(JSON.stringify([
      key, sessionId, stats.eventCount, stats.maxSeq, stats.sizeBytes, sqliteHistoryRevision(watermark),
    ])).digest('hex');
    return { target, stats, revision };
  }
  async function verifyArchive({ stableSessionKey, archive, signal }) {
    signal?.throwIfAborted();
    const before = evidence(stableSessionKey, archive.sessionId);
    check(before.stats.eventCount === archive.records && before.stats.sizeBytes === archive.importedBytes, 'imported record count or bytes differ');
    const rows = native.events(before.target);
    check(Array.isArray(rows) && rows.length === archive.records, 'imported records are incomplete');
    let prior = -1, bytes = 0;
    const records = rows.map(row => {
      check(integer(row.seq, prior + 1, before.stats.maxSeq) && row.event && typeof row.event === 'object', 'invalid imported event');
      prior = row.seq; bytes += Buffer.byteLength(JSON.stringify(row.event));
      check(bytes <= MAX_BYTES, 'imported event bytes exceed bound');
      return row.event;
    });
    check(records[0]?.type === 'session' && records[0]?.id === archive.sessionId
      && archiveRecordsDigest(records) === archive.importedDigest, 'imported content digest differs');
    signal?.throwIfAborted();
    check(evidence(stableSessionKey, archive.sessionId).revision === before.revision, 'archive changed during verification');
    return before.revision;
  }
  // Censuses run one at a time: each waits for the previous one and all of its
  // worker calls to settle (within its own deadline), so concurrent full and
  // projects-only reads cannot both pass the outstanding-call wait.
  let censusTail = Promise.resolve();
  const api = { readCurrent, readCurrentAsync, verifyArchive,
    async readCurrentGenerations(agentIds, signal, deadline = performance.now() + CENSUS_DEADLINE_MS) {
      const prior = censusTail;
      let finished;
      censusTail = new Promise(resolve => { finished = resolve; });
      try {
        if (asyncPorts) await withDeadline(prior.then(settled), deadline);
        return await api.census(agentIds, signal, deadline);
      } finally { prior.then(settled).then(() => settled()).then(finished, finished); }
    },
    async census(agentIds, signal, deadline) {
      check(Array.isArray(agentIds) && agentIds.length > 0 && agentIds.length <= 32
        && agentIds.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)), 'invalid configured agents');
      // The census reads through the session owner's worker when the runtime
      // offers it: synchronous list, entry and owner reads per session held
      // the Gateway main thread behind a busy agent database. Worker calls
      // cannot be cancelled, so a deadline stops scheduling further reads.
      const asyncCensus = asyncPorts;
      check(asyncCensus || typeof native.list === 'function', 'native current census unavailable');
      // `deadline` is an absolute performance.now() time shared with the caller's fallback reads.
      const inTime = () => check(performance.now() <= deadline, 'current census exceeded its deadline');
      const rows = {};
      const unconfirmed = new Set();
      let count = 0;
      let queries = 0;
      for (const agentId of new Set(agentIds)) {
        signal?.throwIfAborted();
        const storePath = path.join(stateDir, 'agents', agentId, 'sessions', 'sessions.json');
        inTime();
        const entries = asyncCensus ? await sdk(() => native.listAsync({ agentId, env, storePath }), deadline) : native.list({ agentId, env, readOnly: true, storePath });
        signal?.throwIfAborted();
        check(Array.isArray(entries) && entries.length <= 4096, 'native current census exceeds bound');
        for (const { sessionKey, entry } of entries) {
          check(sessionKey.startsWith(`agent:${agentId}:`) && count < 4096, 'invalid current census scope');
          // Legacy task rows may lack an epoch or use an arbitrary explicit ID.
          // They cannot authorize a UUID-scoped Vimicate family. Omit them,
          // never invent an identity/epoch or block unrelated current projects.
          if (!UUID.test(entry?.sessionId ?? '') || !integer(entry?.sessionStartedAt, 1, Number.MAX_SAFE_INTEGER)) continue;
          let current;
          if (asyncCensus) {
            // One ownership lookup per row. A miss is not fatal yet: the
            // confirming list below decides whether the row changed.
            current = currentFrom(entry);
            signal?.throwIfAborted(); inTime();
            const owner = await sdk(() => native.ownerAsync(scope(sessionKey, current.sessionId)), deadline);
            signal?.throwIfAborted(); inTime();
            if (owner !== sessionKey) unconfirmed.add(sessionKey);
          } else {
            if (queries++ % 8 === 0) await yieldToGateway(undefined, { signal });
            current = readCurrent(sessionKey);
          }
          if (current) {
            if (!Object.hasOwn(rows, sessionKey)) count++;
            rows[sessionKey] = current;
          }
        }
        if (asyncCensus) {
          // A reset between the first list and an ownership lookup can leave the
          // archived transcript owned by the same route. A row is published as
          // listed only if a second list shows the same generation and its owner
          // matched; any other row (root projects included) is re-read exactly.
          signal?.throwIfAborted(); inTime();
          const second = await sdk(() => native.listAsync({ agentId, env, storePath }), deadline);
          check(Array.isArray(second) && second.length <= 4096, 'native current census exceeds bound');
          const confirmed = new Map(second.map(row => [row.sessionKey, row.entry]));
          signal?.throwIfAborted(); inTime();
          for (const [sessionKey, current] of Object.entries(rows)) {
            if (!sessionKey.startsWith(`agent:${agentId}:`)) continue;
            const entry = confirmed.get(sessionKey);
            const listed = entry && UUID.test(entry.sessionId ?? '') ? { sessionId: entry.sessionId, sessionStartedAtMs: entry.sessionStartedAt, lifecycleRevision: entry.lifecycleRevision ?? null } : null;
            if (same(current, listed) && !unconfirmed.has(sessionKey)) continue;
            const exact = await readCurrentAsync(sessionKey, signal, deadline);
            if (exact) rows[sessionKey] = exact; else { delete rows[sessionKey]; count--; }
          }
          // Rows that appeared or first gained an epoch between the lists
          // (root projects have no thread fallback) are read exactly too.
          for (const [sessionKey, entry] of confirmed) {
            if (Object.hasOwn(rows, sessionKey) || !sessionKey.startsWith(`agent:${agentId}:`)) continue;
            if (!UUID.test(entry?.sessionId ?? '') || !integer(entry?.sessionStartedAt, 1, Number.MAX_SAFE_INTEGER)) continue;
            check(count < 4096, 'native current census exceeds bound');
            const exact = await readCurrentAsync(sessionKey, signal, deadline);
            if (exact) { rows[sessionKey] = exact; count++; }
          }
        }
      }
      return rows;
    },
    readNativeSegments: ({ stableSessionKey, sessionId, anchorSessionId }) => {
      const target = scope(stableSessionKey, sessionId);
      check(native.owner(target) === stableSessionKey, 'current session belongs to another route');
      check(typeof native.lineage === 'function', 'native continuity port is unavailable');
      return native.lineage(target, anchorSessionId);
    },
    readArchiveRevision: ({ stableSessionKey, sessionId }) => evidence(stableSessionKey, sessionId).revision,
    /** Read-only warm-up of each census worker port, concurrently. Untracked: a stalled
     * probe must not block a census that could use the other, healthy ports.
     * Accepted limitation: the probes and a census still share OpenClaw's
     * per-database cold admission queue, so a stalled probe delays the first
     * census on that database. The async session getters take no abort signal,
     * so the plugin cannot withdraw a probe. The census deadline bounds the
     * delay and the app retries, and a stalled probe means the same lookups
     * the census needs are stalling too. Without the warm-up, the first census
     * pays these cold starts in sequence and misses its deadline under load. */
    warm(agentIds) {
      if (!asyncPorts || !Array.isArray(agentIds)) return;
      for (const agentId of agentIds.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id)).slice(0, 32)) {
        const storePath = path.join(stateDir, 'agents', agentId, 'sessions', 'sessions.json');
        const probe = `agent:${agentId}:vimicate-warm`;
        sdk(() => native.listAsync({ agentId, env, storePath }), undefined, false).catch(() => {});
        sdk(() => native.currentAsync({ agentId, sessionKey: probe, env, storePath }), undefined, false).catch(() => {});
        sdk(() => native.ownerAsync({ ...scope(probe, '00000000-0000-4000-8000-000000000000') }), undefined, false).catch(() => {});
      }
    } };
  return api;
}
export async function loadSqliteHistoryAuthority({ packageRoot, stateDir, env = process.env }) {
  const { store, readRevision } = await loadSqliteHistoryRuntime(packageRoot);
  return createSqliteHistoryAuthority({ stateDir, env, native: {
    current: store.getSessionEntry, list: store.listSessionEntries, owner: store.resolveTranscriptSessionKeyBySessionId,
    ...(typeof store.listSessionEntriesAsync === 'function' && typeof store.getSessionEntryAsync === 'function' && typeof store.resolveTranscriptSessionKeyBySessionIdAsync === 'function'
      ? { listAsync: store.listSessionEntriesAsync, currentAsync: store.getSessionEntryAsync, ownerAsync: store.resolveTranscriptSessionKeyBySessionIdAsync } : {}),
    stats: target => readSqliteArchiveEvidence({ stateDir, ...target }).stats, revision: readRevision,
    // SDK loadTranscriptEventsSync joins a writable DB lifecycle. Integrity
    // verification instead uses one bounded, explicitly read-only query. Raw
    // records never become an RPC payload; UI projection stays upstream-owned.
    events: target => readSqliteArchiveEvidence({ stateDir, ...target }, true).records,
    lineage: (target, anchor) => readSqliteNativeSegments({ stateDir, ...target }, anchor),
  } });
}

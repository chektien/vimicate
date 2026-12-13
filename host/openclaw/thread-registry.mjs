import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setImmediate as yieldToGateway, setTimeout as delay } from 'node:timers/promises';
import { registryFindThreadIndex, registryMergeThread, registryNormalizedRevision as revision } from './thread-registry-merge.mjs';

const MAX_BYTES = 4 * 1024 * 1024;
const text = value => typeof value === 'string' ? value.trim() : '';
const appLabel = value => text(value).toLocaleLowerCase().replace(/\s+/g, ' ');
const appNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : 0;
// Mirrors the app's tombstone rule (registryProjection.ts threadBlockedByTombstone, with its
// text/number/normalizedLabel parsing): a removed row in the same project with the same label
// hides an active row unless that row was explicitly created after the removal. `self` is the
// row being written, which a revival replaces, so it is not counted as a tombstone.
function hiddenByRemovedLabel(threads, entry, self) {
  const created = appNumber(entry.explicitlyCreatedAtSeconds);
  return threads.some((other, at) => at !== self && other.state === 'removed' && text(other.parentProjectID) === text(entry.parentProjectID)
    && appLabel(other.label) === appLabel(entry.label) && (!created || created <= appNumber(other.removedAtSeconds)));
}
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function check(value, message) { if (!value) throw new Error(`vimicate registry: ${message}`); }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }

// Stock sessions.create can return before the initial run publishes its epoch.
// This exact authority error is raised during validation, before registry writes.
// Do not retry write conflicts, I/O errors, removals or arbitrary RPC failures.
export async function updateThreadRegistryWhenReady(registry, params, signal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return registry.update(params); }
    catch (error) {
      if (params?.mode !== 'upsert' || attempt >= 5
        || error?.message !== 'vimicate sqlite history: invalid current lifecycle metadata') throw error;
      await delay(100, undefined, { signal });
    }
  }
}

/** Existing host-current-v1 policy with injected native current-session
 * authority. Neither the plugin nor clients write OpenClaw session rows. */
export function createThreadRegistry({ vimicateDir, readCurrent, readCurrentAsync, readCurrentGenerations, capabilities = () => ({}) }) {
  check(path.isAbsolute(vimicateDir) && fs.realpathSync(vimicateDir) === vimicateDir, 'fixed directory required');
  const root = fs.statSync(vimicateDir);
  check(root.isDirectory() && root.uid === process.getuid(), 'unsafe directory owner');
  let disposed = false;
  function active() {
    check(!disposed, 'service is stopped');
    const stat = fs.lstatSync(vimicateDir);
    check(stat.ino === root.ino && stat.dev === root.dev && !stat.isSymbolicLink(), 'directory replaced');
  }
  function readFile(name, required) {
    active();
    let fd;
    try {
      fd = fs.openSync(path.join(vimicateDir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const stat = fs.fstatSync(fd);
      check(stat.isFile() && stat.nlink === 1 && stat.uid === root.uid && stat.size <= MAX_BYTES, 'unsafe or oversized registry file');
      const body = fs.readFileSync(fd, 'utf8');
      const after = fs.fstatSync(fd);
      check(stat.mtimeMs === after.mtimeMs && stat.size === after.size && Buffer.byteLength(body) <= MAX_BYTES, 'file changed during read');
      return { body, exists: true, sha256: sha(body), mtimeMs: Math.trunc(stat.mtimeMs), byteCount: Buffer.byteLength(body) };
    } catch (error) {
      if (!required && error.code === 'ENOENT') return { body: '', exists: false, sha256: '', mtimeMs: null, byteCount: 0 };
      throw error;
    } finally { if (fd !== undefined) fs.closeSync(fd); }
  }
  function wire(name, field, value) {
    const { body, ...metadata } = value;
    return { path: `~/.vimicate/${name}`, [field]: body, ...metadata };
  }
  function parse(file) {
    const registry = file.exists ? JSON.parse(file.body) : { version: 1, threads: [] };
    check(object(registry) && Array.isArray(registry.threads) && registry.threads.length <= 4096, 'invalid thread registry');
    return registry;
  }
  function hostBinding(existing, key, stamp = true, current) {
    check(/^agent:[A-Za-z0-9_-]+:[^\r\n]+$/.test(key) && key.length <= 1024, 'invalid stable session key');
    current ??= readCurrent(key);
    check(current?.sessionId && Number.isSafeInteger(current.sessionStartedAtMs) && current.sessionStartedAtMs > 0, 'current OpenClaw session is unavailable');
    return { ...(existing ?? { backend: 'openclaw', state: 'current' }), stableSessionKey: key,
      sessionID: current.sessionId, sessionStartedAtSeconds: current.sessionStartedAtMs / 1000,
      ...(stamp && existing?.sessionID !== current.sessionId ? { sessionIDUpdatedAtSeconds: Math.max(Date.now() / 1000, (revision(existing?.sessionIDUpdatedAtSeconds) ?? 0) + 0.000001), sessionIDRevisionTieBreaker: null } : {}) };
  }
  function withBinding(entry, binding) {
    const bindings = (entry.bindings ?? []).map(prior => prior.stableSessionKey === binding.stableSessionKey
      ? { ...binding } : prior.state === 'current' ? { ...prior, state: 'superseded' } : prior);
    if (!bindings.some(prior => prior.stableSessionKey === binding.stableSessionKey)) bindings.push({ ...binding });
    return { ...entry, currentBinding: binding, bindings };
  }
  function upsert(incoming, existing) {
    const proposed = incoming.currentBinding, prior = existing?.currentBinding;
    const newerRecreation = existing?.state === 'removed' && revision(incoming.explicitlyCreatedAtSeconds) !== null
      && incoming.explicitlyCreatedAtSeconds > Math.max(revision(existing.removedAtSeconds) ?? -Infinity, revision(existing.explicitlyCreatedAtSeconds) ?? -Infinity);
    check(proposed?.backend === 'openclaw' && text(proposed.stableSessionKey), 'upsert requires an exact OpenClaw current binding');
    check(prior?.backend !== 'openclaw' || newerRecreation || proposed.stableSessionKey === prior.stableSessionKey, 'upsert cannot reassign an existing OpenClaw binding');
    check(existing?.state !== 'removed' || newerRecreation, 'removed thread requires explicit newer recreation');
    const established = prior?.backend === 'openclaw' && !newerRecreation ? prior : proposed;
    return withBinding(incoming, hostBinding(established, text(established.stableSessionKey)));
  }
  // Whole registry reads (census plus exact fallback) run one at a time, so a
  // projects-only read cannot start worker calls while a full read's fallback runs.
  // The 15 s budget starts when the read is requested, so time spent queued
  // behind another read counts against the app's 20 s registry timeout.
  let readTail = Promise.resolve();
  function read(params = {}, signal, deadline = performance.now() + 15_000) {
    const prior = readTail;
    let timer;
    const queued = Promise.race([prior, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('vimicate registry: read exceeded its deadline while queued')), Math.max(0, deadline - performance.now()));
    })]).finally(() => clearTimeout(timer));
    const run = queued.then(() => readOnce(params, signal, deadline));
    // The next read waits for both this one and the one before it, so a read
    // that gave up while queued never lets the following read overlap the prior.
    readTail = Promise.allSettled([prior, run]).then(() => {});
    return run;
  }
  async function readOnce(params = {}, signal, deadline) {
    active();
    signal?.throwIfAborted();
    // One budget for queueing, the census and its fallback, under the app's 20 s registry timeout.
    const generations = await readCurrentGenerations?.(signal, deadline);
    signal?.throwIfAborted();
    const projects = readFile('projects.md', true);
    let threads = null;
    if (params.includeThreads !== false) {
      const file = readFile('threads.json', false), registry = parse(file);
      // Read-time projection repairs no files and never revives removed entries.
      const fallback = new Map();
      for (const [index, entry] of registry.threads.entries()) {
        if (entry.state !== 'active' || entry.currentBinding?.backend !== 'openclaw') continue;
        const key = text(entry.currentBinding.stableSessionKey);
        if (!Object.hasOwn(generations ?? {}, key) && !fallback.has(key)) {
          if (fallback.size % 8 === 0) await yieldToGateway(undefined, { signal });
          active();
          fallback.set(key, readCurrentAsync ? await readCurrentAsync(key, signal, deadline) : readCurrent(key));
        }
        const current = Object.hasOwn(generations ?? {}, key) ? generations[key] : fallback.get(key);
        if (current) registry.threads[index] = withBinding(entry, hostBinding(entry.currentBinding, key, false, current));
        // A session the exact read found gone must not be offered as current from the stored binding.
        else if (fallback.has(key) && fallback.get(key) === null) registry.threads[index] = { ...entry, currentBinding: { ...entry.currentBinding, state: 'unavailable' },
          bindings: (entry.bindings ?? []).map(prior => prior.stableSessionKey === key && prior.state === 'current' ? { ...prior, state: 'unavailable' } : prior) };
      }
      if (fallback.size) {
        check(readFile('threads.json', false).sha256 === file.sha256
          && readFile('projects.md', true).sha256 === projects.sha256, 'registry files changed during projection');
      }
      const body = file.exists ? JSON.stringify(registry) : '';
      threads = wire('threads.json', 'json', { ...file, body, sha256: file.exists ? sha(body) : '', byteCount: Buffer.byteLength(body) });
    }
    signal?.throwIfAborted();
    // File reads and projection run after the last worker check, so the whole
    // read is checked once more: a late success would race the app's timeout.
    check(performance.now() <= deadline, 'vimicate registry: read exceeded its deadline');
    return { schemaVersion: 2, capabilities: { threadSessionReconcile: 'host-current-v1', threadRegistryProbe: 'nonmutating-v1', projectRemoval: 'projects-md-v1', ...capabilities() },
      projects: wire('projects.md', 'markdown', projects), threads,
      ...(generations ? { currentSessionGenerations: generations } : {}) };
  }
  function update(params) {
    active();
    check(params?.contract === 'host-current-v1', 'contract must be host-current-v1');
    const { mode, entries } = params;
    check(['probe', 'remove', 'upsert', 'reconcileCurrentSession'].includes(mode) && Array.isArray(entries) && entries.length <= 128
      && (mode === 'probe' ? entries.length === 0 : entries.length > 0)
      && (mode !== 'reconcileCurrentSession' || entries.length === 1), 'invalid mutation mode or bounds');
    check(Buffer.byteLength(JSON.stringify(params)) <= MAX_BYTES, 'mutation is oversized');
    const file = readFile('threads.json', false), registry = parse(file);
    let changed = false;
    for (const entry of entries) {
      check(object(entry) && text(entry.threadID) && text(entry.threadID).length <= 1024
        && (!entry.bindings || Array.isArray(entry.bindings) && entry.bindings.length <= 128), 'invalid thread entry');
      if (mode === 'reconcileCurrentSession') {
        const index = registry.threads.findIndex(prior => prior.threadID === entry.threadID && prior.currentBinding?.stableSessionKey === entry.currentBinding?.stableSessionKey);
        check(index >= 0 && registry.threads[index].state === 'active', 'active thread binding not found');
        const prior = registry.threads[index];
        const next = withBinding(prior, hostBinding(prior.currentBinding, prior.currentBinding.stableSessionKey));
        changed = JSON.stringify(prior) !== JSON.stringify(next); registry.threads[index] = next;
      } else {
        let incoming = { ...entry, state: mode === 'remove' ? 'removed' : 'active' };
        const index = registryFindThreadIndex(registry.threads, incoming, mode), prior = index >= 0 ? registry.threads[index] : null;
        if (mode === 'upsert') incoming = upsert(incoming, prior);
        let merged = prior ? registryMergeThread(prior, incoming, mode) : incoming;
        if (mode === 'upsert') {
          merged = withBinding(merged, incoming.currentBinding);
          const route = text(merged.currentBinding?.stableSessionKey);
          check(!registry.threads.some((other, at) => at !== index && other.state === 'active'
            && text(other.currentBinding?.stableSessionKey) === route), 'another active thread already owns this OpenClaw session');
          // An active row keeping its project and label is left as it is; any other write must stay visible.
          const unchanged = prior?.state === 'active' && text(prior.parentProjectID) === text(merged.parentProjectID)
            && appLabel(prior.label) === appLabel(merged.label);
          check(unchanged || !hiddenByRemovedLabel(registry.threads, merged, index),
            'that label belongs to a removed thread in this project; choose another label');
        }
        if (index >= 0) registry.threads[index] = merged; else registry.threads.push(merged);
        changed = true;
      }
    }
    check(registry.threads.length <= 4096, 'thread registry count exceeded');
    const body = JSON.stringify(registry, null, 2) + '\n';
    check(Buffer.byteLength(body) <= MAX_BYTES, 'thread registry bytes exceeded');
    if (changed) {
      check(readFile('threads.json', false).sha256 === file.sha256, 'concurrent thread registry change');
      const destination = path.join(vimicateDir, 'threads.json');
      const temporary = destination + '.' + crypto.randomUUID() + '.tmp';
      try {
        const fd = fs.openSync(temporary, 'wx', 0o600);
        try { fs.writeFileSync(fd, body); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        active(); fs.renameSync(temporary, destination);
        const fdDir = fs.openSync(vimicateDir, 'r'); try { fs.fsyncSync(fdDir); } finally { fs.closeSync(fdDir); }
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    }
    return { schemaVersion: 2, contract: 'host-current-v1', outcome: changed ? 'updated' : 'unchanged',
      threads: wire('threads.json', 'json', { body, exists: true, sha256: sha(body), byteCount: Buffer.byteLength(body) }) };
  }
  /** Removes one top-level `## Name` section from projects.md by its exact id.
   * Only the registry entry goes. Project folders and OpenClaw sessions stay. */
  function removeProject(params) {
    active();
    check(params?.contract === 'projects-md-v1', 'contract must be projects-md-v1');
    const projectID = text(params.projectID);
    check(/^[A-Za-z0-9._-]{1,128}$/.test(projectID) && /^[0-9a-f]{64}$/.test(params.expectedSha256 ?? ''), 'invalid project removal');
    const file = readFile('projects.md', true);
    check(file.sha256 === params.expectedSha256, 'projects.md changed since it was read; reload projects and try again');
    const lines = file.body.split('\n');
    const headings = lines.flatMap((line, index) => /^##\s+\S/.test(line) ? [index] : []);
    const sections = headings.map((start, i) => ({ start, end: headings[i + 1] ?? lines.length }));
    const matches = sections.filter(({ start, end }) => lines.slice(start + 1, end)
      .some(line => line.match(/^\s*-\s+id:\s*(.*?)\s*$/i)?.[1] === projectID));
    check(matches.length === 1, matches.length ? 'project id is registered more than once' : 'project is not registered');
    check(sections.length > 1, 'cannot remove the last registered project');
    const [{ start, end }] = matches;
    const body = [...lines.slice(0, start), ...lines.slice(end)].join('\n').replace(/\n*$/, '\n');
    const destination = path.join(vimicateDir, 'projects.md');
    const temporary = destination + '.' + crypto.randomUUID() + '.tmp';
    try {
      const fd = fs.openSync(temporary, 'wx', 0o600);
      try { fs.fchmodSync(fd, fs.statSync(destination).mode & 0o777); fs.writeFileSync(fd, body); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      check(readFile('projects.md', true).sha256 === file.sha256, 'concurrent projects.md change');
      active(); fs.renameSync(temporary, destination);
      const fdDir = fs.openSync(vimicateDir, 'r'); try { fs.fsyncSync(fdDir); } finally { fs.closeSync(fdDir); }
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    return { schemaVersion: 2, contract: 'projects-md-v1', outcome: 'removed', projectID,
      projects: wire('projects.md', 'markdown', readFile('projects.md', true)) };
  }
  return { read, update, removeProject, dispose() { disposed = true; } };
}

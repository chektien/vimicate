import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { TALK_CONSULT_RUNTIME_PROFILES } from './talk-consult-runtime-profiles.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES } from './talk-consult-runtime-core-profiles.mjs';

/**
 * Loads the Talk consult route owners. The audited route profiles live in
 * `talk-consult-runtime-profiles.mjs` and the core-route owner profiles in
 * `talk-consult-runtime-core-profiles.mjs`. Both are re-exported here under
 * their original names.
 */
export { TALK_CONSULT_RUNTIME_PROFILES, TALK_CONSULT_CORE_ROUTE_PROFILES };

/** Whether `distRoot` holds a core that owns the Talk consult route itself. Never throws. */
export async function detectTalkConsultCoreRoute(distRoot, version, profiles = TALK_CONSULT_CORE_ROUTE_PROFILES) {
  const profile = Object.hasOwn(profiles, version) ? profiles[version] : undefined;
  const owners = profile && typeof profile === 'object' ? Object.entries(profile) : [];
  if (owners.length === 0 || owners.some(([, hash]) => typeof hash !== 'string' || !/^[0-9a-f]{64}$/u.test(hash))) return false;
  try {
    for (const [name, hash] of owners) {
      check(!path.isAbsolute(name) && !name.split('/').includes('..'), `core owner escapes the package: ${name}`);
      const file = path.join(distRoot, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || sha256(await fs.readFile(file)) !== hash) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Legacy profile only: 11.7 emits one static import or re-export per line.
const STATIC_IMPORT = /^(?:import|export)\b[^\n]*?\bfrom\s*["'](\.\.?\/[^"']+)["']|^import\s*["'](\.\.?\/[^"']+)["']/gmu;
const MAX_CLOSURE_FILES = 4096;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function check(condition, message) {
  if (!condition) throw new Error(`Talk consult route runtime: ${message}`);
}

function legacyImports(bytes) {
  return Array.from(bytes.toString('utf8').matchAll(STATIC_IMPORT), ([, from, bare]) => from ?? bare);
}

async function checkedModule(distRoot, name, canonical = false) {
  check(typeof name === 'string' && name.length > 0 && !path.isAbsolute(name)
    && name.split('/').every(part => part && part !== '.' && part !== '..'), `import escapes the package: ${name}`);
  const file = path.join(distRoot, name);
  const stat = await fs.lstat(file);
  check(stat.isFile() && stat.size <= MAX_FILE_BYTES, `unsafe module: ${name}`);
  if (canonical) check(await fs.realpath(file) === file, `unsafe module path: ${name}`);
  return fs.readFile(file);
}

function summarizeClosure(hashes) {
  const sorted = [...hashes.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { files: sorted.length, digest: sha256(JSON.stringify(sorted)), hashes: Object.fromEntries(sorted) };
}

/** The static relative import closure of `entries` inside `distRoot`. */
export async function talkConsultImportClosure(distRoot, entries, imports = legacyImports, { maxFiles = MAX_CLOSURE_FILES } = {}) {
  const hashes = new Map();
  const queue = [...entries];
  while (queue.length > 0) {
    const name = queue.shift();
    if (hashes.has(name)) continue;
    check(hashes.size < maxFiles, 'import closure is unexpectedly large');
    const bytes = await checkedModule(distRoot, name, imports !== legacyImports);
    hashes.set(name, sha256(bytes));
    for (const specifier of imports(bytes, name)) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(name), specifier));
      if (!hashes.has(resolved)) queue.push(resolved);
    }
  }
  return summarizeClosure(hashes);
}

async function readPinnedClosure(distRoot, paths) {
  check(Array.isArray(paths) && paths.length > 0 && paths.length <= MAX_CLOSURE_FILES
    && new Set(paths).size === paths.length, 'invalid audited import paths');
  const hashes = new Map();
  for (const name of paths) hashes.set(name, sha256(await checkedModule(distRoot, name, true)));
  return summarizeClosure(hashes);
}

const MAX_PARENT_READS = 4;

/**
 * The selected model as the stock session row reports it, including a model a
 * child inherits from its parent's stored override. The native selector reads
 * the parent synchronously, so the first pass records which keys it asks for
 * and the second pass answers them from `readEntry`.
 */
async function inheritedModelRef(select, { cfg, agentId, sessionKey, entry, readEntry }) {
  const requested = new Set();
  const first = await select({ cfg, agentId, sessionKey, source: { entry, readSourceEntry: key => { requested.add(key); return undefined; } } });
  if (requested.size === 0) return first;
  check(typeof readEntry === 'function', 'parent session reader unavailable');
  check(requested.size <= MAX_PARENT_READS, 'unexpected parent session reads');
  const parents = new Map();
  for (const key of requested) parents.set(key, await readEntry(key) ?? undefined);
  return select({ cfg, agentId, sessionKey, source: { entry, readSourceEntry: key => parents.get(key) } });
}

/**
 * Verify and load the pinned owners from the native package identity, so the
 * plugin shares the Gateway's own module instances. Returns
 * `resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry })`, `coreSessionRoute` and
 * `coreRouteRequired`. A profile with a `selectedModel` entry resolves the model
 * through the session row's own selector, with `readEntry(key)` reading a parent entry.
 */
export async function loadTalkConsultRuntime(packageRoot, {
  profiles = TALK_CONSULT_RUNTIME_PROFILES, coreProfiles = TALK_CONSULT_CORE_ROUTE_PROFILES, requireFrom,
} = {}) {
  check(typeof packageRoot === 'string' && path.isAbsolute(packageRoot), 'absolute package root required');
  const root = await fs.realpath(packageRoot);
  const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const profile = metadata?.name === 'openclaw' && Object.hasOwn(profiles, metadata.version) ? profiles[metadata.version] : undefined;
  check(profile, 'unaudited OpenClaw runtime');
  const distRoot = path.join(root, 'dist');
  const entries = Object.values(profile.entries);
  const closure = Object.hasOwn(profile.closure, 'paths')
    ? await readPinnedClosure(distRoot, profile.closure.paths)
    : await talkConsultImportClosure(distRoot, entries.map(([name]) => name));
  for (const [name, , hash] of entries) check(closure.hashes[name] === hash, `integrity mismatch: ${name}`);
  const accepted = Object.hasOwn(profile.closure, 'accepted') ? profile.closure.accepted : [profile.closure];
  check(Array.isArray(accepted) && accepted.some(pin => closure.files === pin?.files && closure.digest === pin?.digest),
    'import closure integrity mismatch');
  const load = requireFrom ?? createRequire(path.join(root, 'package.json'));
  const keys = ['projection', 'acpMeta', 'modelRef', ...(Object.hasOwn(profile.entries, 'selectedModel') ? ['selectedModel'] : [])];
  const [projection, acpMeta, modelRef, selectedModel] = keys.map(key => {
    const [name, exportName] = profile.entries[key];
    const value = load(path.join(distRoot, name))?.[exportName];
    check(typeof value === 'function', `export unavailable: ${name}`);
    return value;
  });
  return {
    version: metadata.version,
    coreRouteRequired: profile.coreRouteRequired === true,
    coreSessionRoute: await detectTalkConsultCoreRoute(distRoot, metadata.version, coreProfiles),
    async resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry }) {
      const ref = selectedModel
        ? await inheritedModelRef(selectedModel, { cfg, agentId, sessionKey, entry, readEntry })
        : modelRef(cfg, entry, agentId);
      const preparedAcpMeta = await acpMeta({ sessionKey, agentId, entry });
      const projected = projection({ cfg, agentId, provider: ref?.provider, model: ref?.model, sessionKey, entry, preparedAcpMeta: preparedAcpMeta ?? undefined });
      return { provider: ref?.provider, model: ref?.model, runtime: projected?.agentRuntime?.id, acp: Boolean(projected?.acpMeta) };
    },
  };
}

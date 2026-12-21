import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { TALK_CONSULT_RUNTIME_PROFILES } from './talk-consult-runtime-profiles.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_STOCK_ROUTE_PROFILES } from './talk-consult-runtime-core-profiles.mjs';

/**
 * Loads the Talk consult route owners. The audited route profiles live in
 * `talk-consult-runtime-profiles.mjs` (an index of one file per release) and both the core and stock route owners in
 * `talk-consult-runtime-core-profiles.mjs`. Both are re-exported here under
 * their original names.
 */
export { TALK_CONSULT_RUNTIME_PROFILES, TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_STOCK_ROUTE_PROFILES };

const SHA256_HEX = /^[0-9a-f]{64}$/u;

/**
 * The audited hashes a core-route profile accepts for one owner: one exact hash, or a short list of distinct
 * exact hashes when an owner has more than one audited output. Anything else accepts nothing.
 */
export function talkConsultCoreRouteHashes(value) {
  const hashes = typeof value === 'string' ? [value] : Array.isArray(value) ? [...value] : [];
  const valid = hashes.length > 0 && hashes.every(hash => typeof hash === 'string' && SHA256_HEX.test(hash))
    && new Set(hashes).size === hashes.length;
  return valid ? hashes : [];
}

/** Whether `distRoot` holds a core that owns the Talk consult route itself. Never throws. */
export async function detectTalkConsultCoreRoute(distRoot, version, profiles = TALK_CONSULT_CORE_ROUTE_PROFILES) {
  const profile = Object.hasOwn(profiles, version) ? profiles[version] : undefined;
  const owners = profile && typeof profile === 'object' ? Object.entries(profile).map(([name, value]) => [name, talkConsultCoreRouteHashes(value)]) : [];
  if (owners.length === 0 || owners.some(([, hashes]) => hashes.length === 0)) return false;
  try {
    for (const [name, hashes] of owners) {
      check(!path.isAbsolute(name) && !name.split('/').includes('..'), `core owner escapes the package: ${name}`);
      const file = path.join(distRoot, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || !hashes.includes(sha256(await fs.readFile(file)))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

const MODULE_MARKER = '\n//!src/';
const region = (text, start) => {
  const end = text.indexOf(MODULE_MARKER, start);
  return start < 0 || end < 0 ? '' : text.slice(start, end);
};
const count = (text, needle) => text.split(needle).length - 1;
const CLOSER = { '(': ')', '{': '}', '[': ']' };
const IDENT = '[A-Za-z_$][\\w$]*';
const ROUTE_KEYS = 'provider|model|providerOverride|modelOverride|agentRuntime|runtimeOverride|authProfileId|authProfileOverride';
const escaped = name => name.replace(/\$/gu, '\\$');
// The real runtime and runner regions are about 5 and 10 KB. A bigger one is refused before any pattern scans it.
const MAX_REGION_CHARS = 32 * 1024;
const MAX_BINDING_CHARS = 1024;
const EXPRESSION_KEYWORDS = new Set(['await', 'case', 'delete', 'do', 'else', 'extends', 'in', 'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield']);

/**
 * Where the scan resumes after the `/` at `at` in code. That is the last index of a comment, or `at` itself for a
 * division, which needs a name, a number or `]` right before it. Anything else could start a regular
 * expression literal, which could hide a quote, bracket or key from the scan, so it gives -1 and the shape fails.
 */
function slash(text, at) {
  if (text[at + 1] === '*' || text[at + 1] === '/') {
    const end = text.indexOf(text[at + 1] === '*' ? '*/' : '\n', at + 2);
    return end < 0 ? -1 : end + (text[at + 1] === '*' ? 1 : -1);
  }
  if (text[at - 1] === ']') return at;
  let start = at;
  while (start > 0 && at - start <= 10 && /[\w$]/u.test(text[start - 1])) start -= 1;
  if (start === at) return -1;
  const word = text.slice(start, at);
  return EXPRESSION_KEYWORDS.has(word) && text[start - 1] !== '.' ? -1 : at;
}

/**
 * The index that closes the bracket, string or template literal at `open`, or -1. The scan follows strings,
 * templates, comments and brackets. It refuses any `/` that could start a regular expression literal (see
 * `slash`), so a literal holding a quote cannot hide a later duplicate key. It is a lexer for this shape
 * check, not a JavaScript parser.
 */
function closing(text, open) {
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    const top = stack.at(-1);
    if (top === '`') {
      if (char === '\\') i += 1;
      else if (char === '`') stack.pop();
      else if (char === '$' && text[i + 1] === '{') { stack.push('}'); i += 1; }
    } else if (char === '"' || char === "'") {
      for (i += 1; i < text.length && text[i] !== char; i += text[i] === '\\' ? 2 : 1);
      if (i >= text.length) return -1;
    } else if (char === '`') stack.push('`');
    else if (char === '/') {
      i = slash(text, i);
      if (i < 0) return -1;
    } else if (CLOSER[char]) stack.push(CLOSER[char]);
    else if (char === ')' || char === '}' || char === ']') {
      if (char !== top) return -1;
      stack.pop();
    }
    if (stack.length === 0) return i;
  }
  return -1;
}

/**
 * The top-level `key:value` entries of the object literal at `open`. Undefined for a spread, a quoted,
 * computed or shorthand key, a repeated key or anything unbalanced, so no entry can hide another.
 */
function objectEntries(text, open) {
  const end = text[open] === '{' ? closing(text, open) : -1;
  if (end < 0) return undefined;
  const entries = new Map();
  const keyAt = new RegExp(`(${IDENT}):`, 'uy');
  for (let start = open + 1; start < end;) {
    keyAt.lastIndex = start;
    const key = keyAt.exec(text)?.[1];
    if (!key || entries.has(key) || start + key.length >= end) return undefined;
    let i = start + key.length + 1;
    while (i < end && text[i] !== ',') {
      const nested = text[i] === '/' ? slash(text, i) : CLOSER[text[i]] || '`"\''.includes(text[i]) ? closing(text, i) : i;
      if (nested < 0 || nested >= end) return undefined;
      i = nested + 1;
    }
    entries.set(key, text.slice(start + key.length + 1, i));
    start = i + 1;
  }
  return entries;
}

/** Whether none of `names` is declared, taken as a parameter or assigned anywhere in `text`. */
function unbound(text, names) {
  const name = `(?:${names.map(escaped).join('|')})`;
  const edge = '(?<![\\w$.])';
  const token = `${edge}${name}(?![\\w$])`;
  const params = list => new RegExp(token, 'u').test(list);
  if (new RegExp(`${token}\\s*(?:[-+*/%&|^]|\\*\\*|<<|>>>?|\\?\\?|&&|\\|\\|)?=(?![=>])`, 'u').test(text)
    || new RegExp(`${edge}(?:const|let|var|function|class)\\s+${name}(?![\\w$])|${token}\\s*=>`, 'u').test(text)) return false;
  const lists = [
    /\(([^()]*)\)\s*=>/gu,
    new RegExp(`(?:${edge}function\\s*(?:${IDENT})?\\s*|catch\\s*|[{,](?!(?:if|for|while|switch|with)\\()${IDENT}\\s*)\\(([^()]*)\\)\\s*\\{`, 'gu'),
  ];
  if (lists.some(pattern => Array.from(text.matchAll(pattern), match => match[1]).some(params))) return false;
  // A destructuring declaration's bindings run to its `=`. Each match consumes its span, so the scan stays linear,
  // and a binding list longer than the bound is refused rather than read.
  for (const match of text.matchAll(new RegExp(`(?:const|let|var)\\s*([{[][^;=]{0,${MAX_BINDING_CHARS}})(=)?`, 'gu'))) {
    const after = match.index + match[0].length;
    if (match[2] ? params(match[1]) : after < text.length && text[after] !== ';') return false;
  }
  return true;
}

/**
 * Whether a bundled Talk route owner has the stock session-route shape of openclaw#199379. This is a
 * structural check of the one owner file, which fails a regressed or reshaped owner. It is not a proof
 * against a deliberate hand edit, and the agent-command chunk it calls is not read. Pure, never throws.
 * Its time is bounded. A runtime or runner region over 32 KB is refused before any pattern scans it, and every
 * scan is linear, so even an 8 MiB crafted owner is refused or read in milliseconds.
 *
 * - The lazy loader takes `agentCommandFromGatewayIngress` from the `agent-command` chunk, and
 *   `withSessionTurn` is the one imported from the session-controller admission chunk.
 * - The session runtime is defined once. Up to its module marker it reads `{agentId,sessionId,sessionKey}`
 *   from the prepared session target once, never rebinds them, and makes one `withSessionTurn` call for
 *   those three. Inside that turn's callback, and only there, it loads the agent execution and calls its
 *   `agentCommandFromGatewayIngress` once.
 * - That call's options are plain unique keys, with no spread or quoted or computed key. They bind the
 *   same agent, session key and session id, set `allowModelOverride:false` and pass no provider, model,
 *   runtime or auth profile. No option anywhere in the runtime names one either.
 * - The host consult runner is defined once, hands the runtime it created to
 *   `consultRealtimeVoiceAgentInSessionRuntime`, and has no other agent command or embedded run of its own.
 */
export function talkConsultStockRouteShape(text) {
  try {
    return stockRouteShape(text);
  } catch {
    return false;
  }
}

function stockRouteShape(text) {
  if (typeof text !== 'string' || count(text, 'function createTalkClientAgentRuntime(') !== 1
    || count(text, 'function createTalkClientAgentConsultRunner(') !== 1) return false;
  // Where the ingress and the turn come from.
  if (count(text, 'loadTalkAgentExecution=') !== 1 || count(text, 'withSessionTurn') - count(text, 'withSessionTurn(') !== 1
    || !/import\{(?:[\w$]+ as [\w$]+,)*[\w$]+ as withSessionTurn(?:,[\w$]+ as [\w$]+)*\}from"\.\/session-controller\.admission-[\w-]+\.mjs";/u.test(text)) return false;
  const loader = /const loadTalkAgentExecution=createLazyRuntimeModule\(async\(\)=>\{const\[([\w$]+),[^\]]*\]=await Promise\.all\(\[import\(`\.\/agent-command-[\w-]+\.mjs`\),[^\]]*\]\);return\{([^}]*)\}\}\);/u.exec(text);
  if (!loader || !loader[2].split(',').includes(`agentCommandFromGatewayIngress:${loader[1]}.agentCommandFromGatewayIngress`)
    || count(loader[2], 'agentCommandFromGatewayIngress') !== 2) return false;
  const runtime = region(text, text.indexOf('function createTalkClientAgentRuntime('));
  const runner = region(text, text.indexOf('function createTalkClientAgentConsultRunner('));
  if (!runtime || !runner || runtime.length > MAX_REGION_CHARS || runner.length > MAX_REGION_CHARS || count(runtime, 'agentCommandFromGatewayIngress') !== 1 || count(runtime, 'withSessionTurn') !== 1
    || count(runtime, 'loadTalkAgentExecution') !== 1) return false;
  // The bound session and its turn.
  const target = new RegExp(`const\\{agentId:(${IDENT}),sessionId:(${IDENT}),sessionKey:(${IDENT}),storePath:${IDENT}\\}=${IDENT}\\.sessionTarget\\?\\?\\{\\};`, 'u').exec(runtime);
  if (!target || count(runtime, '.sessionTarget') !== 1) return false;
  const [, agent, session, key] = target;
  const turnAt = runtime.indexOf('withSessionTurn(') + 'withSessionTurn'.length;
  const turnEnd = closing(runtime, turnAt);
  const turnArgs = objectEntries(runtime, turnAt + 1);
  if (turnEnd < 0 || !turnArgs || turnArgs.get('agentId') !== agent || turnArgs.get('sessionKey') !== key
    || turnArgs.get('sessionId') !== session) return false;
  const callbackAt = closing(runtime, turnAt + 1) + 1;
  if (!runtime.startsWith(',async(', callbackAt)) return false;
  // The agent command, inside the turn's callback only.
  const call = /(?<![\w$.])([\w$]{1,40})\.agentCommandFromGatewayIngress\(\{/u.exec(runtime);
  const callAt = call ? call.index + call[0].length - 1 : -1;
  if (!call || callAt < callbackAt || callAt > turnEnd) return false;
  const loaded = new RegExp(`const ${escaped(call[1])}=await loadTalkAgentExecution\\(\\);`, 'u').exec(runtime);
  if (!loaded || loaded.index < callbackAt || loaded.index > callAt) return false;
  const options = objectEntries(runtime, callAt);
  if (!options || [...options.keys()][0] !== 'message' || options.get('agentId') !== agent || options.get('sessionKey') !== key
    || options.get('sessionId') !== session || options.get('allowModelOverride') !== 'false'
    || [...options.keys()].some(name => new RegExp(`^(?:${ROUTE_KEYS})$`, 'u').test(name))) return false;
  if (count(runtime, 'allowModelOverride') !== 1 || new RegExp(`[{,]["'\`[]?(?:${ROUTE_KEYS})["'\`\\]]?:`, 'u').test(runtime)) return false;
  const callEnd = closing(runtime, callAt);
  const scope = runtime.slice(target.index + target[0].length, callAt) + runtime.slice(callEnd, turnEnd);
  if (!unbound(scope, [agent, session, key]) || !unbound(runtime.slice(loaded.index + loaded[0].length, callAt), [call[1]])) return false;
  // The host runner hands its own runtime to the session-runtime consult and runs nothing else itself.
  const created = new RegExp(`const (${IDENT})=createTalkClientAgentRuntime\\(\\{config:`, 'u').exec(runner)?.[1];
  return Boolean(created) && count(runner, 'consultRealtimeVoiceAgent') === 1
    && count(runner, 'consultRealtimeVoiceAgentInSessionRuntime(') === 1
    && !/agentCommand|runEmbedded|loadTalkAgentExecution|withSessionTurn/u.test(runner)
    && new RegExp(`consultRealtimeVoiceAgentInSessionRuntime\\(\\{cfg:${IDENT},agentRuntime:${escaped(created)}[,}]`, 'u').test(runner);
}

/**
 * Whether `distRoot` holds a stock-shaped Talk session route for `version` (see
 * `TALK_CONSULT_STOCK_ROUTE_PROFILES`). Reads the one listed owner, never imports it. Never throws.
 */
export async function detectTalkConsultStockRoute(distRoot, version, profiles = TALK_CONSULT_STOCK_ROUTE_PROFILES) {
  const owner = Object.hasOwn(profiles, version) ? profiles[version]?.owner : undefined;
  if (typeof owner !== 'string' || !owner || path.isAbsolute(owner) || owner.split('/').some(part => !part || part === '.' || part === '..')) return false;
  try {
    const file = path.join(distRoot, owner);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES || await fs.realpath(file) !== path.join(await fs.realpath(distRoot), owner)) return false;
    return talkConsultStockRouteShape(await fs.readFile(file, 'utf8'));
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
 * `resolveSessionRoute({ cfg, agentId, sessionKey, entry, readEntry })`, `coreSessionRoute`,
 * `stockSessionRoute` and `coreRouteRequired`. A profile with a `selectedModel` entry resolves the model
 * through the session row's own selector, with `readEntry(key)` reading a parent entry.
 */
export async function loadTalkConsultRuntime(packageRoot, {
  profiles = TALK_CONSULT_RUNTIME_PROFILES, coreProfiles = TALK_CONSULT_CORE_ROUTE_PROFILES,
  stockProfiles = TALK_CONSULT_STOCK_ROUTE_PROFILES, requireFrom,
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
    stockSessionRoute: await detectTalkConsultStockRoute(distRoot, metadata.version, stockProfiles),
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

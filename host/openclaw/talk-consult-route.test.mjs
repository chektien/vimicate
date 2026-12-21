import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  blockedTalkConsultOverride, isTalkConsultRun, registerTalkConsultRoute, talkConsultCoreRoute, talkConsultModelOverride,
  talkConsultRoute, talkConsultStockRoute, TALK_CONSULT_HOOK_PRIORITY, TALK_ROUTE_METHOD,
} from './talk-consult-route.mjs';
import {
  detectTalkConsultCoreRoute, detectTalkConsultStockRoute, loadTalkConsultRuntime, talkConsultCoreRouteHashes, talkConsultImportClosure,
  talkConsultStockRouteShape,
  TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, TALK_CONSULT_STOCK_ROUTE_PROFILES,
} from './talk-consult-runtime.mjs';

const GLM = 'agent:main:direct:app:project:glm';
const OPUS = 'agent:main:direct:app:project:opus';
const CODEX = 'agent:main:direct:app:project:codex';
const CONSULT = 'talk-realtime-relay-consult-0b9c5a4e-7f1d-4a35-9d7e-1f2e3d4c5b6a';
const routes = {
  [GLM]: { provider: 'opencode', model: 'glm-5.3', runtime: 'openclaw' },
  [OPUS]: { provider: 'anthropic', model: 'claude-opus-5-5', runtime: 'claude-cli' },
  [CODEX]: { provider: 'openai', model: 'gpt-6.2-astra', runtime: 'codex' },
};

/** A fake plugin API with a fake pinned runtime. `state` is mutable so tests can change the route between hooks. */
function harness({ loadRuntime, guard = true, hookThrows = false, core = false, stock = false, coreRouteRequired = false } = {}) {
  const state = { routes: structuredClone(routes), entries: { [GLM]: { sessionId: 'glm-1' }, [OPUS]: { sessionId: 'opus-1' }, [CODEX]: { sessionId: 'codex-1' } } };
  const hooks = {};
  const options = {};
  const methods = {};
  const services = {};
  const calls = { resolve: 0, load: 0 };
  const api = {
    on: (name, handler, hookOptions) => { if (hookThrows) throw new Error('hook blocked'); hooks[name] = handler; options[name] = hookOptions; },
    registerService: service => { services[service.id] = service; },
    registerGatewayMethod: (name, handler, options) => { methods[name] = { handler, options }; },
    logger: { warn() {} },
    runtime: {
      config: { current: () => ({ plugins: { entries: { 'vimicate-history-family': { hooks: { allowConversationAccess: guard } } } } }) },
      agent: { session: { getSessionEntryAsync: async ({ sessionKey }) => state.entries[sessionKey] } },
    },
  };
  registerTalkConsultRoute(api, {
    packageRoot: '/unused',
    loadRuntime: loadRuntime ?? (async () => {
      calls.load += 1;
      return { coreSessionRoute: core, stockSessionRoute: stock, coreRouteRequired, resolveSessionRoute: async ({ sessionKey }) => { calls.resolve += 1; return state.routes[sessionKey]; } };
    }),
    loadDescribe: async () => async ({ params, respond }) => {
      if (state.entries[params.key]) respond(true, { session: { key: params.key, sessionId: state.entries[params.key].sessionId } });
      else respond(false, undefined, { code: 'NOT_FOUND', message: 'Session not found.' });
    },
  });
  const read = async params => {
    let result;
    await methods[TALK_ROUTE_METHOD].handler({ params, respond: (ok, payload, error) => { result = { ok, payload, error }; } });
    return result;
  };
  return { state, hooks, options, methods, services, calls, read, api };
}

const ctx = (sessionKey, sessionId, extra = {}) => ({ runId: CONSULT, agentId: 'main', sessionKey, sessionId, ...extra });
const thread = (provider, model) => ({ providerOverride: provider, modelOverride: model, fallbacksOverride: [] });
const blocked = reason => ({ providerOverride: 'vimicate-live-voice', modelOverride: `blocked-${reason}`, fallbacksOverride: [] });

test('matches only Talk consult run ids', () => {
  for (const runId of [CONSULT, 'talk-realtime-consult-1']) assert.equal(isTalkConsultRun(runId), true);
  for (const runId of ['run-1', 'xtalk-realtime-consult-1', 'talk-realtime-relay-1', undefined, 7]) assert.equal(isTalkConsultRun(runId), false);
});

test('policy admits only the embedded runtime with no auth pin and no model lock', () => {
  assert.deepEqual(talkConsultRoute(routes[GLM], { sessionId: 'glm-1' }), { ...routes[GLM], delegation: { available: true } });
  assert.equal(talkConsultRoute(routes[OPUS], {}).delegation.reason, 'runtime-unsupported');
  assert.equal(talkConsultRoute(routes[CODEX], {}).delegation.reason, 'runtime-unsupported');
  assert.equal(talkConsultRoute({ ...routes[GLM], acp: true }, {}).delegation.reason, 'runtime-unsupported');
  for (const source of ['user', 'auto', 'user-link', undefined]) {
    assert.equal(talkConsultRoute(routes[GLM], { authProfileOverride: 'opencode:beta', authProfileOverrideSource: source }).delegation.reason, 'auth-profile-pinned');
  }
  assert.equal(talkConsultRoute(routes[GLM], { modelSelectionLocked: true }).delegation.reason, 'model-selection-locked');
  for (const selection of [undefined, {}, { ...routes[GLM], runtime: '' }, { ...routes[GLM], model: 42 }]) {
    assert.deepEqual(talkConsultRoute(selection, {}), { delegation: { available: false, reason: 'unresolved' } });
  }
});

test('an admitted route always overrides, even when the run already has the thread model', () => {
  assert.deepEqual(talkConsultModelOverride(talkConsultRoute(routes[GLM], {})), thread('opencode', 'glm-5.3'));
  assert.deepEqual(talkConsultModelOverride(talkConsultRoute(routes[OPUS], {})), blocked('runtime-unsupported'));
  assert.deepEqual(talkConsultModelOverride(undefined), blocked('unresolved'));
  assert.deepEqual(blockedTalkConsultOverride(), blocked('unresolved'));
});

test('registers one before_model_resolve hook at the highest priority and no before_agent_run gate', () => {
  const { hooks, options } = harness();
  assert.deepEqual(Object.keys(hooks), ['before_model_resolve']);
  assert.equal(options.before_model_resolve.priority, TALK_CONSULT_HOOK_PRIORITY);
  assert.equal(TALK_CONSULT_HOOK_PRIORITY, Number.MAX_SAFE_INTEGER);
});

test('the hook never touches other runs and never loads the runtime for them', async () => {
  const { hooks, calls } = harness();
  assert.equal(await hooks.before_model_resolve({}, { ...ctx(OPUS, 'opus-1'), runId: 'run-typed-1' }), undefined);
  assert.equal(await hooks.before_model_resolve({}, { sessionKey: GLM }), undefined);
  assert.equal(await hooks.before_model_resolve({}, undefined), undefined);
  assert.deepEqual(calls, { resolve: 0, load: 0 });
});

test('admitted consults keep the thread model with no fallback, including when it already matches', async () => {
  const { hooks } = harness();
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1', { modelProviderId: 'openai', modelId: 'gpt-6.2-astra' })), thread('opencode', 'glm-5.3'));
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1', { modelProviderId: 'opencode', modelId: 'glm-5.3' })), thread('opencode', 'glm-5.3'));
});

test('every non-admitted consult resolves to the reserved route', async () => {
  const { hooks, state } = harness();
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(OPUS, 'opus-1')), blocked('runtime-unsupported'));
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(CODEX, 'codex-1')), blocked('runtime-unsupported'));
  state.entries[GLM].authProfileOverride = 'opencode:beta';
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('auth-profile-pinned'));
  delete state.entries[GLM].authProfileOverride;
  state.routes[GLM] = { ...routes[GLM], acp: true };
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('runtime-unsupported'));
  state.routes[GLM] = { provider: 'opencode', model: 'glm-5.3', runtime: 'mystery' };
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('runtime-unsupported'));
});

test('a session reset, missing context or a foreign agent blocks the consult', async () => {
  const { hooks, state } = harness();
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-0')), blocked('unresolved'));
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, undefined)), blocked('unresolved'));
  assert.deepEqual(await hooks.before_model_resolve({}, { runId: CONSULT }), blocked('unresolved'));
  assert.deepEqual(await hooks.before_model_resolve({}, { ...ctx(GLM, 'glm-1'), agentId: 'other' }), blocked('unresolved'));
  delete state.entries[GLM];
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
});

test('a runtime load failure or unaudited version blocks every consult and is retried', async () => {
  let attempts = 0;
  const { hooks, read } = harness({ loadRuntime: async () => { attempts += 1; throw new Error('Talk consult route runtime: unaudited OpenClaw runtime'); } });
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
  assert.equal(attempts, 2);
  assert.deepEqual((await read({ sessionKey: GLM })).payload.enforcement, { active: false, reason: 'runtime-unavailable' });
});

test('a resolver or store that throws, or returns no runtime, blocks instead of failing open', async () => {
  for (const resolveSessionRoute of [async () => { throw new Error('boom'); }, async () => ({ provider: 'opencode', model: 'glm-5.3' })]) {
    const { hooks } = harness({ loadRuntime: async () => ({ resolveSessionRoute }) });
    assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
  }
  const { hooks, api } = harness();
  api.runtime.agent.session.getSessionEntryAsync = async () => { throw new Error('store down'); };
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
});

/** OpenClaw's before_model_resolve merge (`hooks-DLNfEDTL.mjs:565-566`, `:1078-1082`): highest priority first, first defined value wins. */
async function fakeMerge(registered, event, context) {
  let merged;
  for (const hook of [...registered].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
    const result = await hook.handler(event, context);
    if (result === undefined || result === null) continue;
    merged = { modelOverride: merged?.modelOverride ?? result.modelOverride, providerOverride: merged?.providerOverride ?? result.providerOverride,
      fallbacksOverride: merged?.fallbacksOverride ?? (result.fallbacksOverride === undefined ? undefined : Array.isArray(result.fallbacksOverride) ? result.fallbacksOverride : []) };
  }
  return merged;
}

test('the guard wins a competing high-priority routing hook in the merge', async () => {
  const { hooks, options } = harness();
  const ours = { pluginId: 'vimicate-history-family', priority: options.before_model_resolve.priority, handler: hooks.before_model_resolve };
  const other = { pluginId: 'other', priority: 1_000_000, handler: async () => ({ providerOverride: 'openai', modelOverride: 'gpt-6.2-astra', fallbacksOverride: ['openai/gpt-5'] }) };
  assert.deepEqual(await fakeMerge([other, ours], { prompt: 'x' }, ctx(GLM, 'glm-1')), { ...thread('opencode', 'glm-5.3') });
  assert.deepEqual(await fakeMerge([other, ours], { prompt: 'x' }, ctx(OPUS, 'opus-1')), { ...blocked('runtime-unsupported') });
});

test('route.read projects the same decision and reports enforcement for a visible session', async () => {
  const { read, methods, state } = harness();
  assert.equal(methods[TALK_ROUTE_METHOD].options.scope, 'operator.read');
  assert.deepEqual((await read({ sessionKey: GLM })).payload, { sessionKey: GLM, found: true, sessionId: 'glm-1',
    contract: 'talk-consult-route-v2', ...routes[GLM], delegation: { available: true }, enforcement: { active: true } });
  const opus = (await read({ sessionKey: OPUS })).payload;
  assert.deepEqual([opus.delegation, opus.enforcement], [{ available: false, reason: 'runtime-unsupported' }, { active: true }]);
  state.entries[GLM].modelSelectionLocked = true;
  const locked = (await read({ sessionKey: GLM })).payload;
  assert.deepEqual([locked.delegation, locked.enforcement], [{ available: false, reason: 'model-selection-locked' }, { active: false, reason: 'model-selection-locked' }]);
  assert.deepEqual((await read({ sessionKey: 'agent:main:direct:missing' })).payload, { sessionKey: 'agent:main:direct:missing', found: false });
  for (const params of [{}, { sessionKey: 'main' }, { sessionKey: GLM, extra: 1 }, { sessionKey: `${GLM}\n` }]) {
    assert.equal((await read(params)).error.code, 'INVALID_REQUEST');
  }
});

test('route.read reports inactive enforcement without the grant or when the hook could not register', async () => {
  assert.deepEqual((await harness({ guard: false }).read({ sessionKey: GLM })).payload.enforcement, { active: false, reason: 'hook-grant-missing' });
  assert.deepEqual((await harness({ hookThrows: true }).read({ sessionKey: GLM })).payload.enforcement, { active: false, reason: 'hook-not-registered' });
});

test('on a core that owns the route, the hook never overrides a consult on any thread', async () => {
  const { hooks, state } = harness({ core: true });
  for (const key of [GLM, OPUS, CODEX]) {
    assert.equal(await hooks.before_model_resolve({}, ctx(key, state.entries[key].sessionId)), undefined, key);
  }
  state.entries[GLM].authProfileOverride = 'opencode:beta';
  assert.equal(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), undefined);
  state.routes[GLM] = { ...routes[GLM], acp: true };
  state.entries[GLM].modelSelectionLocked = true;
  // ACP and locked threads are refused by the core itself, so no reserved route is needed.
  assert.equal(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), undefined);
});

test('route.read on a core that owns the route reports its policy and core enforcement', async () => {
  const { read, state } = harness({ core: true, guard: false });
  const reads = async () => Object.fromEntries(await Promise.all([GLM, OPUS, CODEX].map(async key => [key, (await read({ sessionKey: key })).payload])));
  let payloads = await reads();
  for (const key of [GLM, OPUS, CODEX]) {
    // The hook grant is irrelevant here: the core, not this guard, keeps the route.
    assert.deepEqual(payloads[key], { sessionKey: key, found: true, sessionId: state.entries[key].sessionId, contract: 'talk-consult-route-v2',
      ...routes[key], delegation: { available: true }, enforcement: { active: true, reason: 'core-session-route' } }, key);
  }
  state.entries[GLM].authProfileOverride = 'opencode:beta';
  state.routes[OPUS] = { ...routes[OPUS], acp: true };
  state.entries[CODEX].modelSelectionLocked = true;
  payloads = await reads();
  assert.deepEqual(payloads[GLM].delegation, { available: true });
  assert.deepEqual(payloads[OPUS].delegation, { available: false, reason: 'runtime-unsupported' });
  assert.deepEqual(payloads[CODEX].delegation, { available: false, reason: 'model-selection-locked' });
  for (const key of [GLM, OPUS, CODEX]) assert.deepEqual(payloads[key].enforcement, { active: true, reason: 'core-session-route' });
  assert.deepEqual(talkConsultCoreRoute(undefined, {}), { delegation: { available: false, reason: 'unresolved' } });
});

test('a stock core keeps the fail-closed guard and today\'s route.read', async () => {
  const { hooks, read } = harness({ core: false });
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(OPUS, 'opus-1')), blocked('runtime-unsupported'));
  assert.deepEqual(await hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), thread('opencode', 'glm-5.3'));
  assert.deepEqual((await read({ sessionKey: OPUS })).payload.enforcement, { active: true });
});

test('the pinned runtime warms at service start', async () => {
  const { services, calls } = harness();
  await services['vimicate-talk-consult-route'].start();
  assert.equal(calls.load, 1);
});

test('the installed OpenClaw hook runner lets the guard win a competing hook', {
  skip: !process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT,
}, async () => {
  const root = await fs.realpath(process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT);
  const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (version !== '2026.11.7') return;
  const { t: createHookRunner } = createRequire(path.join(root, 'package.json'))(path.join(root, 'dist', 'hooks-DLNfEDTL.mjs'));
  const { hooks, options } = harness();
  const typedHooks = [
    { pluginId: 'other', hookName: 'before_model_resolve', priority: 1_000_000, handler: async () => ({ providerOverride: 'openai', modelOverride: 'gpt-6.2-astra', fallbacksOverride: ['openai/gpt-5'] }) },
    { pluginId: 'vimicate-history-family', hookName: 'before_model_resolve', priority: options.before_model_resolve.priority, handler: hooks.before_model_resolve },
  ];
  const runner = createHookRunner({ typedHooks }, { logger: { debug() {}, info() {}, warn() {}, error() {} } });
  assert.deepEqual(await runner.runBeforeModelResolve({ prompt: 'x' }, ctx(GLM, 'glm-1')), thread('opencode', 'glm-5.3'));
  assert.deepEqual(await runner.runBeforeModelResolve({ prompt: 'x' }, ctx(OPUS, 'opus-1')), blocked('runtime-unsupported'));
});

async function fakePackage(t, version = '2026.11.7') {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-talk-route-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'dist', 'plugin-sdk'), { recursive: true });
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  const files = {
    'projection.mjs': 'import { a } from "./shared.mjs";\n// import { x } from "./not-a-module.mjs" inside a comment is ignored\nexport { a as i };\n',
    'acp.mjs': 'import "./shared.mjs";\nexport const r = 1;\n',
    'plugin-sdk/model.js': 'export * from "../shared.mjs";\n',
    'shared.mjs': 'export const a = 1;\n',
  };
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, 'dist', name), text);
  const closure = await talkConsultImportClosure(path.join(root, 'dist'), ['projection.mjs', 'acp.mjs', 'plugin-sdk/model.js']);
  const hash = name => crypto.createHash('sha256').update(files[name]).digest('hex');
  const profiles = { '2026.11.7': { entries: { projection: ['projection.mjs', 'i', hash('projection.mjs')], acpMeta: ['acp.mjs', 'r', hash('acp.mjs')],
    modelRef: ['plugin-sdk/model.js', 'resolveSessionModelRef', hash('plugin-sdk/model.js')] }, closure: { files: closure.files, digest: closure.digest } } };
  return { root, profiles, closure };
}

test('the runtime loader verifies the version, entry hashes and the whole static closure before loading', async t => {
  const { root, profiles, closure } = await fakePackage(t);
  assert.equal(closure.files, 4);
  const modules = {
    projection: () => ({ agentRuntime: { id: 'openclaw' } }), acp: async () => null, model: () => ({ provider: 'opencode', model: 'glm-5.3' }),
  };
  const requireFrom = file => ({
    [path.join(root, 'dist', 'projection.mjs')]: { i: modules.projection },
    [path.join(root, 'dist', 'acp.mjs')]: { r: modules.acp },
    [path.join(root, 'dist', 'plugin-sdk/model.js')]: { resolveSessionModelRef: modules.model },
  })[file];
  const runtime = await loadTalkConsultRuntime(root, { profiles, requireFrom });
  assert.deepEqual(await runtime.resolveSessionRoute({ cfg: {}, agentId: 'main', sessionKey: GLM, entry: { sessionId: 'glm-1' } }),
    { provider: 'opencode', model: 'glm-5.3', runtime: 'openclaw', acp: false });
  // A changed module anywhere in the closure refuses, as does an unaudited version or a missing export.
  await fs.appendFile(path.join(root, 'dist', 'shared.mjs'), '// drift\n');
  await assert.rejects(loadTalkConsultRuntime(root, { profiles, requireFrom }), /import closure integrity mismatch/u);
  await assert.rejects(loadTalkConsultRuntime(root, { profiles: {}, requireFrom }), /unaudited OpenClaw runtime/u);
});

test('a parser-audited closure checks a transitive import hidden on a minified line', async t => {
  const { root, profiles } = await fakePackage(t);
  const dist = path.join(root, 'dist');
  const profile = profiles['2026.11.7'];
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const projection = 'import{a}from"./shared.mjs";import"./hidden.mjs";export{a as i};';
  await fs.writeFile(path.join(dist, 'projection.mjs'), projection);
  await fs.writeFile(path.join(dist, 'hidden.mjs'), 'import "./leaf.mjs";');
  await fs.writeFile(path.join(dist, 'leaf.mjs'), 'export const value=1;');
  profile.entries.projection[2] = hash(projection);
  const paths = ['acp.mjs', 'hidden.mjs', 'leaf.mjs', 'plugin-sdk/model.js', 'projection.mjs', 'shared.mjs'];
  const hashes = await Promise.all(paths.map(async name => [name, hash(await fs.readFile(path.join(dist, name)))]));
  const script = fileURLToPath(new URL('./audit-talk-static-imports.mjs', import.meta.url));
  const audited = JSON.parse(execFileSync(process.execPath, ['--experimental-vm-modules', script, dist,
    'projection.mjs', 'acp.mjs', 'plugin-sdk/model.js'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.deepEqual(audited, { paths, files: hashes.length, digest: hash(JSON.stringify(hashes)) });
  profile.closure = audited;
  const requireFrom = () => ({ i: () => ({}), r: () => null, resolveSessionModelRef: () => ({}) });
  assert.equal((await loadTalkConsultRuntime(root, { profiles, requireFrom })).version, '2026.11.7');
  await assert.rejects(loadTalkConsultRuntime(root, { profiles: { '2026.11.7': {
    ...profile, closure: { ...profile.closure, paths: [...paths.slice(0, -1), '../outside.mjs'] },
  } }, requireFrom }), /escapes the package/u);
  await fs.writeFile(path.join(dist, 'leaf.mjs'), 'export const value=2;');
  let loaded = false;
  await assert.rejects(loadTalkConsultRuntime(root, { profiles, requireFrom: () => { loaded = true; } }), /import closure integrity mismatch/u);
  assert.equal(loaded, false);
});

test('the runtime loader refuses a changed entry, a missing export and an escaping import', async t => {
  const { root, profiles } = await fakePackage(t);
  await assert.rejects(loadTalkConsultRuntime(root, { profiles, requireFrom: () => ({}) }), /export unavailable/u);
  await fs.appendFile(path.join(root, 'dist', 'acp.mjs'), '// drift\n');
  await assert.rejects(loadTalkConsultRuntime(root, { profiles, requireFrom: () => ({}) }), /integrity mismatch: acp\.mjs/u);
  await fs.writeFile(path.join(root, 'dist', 'acp.mjs'), 'import "../../outside.mjs";\n');
  await assert.rejects(talkConsultImportClosure(path.join(root, 'dist'), ['acp.mjs']), /escapes the package/u);
});

test('an installed package loads only when its version is audited', {
  skip: !process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT,
}, async () => {
  const root = process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT;
  const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version)) assert.equal((await loadTalkConsultRuntime(root)).version, version);
  else await assert.rejects(loadTalkConsultRuntime(root), /unaudited OpenClaw runtime/u);
});

test('the core route is recognised only by its exact audited owner bytes', async t => {
  const { root, profiles } = await fakePackage(t);
  const owners = { 'core-a.mjs': 'export const a = 1;\n', 'nested/core-b.js': 'export const b = 2;\n' };
  await fs.mkdir(path.join(root, 'dist', 'nested'), { recursive: true });
  for (const [name, text] of Object.entries(owners)) await fs.writeFile(path.join(root, 'dist', name), text);
  const pinned = Object.fromEntries(Object.entries(owners).map(([name, text]) => [name, crypto.createHash('sha256').update(text).digest('hex')]));
  const requireFrom = file => ({
    [path.join(root, 'dist', 'projection.mjs')]: { i: () => ({}) },
    [path.join(root, 'dist', 'acp.mjs')]: { r: async () => null },
    [path.join(root, 'dist', 'plugin-sdk/model.js')]: { resolveSessionModelRef: () => ({}) },
  })[file];
  const load = coreProfiles => loadTalkConsultRuntime(root, { profiles, coreProfiles, requireFrom });
  assert.equal((await load({ '2026.11.7': pinned })).coreSessionRoute, true);
  // A profile without exact owner pins never qualifies, whatever the version.
  for (const profile of ['audited-release', {}, { 'core-a.mjs': 'not-a-hash' }, true]) {
    assert.equal((await load({ '2026.11.7': profile })).coreSessionRoute, false);
  }
  // Stock bytes, an unaudited version or a missing owner keep the fail-closed guard.
  assert.equal((await load({})).coreSessionRoute, false);
  assert.equal((await load({ '2026.11.6': pinned })).coreSessionRoute, false);
  assert.equal((await load({ '2026.11.7': { ...pinned, 'missing.mjs': pinned['core-a.mjs'] } })).coreSessionRoute, false);
  assert.equal((await load({ '2026.11.7': { '../escape.mjs': pinned['core-a.mjs'] } })).coreSessionRoute, false);
  await fs.appendFile(path.join(root, 'dist', 'nested/core-b.js'), '// drift\n');
  assert.equal((await load({ '2026.11.7': pinned })).coreSessionRoute, false);
});

test('the shipped core route pin names the exact 2026.11.7 backport owners', () => {
  // 12.6, 12.7, 12.10, 12.11, 12.13, 12.14 and 12.15 have their Talk publishers recorded, and their profile tests pin the owners.
  assert.deepEqual(Object.keys(TALK_CONSULT_CORE_ROUTE_PROFILES),
    ['2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);
  const owners = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.11.7'];
  assert.equal(Object.keys(owners).length, 7);
  for (const hash of Object.values(owners)) assert.match(hash, /^[0-9a-f]{64}$/u);
});

test('an installed package reports whether its core owns the Talk consult route', {
  skip: !process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT,
}, async () => {
  const root = await fs.realpath(process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT);
  const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (!Object.hasOwn(TALK_CONSULT_RUNTIME_PROFILES, version)) return;
  const expected = await detectTalkConsultCoreRoute(path.join(root, 'dist'), version);
  console.log(JSON.stringify({ talkConsultCoreRoute: expected, version }));
  assert.equal((await loadTalkConsultRuntime(root)).coreSessionRoute, expected);
});

test('a release that requires its core route refuses Live Voice on stock or mixed owners, whatever the grant', async () => {
  for (const guard of [true, false]) {
    const { hooks, read, calls } = harness({ guard, coreRouteRequired: true });
    for (const [key, id] of [[GLM, 'glm-1'], [OPUS, 'opus-1'], [CODEX, 'codex-1']]) {
      assert.deepEqual(await hooks.before_model_resolve({}, ctx(key, id)), blocked('core-route-unverified'));
      const { ok, payload } = await read({ sessionKey: key });
      assert.equal(ok, true);
      assert.deepEqual(payload.delegation, { available: false, reason: 'core-route-unverified' });
      assert.deepEqual(payload.enforcement, { active: false, reason: 'runtime-unavailable' });
      assert.equal(payload.model, routes[key].model);
    }
    // Ordinary runs are untouched, and the hook never reads a thread to refuse a consult.
    assert.equal(await hooks.before_model_resolve({}, { ...ctx(GLM, 'glm-1'), runId: 'run-1' }), undefined);
    assert.equal(calls.resolve, 3);
  }
});

test('a release that requires its core route admits Live Voice on its exact core owners without the grant', async () => {
  const { hooks, read } = harness({ guard: false, core: true, coreRouteRequired: true });
  for (const [key, id] of [[GLM, 'glm-1'], [OPUS, 'opus-1'], [CODEX, 'codex-1']]) {
    assert.equal(await hooks.before_model_resolve({}, ctx(key, id)), undefined);
    const { payload } = await read({ sessionKey: key });
    assert.deepEqual(payload.delegation, { available: true });
    assert.deepEqual(payload.enforcement, { active: true, reason: 'core-session-route' });
  }
});

// The stock session route (openclaw#199379). A probe of stock npm 2026.12.7 and 2026.12.10 on 13 December 2026, and of
// 2026.12.11 on 14 December, 2026.12.13 on 17 December, 2026.12.14 on 18 December and 2026.12.15 on 19 December, ran a Talk consult on its thread's own provider, model, runtime and pinned auth profile. The plugin refuses ACP-bound
// threads itself. See TALK_CONSULT_STOCK_ROUTE_PROFILES.
test('a stock session route admits embedded, Claude CLI and Codex threads without the grant and never overrides', async () => {
  const { hooks, read, state, calls } = harness({ guard: false, stock: true, coreRouteRequired: true });
  for (const [key, id] of [[GLM, 'glm-1'], [OPUS, 'opus-1'], [CODEX, 'codex-1']]) {
    assert.equal(await hooks.before_model_resolve({}, ctx(key, id)), undefined, key);
    assert.deepEqual((await read({ sessionKey: key })).payload, { sessionKey: key, found: true, sessionId: id, contract: 'talk-consult-route-v2',
      ...routes[key], delegation: { available: true }, enforcement: { active: true, reason: 'stock-session-route' } }, key);
  }
  // Stock carries the thread's pinned auth profile like a typed turn, so a pin no longer refuses.
  state.entries[GLM].authProfileOverride = 'opencode:beta';
  assert.deepEqual((await read({ sessionKey: GLM })).payload.delegation, { available: true });
  // The hook decides without reading a thread: only the three reads resolved a route.
  assert.equal(calls.resolve, 4);
});

test('a stock session route refuses the whole call on ACP-bound, locked and unresolved threads', async () => {
  const { hooks, read, state } = harness({ stock: true, coreRouteRequired: true });
  state.routes[OPUS] = { ...routes[OPUS], acp: true };
  state.entries[CODEX].modelSelectionLocked = true;
  state.routes[GLM] = { provider: 'opencode', model: 'glm-5.3' };
  const expected = { [OPUS]: 'acp-session', [CODEX]: 'model-selection-locked', [GLM]: 'unresolved' };
  for (const [key, reason] of Object.entries(expected)) {
    const { payload } = await read({ sessionKey: key });
    assert.deepEqual([payload.delegation, payload.enforcement], [{ available: false, reason }, { active: false, reason }], key);
  }
  assert.deepEqual([(await read({ sessionKey: OPUS })).payload.model, (await read({ sessionKey: OPUS })).payload.runtime], ['claude-opus-5-5', 'claude-cli']);
  // The refusal is per thread: once the thread resolves again it is admitted. The hook never overrides, with or without the grant.
  state.routes[GLM] = routes[GLM];
  assert.deepEqual((await read({ sessionKey: GLM })).payload.enforcement, { active: true, reason: 'stock-session-route' });
  for (const key of [GLM, OPUS, CODEX]) assert.equal(await hooks.before_model_resolve({}, ctx(key, state.entries[key].sessionId)), undefined, key);
});

test('the exact core route wins over a stock shape, and a failed load still refuses', async () => {
  const { read, state } = harness({ core: true, stock: true, coreRouteRequired: true });
  state.routes[OPUS] = { ...routes[OPUS], acp: true };
  const { payload } = await read({ sessionKey: OPUS });
  // The core refuses the ACP consult itself, so a talk-only call stays allowed there.
  assert.deepEqual([payload.delegation, payload.enforcement], [{ available: false, reason: 'runtime-unsupported' }, { active: true, reason: 'core-session-route' }]);
  const failed = harness({ guard: false, loadRuntime: async () => { throw new Error('closure drift'); } });
  assert.deepEqual((await failed.read({ sessionKey: GLM })).payload.enforcement, { active: false, reason: 'hook-grant-missing' });
  assert.deepEqual(await failed.hooks.before_model_resolve({}, ctx(GLM, 'glm-1')), blocked('unresolved'));
});

test('the stock route policy differs from the core policy only for ACP-bound threads', () => {
  const entry = { sessionId: 's', authProfileOverride: 'opencode:beta' };
  for (const selection of [routes[GLM], routes[OPUS], routes[CODEX], undefined, { provider: 'x', model: 'y' }]) {
    assert.deepEqual(talkConsultStockRoute(selection, entry), talkConsultCoreRoute(selection, entry));
    assert.deepEqual(talkConsultStockRoute(selection, { ...entry, modelSelectionLocked: true }), talkConsultCoreRoute(selection, { ...entry, modelSelectionLocked: true }));
  }
  assert.deepEqual(talkConsultStockRoute({ ...routes[OPUS], acp: true }, {}), { ...routes[OPUS], delegation: { available: false, reason: 'acp-session' } });
  // A lock is reported before the ACP binding, as on the core route.
  assert.deepEqual(talkConsultStockRoute({ ...routes[OPUS], acp: true }, { modelSelectionLocked: true }).delegation, { available: false, reason: 'model-selection-locked' });
  // Direct acp-antigravity model chats (not ACP-bound sessions) are admitted on both stock and core session routes.
  const directAcpModel = { provider: 'acp-antigravity', model: 'gemini-4-neon', runtime: 'openclaw', acp: false };
  assert.deepEqual(talkConsultStockRoute(directAcpModel, entry), { provider: 'acp-antigravity', model: 'gemini-4-neon', runtime: 'openclaw', delegation: { available: true } });
  assert.deepEqual(talkConsultCoreRoute(directAcpModel, entry), { provider: 'acp-antigravity', model: 'gemini-4-neon', runtime: 'openclaw', delegation: { available: true } });
  assert.deepEqual(talkConsultStockRoute({ ...directAcpModel, acp: true }, entry).delegation, { available: false, reason: 'acp-session' });
  assert.deepEqual(talkConsultCoreRoute({ ...directAcpModel, acp: true }, entry).delegation, { available: false, reason: 'runtime-unsupported' });
});

/** A minimal owner with the module layout and minified shape of the stock 12.7 and 12.10 handlers. */
const STOCK_OWNER = ['import{x}from"./x.mjs";import{t as withSessionTurn}from"./session-controller.admission-DH2C955I.mjs";',
  '//!src/gateway/talk/client-agent-runtime.ts',
  'const loadTalkAgentExecution=createLazyRuntimeModule(async()=>{const[e,t,{withTalkConsultPublishedRuntime:i}]=await Promise.all([import(`./agent-command-BtmaYRGe.mjs`),'
    + 'import(`./runtime-BGiS03Rl.mjs`),import(`./client-agent-runtime-dispatch-AlbJ2kYx.mjs`)]);return{agentCommandFromGatewayIngress:e.agentCommandFromGatewayIngress,'
    + 'defaultRuntime:t.defaultRuntime,withTalkConsultPublishedRuntime:i}});'
    + 'function createTalkClientAgentRuntime(e){const t=createPluginRuntime().agent;const runEmbeddedAgent=async t=>{const{agentId:r,sessionId:i,sessionKey:a,storePath:o}=t.sessionTarget??{};'
    + 'let c=i;return await withSessionTurn({sessionKey:a,sessionId:i,agentId:r,storePath:o},async(n,u)=>{const d={...t,abortSignal:u};try{const t=await loadTalkAgentExecution();'
    + 'const h=await t.withTalkConsultPublishedRuntime({agentId:r},'
    + 'h=>t.agentCommandFromGatewayIngress({message:d.prompt,agentId:r,sessionKey:a,sessionId:i,runId:d.runId,deliver:false,allowModelOverride:false,messageChannel:d.messageProvider,'
    + 'messageProvider:d.messageProvider,toolsAllow:d.toolsAllow,onSessionIdChanged:t=>{c=t}},t.defaultRuntime,void 0,h));return h}finally{d.abortSignal?.throwIfAborted()}})};return t}',
  '//!src/gateway/talk/client-tool-authority.ts',
  'function resolveTalkAgentConsultAuthority(e){return{senderIsOwner:false}}',
  '//!src/gateway/talk/client-agent-consult.ts',
  'function createTalkClientAgentConsultRunner(e){const runArgs=async()=>{const w=createTalkClientAgentRuntime({config:_,assertCurrent:f});const T=_.talk;'
    + 'return await E.run(()=>consultRealtimeVoiceAgentInSessionRuntime({cfg:_,agentRuntime:w,logger:e.context.logGateway}))};return runArgs}',
  '//!src/gateway/talk/client-relay.ts',
  'export{createTalkClientAgentConsultRunner as t};', ''].join('\n');

const TURN = 'return await withSessionTurn({sessionKey:a,sessionId:i,agentId:r,storePath:o';
/** Edits that move the consult off the bound session's turn. Each applies to the fixture and to the real 12.7 and 12.10 owners. */
const STOCK_ROUTE_EDITS = {
  'a model override is allowed': ['allowModelOverride:false,', 'allowModelOverride:true,'],
  'a truthy override policy': ['allowModelOverride:false,', 'allowModelOverride:!0,'],
  'no override policy': ['allowModelOverride:false,', ''],
  'a model of its own': ['allowModelOverride:false,', 'allowModelOverride:false,model:d.model,'],
  'a provider override': ['allowModelOverride:false,', 'allowModelOverride:false,providerOverride:`openai`,'],
  'a runtime of its own': ['deliver:false,', 'deliver:false,agentRuntime:d.runtime,'],
  'an auth profile of its own': ['deliver:false,', 'deliver:false,authProfileId:d.profile,'],
  'a computed option before the binding': ['message:d.prompt,', 'message:d.prompt,model:pick(d),'],
  'a spread after the override policy': ['allowModelOverride:false,', 'allowModelOverride:false,...d.overrides,'],
  'a spread before the binding': ['message:d.prompt,', 'message:d.prompt,...d.extra,'],
  'a quoted model key': ['allowModelOverride:false,', 'allowModelOverride:false,"model":d.model,'],
  'a computed model key': ['allowModelOverride:false,', 'allowModelOverride:false,[`model`]:d.model,'],
  'a shorthand model': ['allowModelOverride:false,', 'allowModelOverride:false,model,'],
  'a repeated session key': ['deliver:false,', 'deliver:false,sessionKey:d.k,'],
  'a later agent hidden between two regular expression literals': ['allowModelOverride:false,', 'allowModelOverride:false,zr:/"/,agentId:e.zz,zs:/"/,'],
  'a turn on a later session key hidden between two regular expression literals': ['withSessionTurn({sessionKey:a,', 'withSessionTurn({sessionKey:a,zr:/"/,sessionKey:l,zs:/"/,'],
  'another session key': ['agentId:r,sessionKey:a,sessionId:i,runId', 'agentId:r,sessionKey:l,sessionId:i,runId'],
  'another session id': ['agentId:r,sessionKey:a,sessionId:i,runId', 'agentId:r,sessionKey:a,sessionId:c,runId'],
  'a turn on another session key': ['withSessionTurn({sessionKey:a,', 'withSessionTurn({sessionKey:l,'],
  'the session key redeclared in the turn': ['const d={...t,abortSignal:u};', 'const d={...t,abortSignal:u};const a=d.k;'],
  'the session key reassigned in the turn': ['const d={...t,abortSignal:u};', 'const d={...t,abortSignal:u};a=d.k;'],
  'the session key shadowed by a parameter': ['h=>t.agentCommandFromGatewayIngress(', '(h,a)=>t.agentCommandFromGatewayIngress('],
  'the agent command outside the turn': ['async(n,u)=>{const d=', 'async(n,u)=>n),await(async(n,u)=>{const d='],
  'the execution loaded elsewhere': ['const t=await loadTalkAgentExecution();', 'const t=await loadOtherExecution();'],
  'the ingress rebound to another export': ['agentCommandFromGatewayIngress:e.agentCommandFromGatewayIngress', 'agentCommandFromGatewayIngress:e.agentCommand'],
  'the ingress from another chunk': [/import\(`\.\/agent-command-([\w-]+)\.mjs`\)/u, 'import(`./other-$1.mjs`)'],
  'a local turn helper': ['function createTalkClientAgentRuntime(', 'const withSessionTurn=(a,b)=>b();function createTalkClientAgentRuntime('],
  'no bound session turn': [TURN, TURN.replace('withSessionTurn', 'withAnyTurn')],
  'the older embedded run inside the turn': ['h=>t.agentCommandFromGatewayIngress(', 'h=>t.runEmbeddedAgent('],
  'a second agent command': ['h=>t.agentCommandFromGatewayIngress(', 'h=>t.agentCommandFromGatewayIngress({message:d.prompt}),t.agentCommandFromGatewayIngress('],
  'a runner on another runtime': ['agentRuntime:w,', 'agentRuntime:createPluginRuntime().agent,'],
  'a direct consult in the runner': ['const T=_.talk;', 'const T=_.talk;if(h)return await consultRealtimeVoiceAgent({cfg:_,args:h});'],
  'a direct embedded run in the runner': ['const T=_.talk;', 'const T=_.talk;if(h)return await createPluginRuntime().agent.runEmbeddedAgent({prompt:h});'],
  'a second runtime definition': ['function resolveTalkAgentConsultAuthority', 'function createTalkClientAgentRuntime(e){}function resolveTalkAgentConsultAuthority'],
  'no module markers to bound the runtime': [/\n\/\/!src\//gu, '\n// '],
  'no runner': ['function createTalkClientAgentConsultRunner(', 'function createOtherRunner('],
};

function assertEditsRefused(owner, label) {
  for (const [edit, [from, to]] of Object.entries(STOCK_ROUTE_EDITS)) {
    const text = owner.replace(from, to);
    assert.notEqual(text, owner, `${label}: ${edit} does not apply`);
    assert.equal(talkConsultStockRouteShape(text), false, `${label}: ${edit}`);
  }
}

/**
 * Inputs that made an earlier version of the scans grow quadratically (a 160,000-character word run took 12 s),
 * with the result each must give. Runs that fit the 32 KB region bound are scanned, bigger regions are refused
 * before any pattern scans them, and content outside the two regions is not scanned by any pattern that can backtrack.
 */
const STOCK_ROUTE_SLOW_INPUTS = {
  'a 6 MB run of word characters in the turn': [`const zz="${'W'.repeat(6e6)}";`, false],
  'a 20,000-character run of word characters in the turn': [`const zz="${'W'.repeat(2e4)}";`, true],
  'a 20,000-character run of word characters as code in the turn': [`zz=${'W'.repeat(2e4)};`, true],
  'a 6 MB run of destructuring starts in the turn': [`const zz="${'const['.repeat(1e6)}";`, false],
  'a 20,000-character run of destructuring starts in the turn': [`const zz="${'let{'.repeat(5e3)}";`, false],
  'a 20,000-character run of parameter list starts in the turn': [`const zz="${',a('.repeat(6600)}";`, true],
  'a 6 MB run of word characters outside the two regions': [null, true],
};

function assertBoundedInTime(owner, label) {
  const turn = 'const d={...t,abortSignal:u};';
  assert.ok(owner.includes(turn), `${label}: no turn anchor`);
  for (const [input, [extra, expected]] of Object.entries(STOCK_ROUTE_SLOW_INPUTS)) {
    const text = extra === null ? `${owner}\nconst zz="${'W'.repeat(6e6)}";\n` : owner.replace(turn, turn + extra);
    const started = performance.now();
    assert.equal(talkConsultStockRouteShape(text), expected, `${label}: ${input}`);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 250, `${label}: ${input} took ${elapsed.toFixed(1)} ms`);
  }
}

test('the stock route shape admits the stock owner and its publisher variant, and nothing that moves the work', () => {
  assert.equal(talkConsultStockRouteShape(STOCK_OWNER), true);
  // The agent repo's Talk publisher adds scalar options before the session binding, which keeps the route.
  assert.equal(talkConsultStockRouteShape(STOCK_OWNER.replace('message:d.prompt,', 'message:d.prompt,turnTag:`voice`,deferWorkspaceBootstrap:true,')), true);
  // A spread inside a nested option, or a harmless alias of the execution, adds no option of the call.
  assert.equal(talkConsultStockRouteShape(STOCK_OWNER.replace('deliver:false,', 'deliver:false,runContext:{...d.runContext},')), true);
  assert.equal(talkConsultStockRouteShape(STOCK_OWNER.replace('const h=await', 'const q=t;const h=await')), true);
  assertEditsRefused(STOCK_OWNER, 'fixture');
  for (const value of [undefined, null, '', 42]) assert.equal(talkConsultStockRouteShape(value), false);
});

test('the stock route scan reads a division or a comment and refuses anything that could be a regular expression literal', () => {
  const option = value => STOCK_OWNER.replace('deliver:false,', `deliver:false,${value},`);
  // The real owners divide a timeout by 1e3 inside the call options.
  assert.equal(talkConsultStockRouteShape(option('timeout:Math.ceil(d.timeoutMs/1e3)')), true);
  assert.equal(talkConsultStockRouteShape(option('timeout:d.limits[0]/2')), true);
  assert.equal(talkConsultStockRouteShape(option('timeout:/* @__PURE__ */d.timeout')), true);
  // A `/` after an operator, a bracket that can end a statement or a keyword may start a literal, so the shape fails.
  for (const value of ['zr:/x/', 'timeout:(d.t)/2', 'zr:void/"/', 'zr:[/x/]', 'zr:`${/x/}`']) assert.equal(talkConsultStockRouteShape(option(value)), false, value);
  assert.equal(talkConsultStockRouteShape(STOCK_OWNER.replace('const d={...t,abortSignal:u};', 'const d={...t,abortSignal:u};const zr=/\'/;')), false);
  // A property named like a keyword is still a name.
  assert.equal(talkConsultStockRouteShape(option('timeout:d.return/2')), true);
});

test('the stock route shape takes bounded time on large adversarial input', () => {
  assertBoundedInTime(STOCK_OWNER, 'fixture');
});

test('a stock route is detected only for a listed release whose real owner file keeps the shape', async t => {
  const { root, profiles } = await fakePackage(t, '2026.12.10');
  const dist = path.join(root, 'dist'), owner = 'handlers-fixture.mjs';
  const stockProfiles = { '2026.12.10': { owner } };
  await fs.writeFile(path.join(dist, owner), STOCK_OWNER);
  assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10', stockProfiles), true);
  // Unlisted, older and newer releases, a profile without a safe owner and the shipped table (other names) refuse.
  for (const version of ['2026.12.6', '2026.12.8', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15', '2026.11.11']) assert.equal(await detectTalkConsultStockRoute(dist, version, stockProfiles), false, version);
  for (const profile of [{}, { owner: '' }, { owner: '../handlers-fixture.mjs' }, { owner: path.join(dist, owner) }, { owner: 'a//b.mjs' }, true]) {
    assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10', { '2026.12.10': profile }), false, JSON.stringify(profile));
  }
  assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10'), false);
  assert.equal(await detectTalkConsultStockRoute(path.join(root, 'missing'), '2026.12.10', stockProfiles), false);
  // A symlinked or directory owner refuses, as does a changed shape.
  await fs.rename(path.join(dist, owner), path.join(dist, 'real.mjs'));
  await fs.symlink('real.mjs', path.join(dist, owner));
  assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10', stockProfiles), false);
  await fs.rm(path.join(dist, owner));
  await fs.mkdir(path.join(dist, owner));
  assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10', stockProfiles), false);
  await fs.rm(path.join(dist, owner), { recursive: true });
  await fs.writeFile(path.join(dist, owner), STOCK_OWNER.replace('allowModelOverride:false,', 'allowModelOverride:true,'));
  assert.equal(await detectTalkConsultStockRoute(dist, '2026.12.10', stockProfiles), false);
  // The loader reports it beside the core route, never instead of the closure check.
  await fs.writeFile(path.join(dist, owner), STOCK_OWNER);
  const requireFrom = () => ({ i: () => ({}), r: async () => null, resolveSessionModelRef: () => ({}) });
  const loaded = await loadTalkConsultRuntime(root, { profiles: { '2026.12.10': { ...profiles['2026.11.7'], coreRouteRequired: true } }, coreProfiles: {}, stockProfiles, requireFrom });
  assert.deepEqual([loaded.coreRouteRequired, loaded.coreSessionRoute, loaded.stockSessionRoute], [true, false, true]);
  await fs.appendFile(path.join(dist, 'shared.mjs'), '// drift\n');
  await assert.rejects(loadTalkConsultRuntime(root, { profiles: { '2026.12.10': profiles['2026.11.7'] }, stockProfiles, requireFrom }), /import closure integrity mismatch/u);
});

test('the shipped stock route table lists exactly 2026.12.7, 2026.12.10, 2026.12.11, 2026.12.13, 2026.12.14 and 2026.12.15 with their Talk handlers', () => {
  assert.deepEqual(Object.keys(TALK_CONSULT_STOCK_ROUTE_PROFILES), ['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);
  const handlers = { '2026.12.7': 'handlers-BxGKYs_M.mjs', '2026.12.10': 'handlers-DCAI00R7.mjs', '2026.12.11': 'handlers-DztDytir.mjs',
    '2026.12.13': 'handlers-DO5mAKKc.mjs', '2026.12.14': 'handlers-Dzn8Ye2M.mjs', '2026.12.15': 'handlers-BTy0oT0k.mjs' };
  for (const [version, { owner }] of Object.entries(TALK_CONSULT_STOCK_ROUTE_PROFILES)) {
    assert.equal(owner, handlers[version], version);
    assert.equal(TALK_CONSULT_RUNTIME_PROFILES[version]?.coreRouteRequired, true, version);
    // The publisher rewrites the same owner, so the core route pin names it too.
    assert.ok(Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES, version), version);
    assert.ok(Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES[version], owner), version);
  }
});

test('2026.11.11 pins all nine stock-Voice owners and needs its core route', () => {
  const owners = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.11.11'];
  assert.deepEqual(Object.keys(owners).sort(), ['agent-command-DGBN9SIu.mjs', 'agent-command-execution-identity-PMt3ZhXh.mjs',
    'agent-consult-tool-CCU5qa7O.mjs', 'attempt-execution.runtime-KZfVFdUi.mjs', 'extensions/openai/capability-catalog.js', 'handlers-DGJojO7U.mjs',
    'plugin-sdk/realtime-voice-provider.js', 'realtime-quicksilver-delegation-controller-DkeaYdq9.mjs', 'runs-CR9ARPeu.mjs']);
  for (const hash of Object.values(owners)) assert.match(hash, /^[0-9a-f]{64}$/u);
  const profile = TALK_CONSULT_RUNTIME_PROFILES['2026.11.11'];
  assert.equal(profile.coreRouteRequired, true);
  assert.equal(profile.closure.paths.length, 1885);
  assert.equal(new Set(profile.closure.paths).size, 1885);
  for (const [name] of Object.values(profile.entries)) assert.ok(profile.closure.paths.includes(name), name);
  // No Voice owner is inside the route-read closure, so the Voice composition alone leaves its digest unchanged.
  for (const name of Object.keys(owners)) assert.equal(profile.closure.paths.includes(name), false, name);
  assert.equal(TALK_CONSULT_RUNTIME_PROFILES['2026.11.7'].coreRouteRequired, undefined);
});

test('2026.12.3 pins the six Talk publisher owners and needs its core route', () => {
  const owners = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.3'];
  assert.deepEqual(Object.keys(owners).sort(), ['agent-command-CyCw9j4V.mjs', 'agent-consult-tool-CCU5qa7O.mjs', 'extensions/openai/capability-catalog.js',
    'handlers-0m6tcUqn.mjs', 'plugin-sdk/realtime-voice-provider.js', 'realtime-quicksilver-delegation-controller-CtlubxSI.mjs']);
  for (const hash of Object.values(owners)) assert.match(hash, /^[0-9a-f]{64}$/u);
  // The consult tool and its SDK re-export carry the same Talk bytes as on 11.11.
  for (const name of ['agent-consult-tool-CCU5qa7O.mjs']) assert.equal(owners[name], TALK_CONSULT_CORE_ROUTE_PROFILES['2026.11.11'][name], name);
  const profile = TALK_CONSULT_RUNTIME_PROFILES['2026.12.3'];
  assert.equal(profile.coreRouteRequired, true);
  assert.equal(profile.closure.paths.length, 1967);
  assert.equal(new Set(profile.closure.paths).size, 1967);
  for (const [name] of Object.values(profile.entries)) assert.ok(profile.closure.paths.includes(name), name);
  // Only the consult tool is inside the route-read closure, so core plus Talk has its own accepted digest.
  assert.deepEqual(Object.keys(owners).filter(name => profile.closure.paths.includes(name)), ['agent-consult-tool-CCU5qa7O.mjs']);
  assert.equal(profile.closure.accepted.length, 3);
  assert.equal(new Set(profile.closure.accepted.map(pin => pin.digest)).size, 3);
  // The three entries keep their 11.11 export bindings.
  assert.deepEqual(Object.values(profile.entries).map(([, name]) => name), Object.values(TALK_CONSULT_RUNTIME_PROFILES['2026.11.11'].entries).map(([, name]) => name));
});

test('2026.12.4 pins the six Talk publisher owners and needs its core route', () => {
  const owners = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.4'], older = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.3'];
  assert.deepEqual(Object.keys(owners).sort(), ['agent-command-uHjvtVqD.mjs', 'agent-consult-tool-CCU5qa7O.mjs', 'extensions/openai/capability-catalog.js',
    'handlers-M3tgXhcE.mjs', 'plugin-sdk/realtime-voice-provider.js', 'realtime-quicksilver-delegation-controller-CtlubxSI.mjs']);
  for (const hash of Object.values(owners)) assert.match(hash, /^[0-9a-f]{64}$/u);
  // Four owners keep their 12.3 names and 12.3 after bytes. agent-command and handlers changed upstream and are new pins.
  for (const name of ['agent-consult-tool-CCU5qa7O.mjs', 'plugin-sdk/realtime-voice-provider.js', 'realtime-quicksilver-delegation-controller-CtlubxSI.mjs',
    'extensions/openai/capability-catalog.js']) assert.equal(owners[name], older[name], name);
  assert.equal(Object.values(older).includes(owners['handlers-M3tgXhcE.mjs']), false);
  assert.equal(Object.values(older).includes(owners['agent-command-uHjvtVqD.mjs']), false);
  const profile = TALK_CONSULT_RUNTIME_PROFILES['2026.12.4'];
  assert.equal(profile.coreRouteRequired, true);
  assert.equal(profile.closure.paths.length, 1967);
  assert.equal(new Set(profile.closure.paths).size, 1967);
  assert.deepEqual(profile.closure.paths, [...profile.closure.paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  for (const [name] of Object.values(profile.entries)) assert.ok(profile.closure.paths.includes(name), name);
  assert.deepEqual(Object.keys(owners).filter(name => profile.closure.paths.includes(name)), ['agent-consult-tool-CCU5qa7O.mjs']);
  assert.equal(profile.closure.accepted.length, 3);
  assert.equal(new Set(profile.closure.accepted.map(pin => pin.digest)).size, 3);
  const digests = new Set(TALK_CONSULT_RUNTIME_PROFILES['2026.12.3'].closure.accepted.map(pin => pin.digest));
  for (const pin of profile.closure.accepted) assert.equal(digests.has(pin.digest), false, pin.digest);
  assert.deepEqual(Object.values(profile.entries).map(([, name]) => name), Object.values(TALK_CONSULT_RUNTIME_PROFILES['2026.12.3'].entries).map(([, name]) => name));
});

test('the nine-owner core route refuses stock, mixed and one-byte drift', async t => {
  const { root } = await fakePackage(t, '2026.11.11');
  const dist = path.join(root, 'dist');
  const names = Array.from({ length: 9 }, (_, index) => index === 8 ? 'plugin-sdk/voice.js' : `owner-${index}.mjs`);
  const write = (name, text) => fs.writeFile(path.join(dist, name), text);
  for (const name of names) await write(name, `export const stock = ${JSON.stringify(name)};\n`);
  const voice = name => `export const voice = ${JSON.stringify(name)};\n`;
  const pins = { '2026.11.11': Object.fromEntries(names.map(name => [name, crypto.createHash('sha256').update(voice(name)).digest('hex')])) };
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins), false);
  for (const name of names.slice(0, 8)) await write(name, voice(name));
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins), false);
  await write(names[8], voice(names[8]));
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins), true);
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.7', pins), false);
  await fs.appendFile(path.join(dist, names[3]), ' ');
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins), false);
});

test('a core-route owner may list a few audited hashes, and any other bytes, an empty list or a bad entry refuse', async t => {
  const { root } = await fakePackage(t, '2026.11.11');
  const dist = path.join(root, 'dist');
  const sha = text => crypto.createHash('sha256').update(text).digest('hex');
  const write = (name, text) => fs.writeFile(path.join(dist, name), text);
  await write('fixed.mjs', 'export const fixed = 1;\n');
  const older = 'export const owner = "older";\n', newer = 'export const owner = "newer";\n';
  const pins = list => ({ '2026.11.11': { 'fixed.mjs': sha('export const fixed = 1;\n'), 'owner.mjs': list } });
  const both = Object.freeze([sha(older), sha(newer)]);
  for (const text of [older, newer]) {
    await write('owner.mjs', text);
    assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins(both)), true, text);
  }
  await write('owner.mjs', 'export const owner = "other";\n');
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins(both)), false);
  await write('owner.mjs', older);
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins(sha(older))), true);
  assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins([sha(newer)])), false);
  // An uppercase hex digest is not an audited hash, alone or in a list.
  for (const bad of [[], [sha(older), 'not-a-hash'], [sha(older), sha(older)], [sha(older), 1], {}, sha(older).toUpperCase(), [sha(older).toUpperCase()]]) {
    assert.equal(await detectTalkConsultCoreRoute(dist, '2026.11.11', pins(bad)), false, JSON.stringify(bad));
  }
  assert.deepEqual(talkConsultCoreRouteHashes(sha(older)), [sha(older)]);
  assert.deepEqual(talkConsultCoreRouteHashes(both), both);
  for (const bad of [[], undefined, 'x', [sha(older), sha(older)], sha(older).toUpperCase()]) assert.deepEqual(talkConsultCoreRouteHashes(bad), []);
});

test('an accepted closure list admits only its exact digests over the pinned paths', async t => {
  const { root, closure } = await fakePackage(t, '2026.11.11');
  const profile = (await fakePackage(t)).profiles['2026.11.7'];
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  const paths = ['acp.mjs', 'plugin-sdk/model.js', 'projection.mjs', 'shared.mjs'];
  const requireFrom = () => ({ i: () => ({}), r: async () => null, resolveSessionModelRef: () => ({}) });
  const other = { files: closure.files, digest: hash('another composition') };
  const load = accepted => loadTalkConsultRuntime(root, { requireFrom, coreProfiles: {},
    profiles: { '2026.11.11': { ...profile, closure: { paths, accepted }, coreRouteRequired: true } } });
  const loaded = await load([other, { files: closure.files, digest: closure.digest }]);
  assert.equal(loaded.coreRouteRequired, true);
  assert.equal(loaded.coreSessionRoute, false);
  for (const accepted of [[other], [], undefined, [{ files: closure.files + 1, digest: closure.digest }]]) {
    await assert.rejects(load(accepted), /import closure integrity mismatch/u);
  }
  await fs.appendFile(path.join(root, 'dist', 'shared.mjs'), '// drift\n');
  await assert.rejects(load([{ files: closure.files, digest: closure.digest }]), /import closure integrity mismatch/u);
});

// Point OPENCLAW_TALK_PROFILE_BYTES at an installed-layout 2026.11.11 or 2026.12.3 to 2026.12.15 tree (stock or composed) to run the parser audit.
const talkBytes = process.env.OPENCLAW_TALK_PROFILE_BYTES;
test('12.15 resolves a direct acp-antigravity model without an ACP binding', { skip: !talkBytes }, async t => {
  const { version } = JSON.parse(await fs.readFile(path.join(talkBytes, 'package.json'), 'utf8'));
  if (version !== '2026.12.15') return t.skip('12.15 only');
  const runtime = await loadTalkConsultRuntime(talkBytes);
  const cfg = { agents: { defaults: { model: { primary: 'openai/gpt-4.1' } } } };
  const entry = { sessionId: 'direct-1', updatedAt: 1, providerOverride: 'acp-antigravity', modelOverride: 'gemini-4-neon' };
  const route = await runtime.resolveSessionRoute({ cfg, agentId: 'main', sessionKey: GLM, entry });
  assert.deepEqual(route, { provider: 'acp-antigravity', model: 'gemini-4-neon', runtime: 'openclaw', acp: false });
  const resolve = runtime.coreSessionRoute ? talkConsultCoreRoute : talkConsultStockRoute;
  assert.deepEqual(resolve(route, entry).delegation, { available: true });
});

test('the Talk closure of the supplied tree\'s release matches a parser audit of it', { skip: !talkBytes }, async () => {
  const { version } = JSON.parse(await fs.readFile(path.join(talkBytes, 'package.json'), 'utf8'));
  const profile = TALK_CONSULT_RUNTIME_PROFILES[version];
  assert.ok(profile?.closure?.paths, `no parser-audited Talk profile for ${version}`);
  const script = fileURLToPath(new URL('./audit-talk-static-imports.mjs', import.meta.url));
  const audited = JSON.parse(execFileSync(process.execPath, ['--experimental-vm-modules', script, path.join(talkBytes, 'dist'),
    ...Object.values(profile.entries).map(([name]) => name)], { timeout: 120000, maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.deepEqual(audited.paths, profile.closure.paths);
  assert.ok(profile.closure.accepted.some(pin => pin.files === audited.files && pin.digest === audited.digest), `unaccepted digest ${audited.digest}`);
  const core = await detectTalkConsultCoreRoute(path.join(talkBytes, 'dist'), version);
  // A stock or composed 12.7, 12.10, 12.11, 12.13, 12.14 or 12.15 tree keeps the stock session route. Earlier releases have none.
  const stock = await detectTalkConsultStockRoute(path.join(talkBytes, 'dist'), version);
  assert.equal(stock, Object.hasOwn(TALK_CONSULT_STOCK_ROUTE_PROFILES, version));
  console.log(JSON.stringify({ version, files: audited.files, digest: audited.digest, coreSessionRoute: core, stockSessionRoute: stock }));
});

test('the real 12.7, 12.10, 12.11, 12.13, 12.14 or 12.15 Talk owner of the supplied tree refuses every edit that moves the work', { skip: !talkBytes }, async t => {
  const { version } = JSON.parse(await fs.readFile(path.join(talkBytes, 'package.json'), 'utf8'));
  if (!Object.hasOwn(TALK_CONSULT_STOCK_ROUTE_PROFILES, version)) return t.skip('12.7, 12.10, 12.11, 12.13, 12.14 and 12.15 only');
  const owner = await fs.readFile(path.join(talkBytes, 'dist', TALK_CONSULT_STOCK_ROUTE_PROFILES[version].owner), 'utf8');
  const started = performance.now();
  assert.equal(talkConsultStockRouteShape(owner), true);
  const shapeMs = Number((performance.now() - started).toFixed(2));
  assertEditsRefused(owner, version);
  assertBoundedInTime(owner, version);
  console.log(JSON.stringify({ version, shapeMs, stockRouteEditsRefused: Object.keys(STOCK_ROUTE_EDITS).length,
    slowInputsBounded: Object.keys(STOCK_ROUTE_SLOW_INPUTS).length }));
});

// 12.4 (#212347) admits the realtime and transcription model against the caller's operator model policy in the Talk
// handlers. On a 12.4 or 12.5 tree the stock and pinned core-route handlers both carry it, so admitting Live Voice on
// core plus Talk keeps that policy, and the consult route the plugin resolves is a separate path. 12.5 keeps it in its
// renamed handlers owner. 12.6 inlines the helper, so its handlers call admitOperatorTurnModel directly at the
// browser, relay and transcription sites, each behind the operator authority's model policy. 12.7 keeps those three sites
// and only lets realtime config resolution fall back when a secret input is unresolved. 12.10, 12.11, 12.13, 12.14 and 12.15 keep the same three sites.
const TALK_HANDLERS = { '2026.12.4': 'handlers-M3tgXhcE.mjs', '2026.12.5': 'handlers-ajCY8bPK.mjs', '2026.12.6': 'handlers-D1LH5QH5.mjs',
  '2026.12.7': 'handlers-BxGKYs_M.mjs', '2026.12.10': 'handlers-DCAI00R7.mjs', '2026.12.11': 'handlers-DztDytir.mjs',
    '2026.12.13': 'handlers-DO5mAKKc.mjs', '2026.12.14': 'handlers-Dzn8Ye2M.mjs', '2026.12.15': 'handlers-BTy0oT0k.mjs' };
test('the 12.4 to 12.15 Talk handlers keep the operator model admission in stock and in the pinned core route', { skip: !talkBytes }, async t => {
  const { version } = JSON.parse(await fs.readFile(path.join(talkBytes, 'package.json'), 'utf8'));
  if (!Object.hasOwn(TALK_HANDLERS, version)) return t.skip('12.4 to 12.15 only');
  const name = TALK_HANDLERS[version], text = await fs.readFile(path.join(talkBytes, 'dist', name), 'utf8');
  if (['2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(version)) {
    assert.equal(text.match(/admitOperatorTurnModel\(/gu)?.length, 3);
    assert.equal(text.match(/operatorAuthority\?\.modelPolicy\)\{?(?:const \w=[^;]+;)?admitOperatorTurnModel\(/gu)?.length, 3);
    // 12.10, 12.11, 12.13, 12.14 and 12.15 import it under another letter.
    assert.match(text, /import\{[^}]*\b\w as admitOperatorTurnModel\b[^}]*\}from"\.\/operator-admission-[A-Za-z0-9_-]{8}\.mjs"/u);
  } else {
    // One definition and the browser, relay and transcription admission sites.
    assert.equal(text.match(/admitProviderModel\(/gu)?.length, 4);
    assert.match(text, /admitOperatorTurnModel\(/u);
  }
  const pinned = talkConsultCoreRouteHashes(TALK_CONSULT_CORE_ROUTE_PROFILES[version]?.[name]).includes(crypto.createHash('sha256').update(text).digest('hex'));
  assert.equal(await detectTalkConsultCoreRoute(path.join(talkBytes, 'dist'), version) && !pinned, false);
  console.log(JSON.stringify({ version, handlers: pinned ? 'core-route pin' : 'not the core-route pin', admissionSites: 3 }));
});

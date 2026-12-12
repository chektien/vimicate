import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fork } from 'node:child_process';
import { awaitArchiveFixture as awaitRuntimeFixture } from './test-support/archive-fixture-lifecycle.mjs';
import { buildSqlitePlugin } from './build-sqlite-plugin.mjs';

const target = process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT;
const fixtures = {
  '2026.11.7': ['registry-lYllqfFW.mjs', 'runtime-BtPD3SRP.mjs', 'session-accessor-BMTF_qR9.mjs'],
  '2026.11.6': ['registry-CB5xW6vR.mjs', 'runtime-BPLRUfhC.mjs', 'session-accessor-Dsz7Y7Ct.mjs'],
  '2026.11.4': ['registry-CNRO5YzG.mjs', 'runtime-6hb5c8AW.mjs', 'session-accessor-BhnibAH0.mjs'],
  '2026.11.3': ['registry-D1AJXc21.mjs', 'runtime-HVHHrRKt.mjs', 'session-accessor-FPvTcdkh.mjs'],
  '2026.11.1': ['registry-BuVg2_RV.mjs', 'runtime-CNnMUogG.mjs', 'session-accessor-B_vtmJRr.mjs'],
  '2026.10.10': ['registry-Cp3Ucw57.mjs', 'runtime-DbAbpcIy.mjs', 'session-accessor-DN7dldOi.mjs'],
  '2026.10.8': ['registry-vAFp5m5F.mjs', 'runtime-BXQF4n0S.mjs', 'session-accessor-ebdiOYjA.mjs'],
  '2026.10.7': ['registry-BwDJiK-z.mjs', 'runtime-CCZWjmme.mjs', 'session-accessor-DHlzhHwY.mjs'],
  '2026.10.2': ['registry-854ZO8XT.mjs', 'runtime-B_YqhyYs.mjs', 'session-accessor-Ba0RADzo.mjs'],
  '2026.10.5': ['registry-HOGUZGcB.mjs', 'runtime-DTYJlWfc.mjs', 'session-accessor-ripvAz_n.mjs'],
  '2026.10.6': ['registry-Ctt4xQAS.mjs', 'runtime-BUO_63fN.mjs', 'session-accessor-6sSzHMY-.mjs'],
  '2026.10.4': ['registry-bnv-1upR.mjs', 'runtime-NsVZTERq.mjs', 'session-accessor-C2axcAVZ.mjs'],
};
if (process.env.VIMICATE_API_ACCEPTANCE_CHILD !== '1') {
  test('audited native plugin API retains RPC scopes, thread authority and lifecycle narration',
    { skip: !target }, async t => {
      const metadata = JSON.parse(await fs.readFile(path.join(target, 'package.json')));
      // 9.9 keeps its registry factory private inside the loader; its existing
      // integration tests remain the applicable registration boundary.
      // 12.3, 12.4 and 12.5 also keep their registry factory private. The isolated Gateway accepts its method scopes on the real loader.
      if (['2026.12.3', '2026.12.4', '2026.12.5'].includes(metadata.version)) return t.skip('12.3, 12.4 and 12.5 registry factories are private; isolated-gateway-acceptance covers their plugin API');
      if (!fixtures[metadata.version]) return t.skip('no exported registry fixture for this runtime');
      const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-native-api-')));
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      const pluginRoot = path.join(root, 'plugin');
      await buildSqlitePlugin(pluginRoot);
      const stateDir = path.join(root, 'state');
      await fs.mkdir(stateDir, { mode: 0o700 });
      const runFixture = (fixtureState, negative = false) => {
        const child = fork(fileURLToPath(import.meta.url), [], { execArgv: [],
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env,
            VIMICATE_API_ACCEPTANCE_CHILD: '1', VIMICATE_API_ACCEPTANCE_STATE: fixtureState,
            VIMICATE_API_ACCEPTANCE_PLUGIN: pluginRoot,
            VIMICATE_API_ACCEPTANCE_NEGATIVE_SCOPE: negative ? '1' : '' } });
        return awaitRuntimeFixture(child, { label: negative ? 'native API negative control' : 'native API',
          startupMs: 180_000, operationMs: 30_000, readinessType: 'native-api-ready',
          operationLabel: 'API operations/disposal', closedEvent: 'close', stop: () => child.kill('SIGKILL') });
      };
      const { stdout, initializationMs, operationMs } = await runFixture(stateDir);
      console.log(JSON.stringify({ packageVersion: metadata.version, fixture: 'native-api', initializationMs, operationMs }));
      for (const line of stdout.split('\n')) if (line.startsWith('DISPATCH_PROBE')) console.log(line);
      assert.match(stdout, /native API acceptance: exact method scopes, current binding, nonmutating probe, 1 narration record/);
      if (['2026.10.10', '2026.11.1', '2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7'].includes(metadata.version)) {
        const negativeState = path.join(root, 'negative-state');
        await fs.mkdir(negativeState, { mode: 0o700 });
        await assert.rejects(runFixture(negativeState, true),
          error => error.code === 1 && /native read-only caller must not invoke a write handler/.test(error.stderr));
        console.log('native authorization negative control rejected weakened write scope');
      }
    });
} else {
  const stateDir = process.env.VIMICATE_API_ACCEPTANCE_STATE;
  process.env.OPENCLAW_STATE_DIR = stateDir;
  process.env.OPENCLAW_CONFIG_PATH = path.join(stateDir, 'openclaw.json');
  await fs.writeFile(process.env.OPENCLAW_CONFIG_PATH, '{}');
  const load = name => import(pathToFileURL(path.join(target, 'dist', name)));
  const version = JSON.parse(await fs.readFile(path.join(target, 'package.json'))).version;
  const fixture = fixtures[version];
  if (['2026.10.10', '2026.11.1', '2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7'].includes(version)) {
    const { t: captureRuntimeConfigAsyncReader } = await load(version === '2026.11.7' ? 'io.runtime-DY5QIR7w.mjs' : version === '2026.11.6' ? 'io.runtime-BA4ZFwhg.mjs' : version === '2026.11.4' ? 'io.runtime-C1j7fVOZ.mjs' : version === '2026.11.3' ? 'io.runtime-B2RjP7Ie.mjs' : version === '2026.11.1' ? 'io.runtime-3AQXKbcT.mjs' : 'io.runtime-BcDhh2yB.mjs');
    await captureRuntimeConfigAsyncReader()();
  }
  const { t: createPluginRegistry } = await load(fixture[0]);
  const { C: setActivePluginRegistry, r: clearActivePluginRegistry } = await load(fixture[1]);
  assert.equal(setActivePluginRegistry.name, 'setActivePluginRegistry');
  assert.equal(clearActivePluginRegistry.name, 'clearActivePluginRegistry');
  const events = await load(version === '2026.11.7' ? 'agent-events-3a2tUhir.mjs' : version === '2026.11.6' ? 'agent-events-D4f1SVjv.mjs' : version === '2026.11.4' ? 'agent-events-DrN8aKWj.mjs' : version === '2026.11.3' ? 'agent-events-Bf3Js0D3.mjs' : version === '2026.11.1' ? 'agent-events--ilVEEKp.mjs' : version === '2026.10.10' ? 'agent-events-BkjBm4i4.mjs' : ['2026.10.5', '2026.10.6', '2026.10.7', '2026.10.8'].includes(version) ? (version === '2026.10.8' ? 'agent-events-B_uc1nn7.mjs' : version === '2026.10.7' ? 'agent-events-DwWyqfWg.mjs' : version === '2026.10.6' ? 'agent-events-CJDT60f4.mjs' : 'agent-events-CCeMHYh0.mjs') : 'agent-events-GvNTkbe3.mjs');
  const emitAgentEvent = events[['2026.10.10', '2026.11.1', '2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7'].includes(version) ? 'a' : ['2026.10.5', '2026.10.6', '2026.10.7', '2026.10.8'].includes(version) ? 'a' : 'i'];
  assert.equal(createPluginRegistry.name, 'createPluginRegistry');
  assert.equal(emitAgentEvent.name, 'emitAgentEvent');
  const native = await load(fixture[2]);
  assert.equal(native.replaceSessionEntrySync.name, 'replaceSessionEntrySync');
  const key = 'agent:main:fixture', id = '11111111-1111-4111-8111-111111111111';
  native.replaceSessionEntrySync({ agentId: 'main', sessionKey: key, env: process.env,
    storePath: path.join(stateDir, 'agents/main/sessions/sessions.json') },
  { sessionId: id, sessionStartedAt: 1700000000000, updatedAt: 1700000000000 });
  const billed = 'agent:main:billed', billedId = '22222222-2222-4222-8222-222222222222';
  if (['2026.11.6', '2026.11.7'].includes(version)) native.replaceSessionEntrySync({ agentId: 'main', sessionKey: billed, env: process.env,
    storePath: path.join(stateDir, 'agents/main/sessions/sessions.json') },
  { sessionId: billedId, sessionStartedAt: 1700000000000, updatedAt: 1700000000000, authProfileOverride: 'fixture:alpha', authProfileOverrideSource: 'user' });
  const runs = { visible: '33333333-3333-4333-8333-333333333331', private: '33333333-3333-4333-8333-333333333332', coordination: '33333333-3333-4333-8333-333333333333' };
  if (['2026.11.6', '2026.11.7'].includes(version)) for (const [name, sessionId] of Object.entries(runs)) native.replaceSessionEntrySync({ agentId: 'main', sessionKey: `agent:main:run-${name}`,
    env: process.env, storePath: path.join(stateDir, 'agents/main/sessions/sessions.json') }, { sessionId, sessionStartedAt: 1700000000000, updatedAt: 1700000000000 });
  const vimicateDir = path.join(stateDir, 'vimicate');
  await fs.mkdir(vimicateDir, { mode: 0o700 });
  await fs.writeFile(path.join(vimicateDir, 'projects.md'), '# fixture\n');
  const threadsFile = path.join(vimicateDir, 'threads.json');
  await fs.writeFile(threadsFile, JSON.stringify({ version: 1, threads: [{ threadID: key,
    parentProjectID: 'notes', label: 'fixture', state: 'active', order: 1,
    currentBinding: { backend: 'openclaw', stableSessionKey: key, state: 'current', sessionID: 'stale' }, bindings: [] }] }));
  const before = await fs.readFile(threadsFile);
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  // Billing reads the pinned profile through the runtime's session port, which is this SDK function (11.6+).
  const sessionPort = ['2026.11.6', '2026.11.7'].includes(version)
    ? { agent: { session: { getSessionEntryAsync: (await load('plugin-sdk/session-store-runtime.js')).getSessionEntryAsync } } } : {};
  const host = createPluginRegistry({ runtime: { config: { current: () => ({ agents: { entries: { main: {} } } }) }, ...sessionPort },
    logger, coreGatewayMethodNames: [], activateGlobalSideEffects: false });
  const record = { id: 'vimicate-history-family', name: 'Vimicate', source: import.meta.filename,
    rootDir: process.env.VIMICATE_API_ACCEPTANCE_PLUGIN, origin: 'global', status: 'loaded', ...(sessionPort.agent ? { enabled: true } : {}),
    services: [], gatewayMethods: [], hookNames: [], toolNames: [], channelIds: [], providerIds: [],
    // The native loader copies manifest contracts onto the record (loader-shared createPluginRecord).
    contracts: JSON.parse(await fs.readFile(path.join(process.env.VIMICATE_API_ACCEPTANCE_PLUGIN, 'openclaw.plugin.json'), 'utf8')).contracts };
  host.registry.plugins.push(record);
  setActivePluginRegistry(host.registry, 'fixture');
  const pluginConfig = { packageRoot: target, stateDir, vimicateDir,
    manifestPath: path.join(stateDir, 'absent-manifest.json'), secretPath: path.join(stateDir, 'absent-secret') };
  const api = host.createApi(record, { config: {}, pluginConfig });
  const { default: packaged } = await import(pathToFileURL(path.join(record.rootDir, 'index.mjs')));
  packaged.register(api);
  if (['2026.11.6', '2026.11.7'].includes(version)) {
    // 11.5+ removed the private registries; run identity composes native describe by authorized dispatch.
    const { loadSessionRunTruthRuntime } = await import(pathToFileURL(path.join(record.rootDir, 'session-run-truth.mjs')));
    assert.equal((await loadSessionRunTruthRuntime(target)).dispatch, true);
  }
  if (['2026.11.4', '2026.11.3', '2026.11.1', '2026.10.10', '2026.10.4', '2026.10.5', '2026.10.6', '2026.10.7', '2026.10.8'].includes(version)) {
    const { loadSessionRunTruthRuntime } = await import(pathToFileURL(path.join(record.rootDir, 'session-run-truth.mjs')));
    const runtime = await loadSessionRunTruthRuntime(target);
    assert.equal(runtime.describe, (await load(version === '2026.11.4' ? 'sessions-read-Dtk7yx0m.mjs' : version === '2026.11.3' ? 'sessions-read-QORJB2sW.mjs' : version === '2026.11.1' ? 'sessions-read-8WZVwcoa.mjs' : version === '2026.10.10' ? 'sessions-read-BSqkIDDT.mjs' : ['2026.10.5', '2026.10.6', '2026.10.7', '2026.10.8'].includes(version) ? (version === '2026.10.8' ? 'sessions-read-DaqLIW6z.mjs' : version === '2026.10.7' ? 'sessions-read-BXwTspcX.mjs' : version === '2026.10.6' ? 'sessions-read-CLHMalI8.mjs' : 'sessions-read-DNOkgOd5.mjs') : 'sessions-read-DziXtPpO.mjs')).t['sessions.describe']);
    assert.equal(runtime.registry, (await load(version === '2026.11.4' ? 'reply-run-registry.registry-B3cxf6i3.mjs' : version === '2026.11.3' ? 'reply-run-registry.registry-DjlsSV_e.mjs' : version === '2026.11.1' ? 'reply-run-registry.registry-BlzIDIz-.mjs' : version === '2026.10.10' ? 'reply-run-registry.registry-AU46m76C.mjs' : ['2026.10.5', '2026.10.6', '2026.10.7', '2026.10.8'].includes(version) ? (version === '2026.10.8' ? 'reply-run-registry.registry-P4L3EVyw.mjs' : version === '2026.10.7' ? 'reply-run-registry.registry-CLWEwkqe.mjs' : version === '2026.10.6' ? 'reply-run-registry.registry-BzgREenr.mjs' : 'reply-run-registry.registry-BswPq0Xd.mjs') : 'reply-run-registry.registry-5e3UVXZS.mjs')).g);
  }
  const descriptors = host.registry.gatewayMethodDescriptors;
  // The exact method surface and scopes: an added or dropped method is reviewed here, not absorbed by a count.
  const writeMethods = ['vimicate.registry.updateThreads', 'vimicate.registry.removeProject'];
  const readMethods = ['vimicate.acp.identity', 'vimicate.antigravity.usage', 'vimicate.billing.read', 'vimicate.files.exportChunk', 'vimicate.files.list', 'vimicate.files.read',
    'vimicate.files.resolve', 'vimicate.history.family', 'vimicate.history.proof', 'vimicate.host.health', 'vimicate.narration.page',
    'vimicate.projectFiles.list', 'vimicate.projectFiles.read', 'vimicate.registry.read', 'vimicate.runs.read',
    'vimicate.sharedFiles.list', 'vimicate.sharedFiles.read', 'vimicate.sharedFiles.resolve', 'vimicate.talk.route.read'];
  const byName = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
  assert.deepEqual(descriptors.map(({ name, scope }) => [name, scope]).sort(byName),
    [...writeMethods.map(name => [name, 'operator.write']), ...readMethods.map(name => [name, 'operator.read'])].sort(byName));
  assert.equal(host.registry.diagnostics.filter(d => d.level === 'error').length, 0);
  const dispatch = version === '2026.11.7' ? (await load('server-methods-D6OrYwUt.mjs')).n : version === '2026.11.6' ? (await load('server-methods-DVB3XOFj.mjs')).n : version === '2026.11.4' ? (await load('server-methods-Cp2vrNTS.mjs')).n : version === '2026.11.3' ? (await load('server-methods-yyBtd2b8.mjs')).n : version === '2026.11.1' ? (await load('server-methods-DnNzgKWz.mjs')).n : version === '2026.10.10' ? (await load('server-methods-CVw-m1_3.mjs')).n : undefined;
  if (['2026.10.10', '2026.11.1', '2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7'].includes(version)) {
    assert.equal(dispatch?.name, 'handleGatewayRequest', 'audited native scope fixtures must use Gateway authorization');
  }
  async function invoke(method, params, scopes = ['operator.read'], requestContext = { getRuntimeConfig: () => ({}), logGateway: logger }, person = {}) {
    let response;
    const respond = (...args) => { response = args; };
    if (dispatch) await dispatch({ req: { type: 'req', id: 'fixture-request', method, params },
      client: { connId: 'fixture-operator', connect: { role: 'operator', scopes }, ...person },
      isWebchatConnect: () => false, hasCurrentClientAuthority: () => true,
      context: requestContext, respond });
    else await host.registry.gatewayHandlers[method]({ params, respond }, {});
    assert.ok(response, 'native handler must respond');
    return response;
  }
  async function call(method, params, scopes, requestContext, person) {
    const response = await invoke(method, params, scopes, requestContext, person);
    assert.equal(response[0], true, JSON.stringify(response[2]));
    return response[1];
  }
  // Imports, native fixture creation, plugin registration and dispatcher identity
  // belong to cold setup. Every RPC, negative control and shutdown is still
  // bounded by the original 30-second operation allowance after this handoff.
  if (!process.send) throw new Error('native API fixture requires an IPC parent');
  await new Promise((resolve, reject) => process.send({ type: 'native-api-ready' },
    error => error ? reject(error) : resolve()));
  const registry = await call('vimicate.registry.read', {});
  assert.equal(JSON.parse(registry.threads.json).threads[0].currentBinding.sessionID, id);
  assert.equal(registry.currentSessionGenerations[key].sessionId, id);
  // Host health answers through the real plugin API at read scope, with no session parameters, once its service runs.
  const healthService = host.registry.services.find(entry => entry.id === 'vimicate-host-health').service;
  assert.equal((await invoke('vimicate.host.health', {}))[0], false, 'host health answers only while its service runs');
  await healthService.start();
  const first = await call('vimicate.host.health', {});
  assert.equal(first.historySamples5m, 0, 'nothing is observed before the first read');
  // The first read subscribed through this package's public SDK. From 11.6 the real Gateway RPC producer drives it:
  // one delivered first response counts; its duplicate frame, an undelivered response and an untrusted event do not.
  // The WebSocket layer that calls this producer needs a started Gateway (checked live after activation).
  const sdk = await import(pathToFileURL(path.join(target, 'dist', 'plugin-sdk', 'diagnostic-runtime.js')).href);
  const Producer = version === '2026.11.7' ? (await load('request-diagnostics-Dxit6Inc.mjs')).t
    : version === '2026.11.6' ? (await load('request-diagnostics-CBTWtww7.mjs')).t : undefined;
  if (['2026.11.6', '2026.11.7'].includes(version)) assert.equal(Producer.name, 'GatewayRpcDiagnostics', 'the real Gateway RPC producer drives the timing');
  let health;
  for (let guard = 0; guard < 40; guard++) {
    await new Promise(resolve => setTimeout(resolve, 25));
    if (Producer) {
      const delivered = new Producer('chat.history', undefined, performance.now() - 2600);
      delivered.response('ok', 128);
      delivered.response('ok', 64);
      new Producer('chat.history', undefined, performance.now() - 90_000).response('unavailable');
    } else sdk.emitTrustedDiagnosticEvent({ type: 'gateway.rpc', method: 'chat.history', phase: 'response', outcome: 'ok', firstResponse: true, durationMs: 2600 });
    sdk.emitDiagnosticEvent?.({ type: 'gateway.rpc', method: 'chat.history', phase: 'response', outcome: 'ok', firstResponse: true, durationMs: 99_000 });
    await sdk.waitForDiagnosticEventsDrained?.();
    health = await call('vimicate.host.health', {});
    if (health.historySamples5m) break;
  }
  assert.equal(health.schemaVersion, 1);
  assert.equal(health.load.length, 3);
  assert.equal(typeof health.gatewayStallMaxMs5m, 'number');
  assert.ok(health.historySamples5m >= 1, 'trusted gateway.rpc history timings must reach the plugin');
  assert.equal(health.historySamples5m, 1, 'only the delivered first response counts');
  assert.ok(health.historyP90Ms5m >= 2600 && health.historyP90Ms5m < 3000, 'untrusted, duplicate and undelivered observations are not counted');
  assert.equal((await invoke('vimicate.host.health', { sessionKey: key }))[0], false, 'parameters are refused');
  assert.ok(health.top.length <= 3 && health.top.every(entry => !entry.name.includes('/')));
  assert.equal((await call('vimicate.registry.updateThreads',
    { contract: 'host-current-v1', mode: 'probe', entries: [] }, ['operator.write'])).outcome, 'unchanged');
  assert.deepEqual(await fs.readFile(threadsFile), before);
  if (dispatch) {
    const noReadScope = await invoke('vimicate.registry.read', {}, []);
    assert.equal(noReadScope[0], false);
    assert.match(JSON.stringify(noReadScope[2]), /operator.read/);
    if (process.env.VIMICATE_API_ACCEPTANCE_NEGATIVE_SCOPE === '1')
      descriptors.find(entry => entry.name === 'vimicate.registry.updateThreads').scope = 'operator.read';
    const original = JSON.parse(before).threads[0];
    const update = { contract: 'host-current-v1', mode: 'upsert', entries: [{ ...original,
      currentBinding: { ...original.currentBinding, sessionID: 'untrusted-client-generation' } }] };
    const unauthorized = await invoke('vimicate.registry.updateThreads', update);
    assert.equal(unauthorized[0], false, 'native read-only caller must not invoke a write handler');
    assert.match(JSON.stringify(unauthorized[2]), /operator.write/);
    assert.deepEqual(await fs.readFile(threadsFile), before);
    assert.equal((await call('vimicate.registry.updateThreads', update, ['operator.write'])).outcome, 'updated');
    const written = await fs.readFile(threadsFile);
    assert.equal(JSON.parse(written).threads[0].currentBinding.sessionID, id,
      'native concrete generation must override the client generation');
    const reassigned = await invoke('vimicate.registry.updateThreads', { ...update, entries: [{ ...original,
      currentBinding: { ...original.currentBinding, stableSessionKey: 'agent:main:other' } }] }, ['operator.write']);
    assert.equal(reassigned[0], false);
    assert.match(JSON.stringify(reassigned[2]), /cannot reassign/);
    assert.deepEqual(await fs.readFile(threadsFile), written);
    const invalidContract = await invoke('vimicate.registry.updateThreads', { ...update,
      contract: 'untrusted-schema-version' }, ['operator.write']);
    assert.equal(invalidContract[0], false);
    assert.match(JSON.stringify(invalidContract[2]), /contract must be host-current-v1/);
    assert.deepEqual(await fs.readFile(threadsFile), written);
  }
  if (['2026.11.6', '2026.11.7'].includes(version)) {
    // Without a started Gateway's execution tracker the manifest contract still grants dispatch, and the read fails closed.
    for (const method of ['vimicate.runs.read', 'vimicate.billing.read']) {
      const response = await invoke(method, method === 'vimicate.runs.read' ? { sessionKey: key } : { routes: [key] });
      console.log('DISPATCH_PROBE', method, JSON.stringify(response).slice(0, 600));
      assert.equal(response[0], false);
      assert.doesNotMatch(JSON.stringify(response), /dispatch is reserved/, `${method} must be allowed to dispatch`);
    }
    // With the runtime's own row projection and a pass-through tracker, native describe answers through the real
    // request path. The WebSocket layer and a started Gateway's tracker remain an update gate.
    const [rows, access] = version === '2026.11.7' ? ['session-row-projection-DdlZe9aJ.mjs', 'session-row-projection-access-CjLImwLs.mjs']
      : ['session-row-projection-C67_Vaoc.mjs', 'session-row-projection-access-CjLImwLs.mjs'];
    const { t: createSessionRowProjection } = await load(rows), { t: bindSessionRowProjection } = await load(access);
    assert.equal(createSessionRowProjection.name, 'createSessionRowProjection');
    assert.equal(bindSessionRowProjection.name, 'bindSessionRowProjection');
    const projection = await createSessionRowProjection({ cfg: {}, modelCatalog: [] });
    let tracked = 0;
    const started = { getRuntimeConfig: () => ({}), logGateway: logger, trackExecution: run => { tracked++; return run(); } };
    // The native registry replaces chatAbortControllers and chatQueuedTurns with throwing accessors for plugin
    // requests (11.5+), so any read of them here would fail the calls below.
    bindSessionRowProjection(started, () => projection);
    try {
      const described = await invoke('vimicate.runs.read', { sessionKey: key }, ['operator.read'], started);
      console.log('DISPATCH_PROBE started runs', JSON.stringify(described).slice(0, 600));
      assert.equal(described[0], true, JSON.stringify(described[2]));
      assert.equal(described[1].session.key, key);
      assert.equal(described[1].session.sessionId, id);
      assert.equal(described[1].session.hasActiveRun, false);
      for (const field of ['activeRunId', 'attachedRunId', 'activeRunOrigin']) assert.equal(Object.hasOwn(described[1].session, field), false, field);
      const missing = await invoke('vimicate.runs.read', { sessionKey: 'agent:main:absent' }, ['operator.read'], started);
      console.log('DISPATCH_PROBE started missing', JSON.stringify(missing).slice(0, 600));
      assert.ok(missing[0] === false || missing[1].session === null, 'an absent session is never described');
      const billing = await invoke('vimicate.billing.read', { routes: [key, billed, 'agent:main:absent'] }, ['operator.read'], started);
      console.log('DISPATCH_PROBE started billing', JSON.stringify(billing).slice(0, 600));
      assert.equal(billing[0], true, JSON.stringify(billing[2]));
      assert.deepEqual(billing[1].sessions, [{ sessionKey: key, found: true, sessionId: id },
        { sessionKey: billed, found: true, sessionId: billedId, authProfileId: 'fixture:alpha', authProfileSource: 'user' },
        { sessionKey: 'agent:main:absent', found: false }]);
      const unscoped = await invoke('vimicate.runs.read', { sessionKey: key }, [], started);
      assert.equal(unscoped[0], false);
      assert.match(JSON.stringify(unscoped[2]), /operator.read/);
      assert.ok(tracked >= 2, 'reads run inside the Gateway execution tracker');
      // Runs through the native run registry: a visible one, and the two kinds native hides from session activity.
      const contexts = await load(version === '2026.11.7' ? 'agent-run-registry-BgxXNjex.mjs' : 'agent-run-registry-BFJuUbwT.mjs');
      assert.equal(contexts.i.name, 'claimAgentRunContext');
      const runOf = async sessionKey => (await call('vimicate.runs.read', { sessionKey }, ['operator.read'], started)).session;
      const nativeOf = async sessionKey => (await call('sessions.describe', { key: sessionKey }, ['operator.read'], started)).session;
      for (const [name, flags, expected] of [['visible', { projectSessionActive: true }, true],
        ['private', { projectSessionActive: false, projectSessionMessages: false, isControlUiVisible: false }, false],
        ['coordination', { projectSessionActive: false, projectSessionMessages: false, isControlUiVisible: true }, false]]) {
        const activeKey = `agent:main:run-${name}`, activeId = runs[name];
        assert.equal((await runOf(activeKey)).hasActiveRun, false, `${name}: idle before`);
        contexts.i(`run-${name}`, { sessionKey: activeKey, sessionId: activeId, agentId: 'main', ...flags }, { trackOwner: true, ownsContext: true });
        const session = await runOf(activeKey), described = await nativeOf(activeKey);
        assert.equal(session.hasActiveRun, expected, name);
        assert.equal(session.hasActiveRun, described.hasActiveRun, `${name}: native activity`);
        assert.equal(session.status, described.status, `${name}: native status`);
        assert.equal(session.sessionId, activeId);
        // Native may name a run. Run truth never does, because no public port proves the control target.
        for (const field of ['activeRunId', 'activeRunIds', 'attachedRunId', 'activeRunOrigin']) assert.equal(Object.hasOwn(session, field), false, `${name}: ${field}`);
        const bill = await call('vimicate.billing.read', { routes: [activeKey] }, ['operator.read'], started);
        assert.deepEqual(bill.sessions, [{ sessionKey: activeKey, found: true, sessionId: activeId }], name);
      }
      // A session native hides from this person is refused exactly as native refuses it. Sessions hidden by role,
      // idle and active, need a person the runtime itself admitted (isolated-gateway-acceptance covers them).
      const hiddenKey = 'agent:main:dashboard:incognito-00000000-0000-4000-8000-000000000001';
      const person = { authenticatedUserProfile: { profileId: 'guest' }, preparedSessionProfile: { profileId: 'guest', aliases: new Set(['guest']) } };
      const hidden = await invoke('vimicate.runs.read', { sessionKey: hiddenKey }, ['operator.read'], started, person);
      const nativeHidden = await invoke('sessions.describe', { key: hiddenKey }, ['operator.read'], started, person);
      assert.equal(hidden[0], false);
      assert.deepEqual([hidden[2].code, hidden[2].message], [nativeHidden[2].code, nativeHidden[2].message]);
      assert.match(hidden[2].message, /^Incognito session ".*" was not found\.$/);
      // A caller the runtime cannot bind to a current operator gets no session at all. Only native decides who that is.
      for (const [method, params] of [['vimicate.runs.read', { sessionKey: key }], ['vimicate.billing.read', { routes: [key, hiddenKey] }]]) {
        const unbound = await invoke(method, params, ['operator.read'], started, person);
        assert.equal(unbound[0], false, method);
        assert.equal(JSON.stringify(unbound).includes(id), false, method);
      }
    } finally { projection.dispose(); }
  }
  const narration = host.registry.services.find(entry => entry.id === 'vimicate-shared-narration').service;
  await narration.start();
  emitAgentEvent({ runId: 'fixture-run', stream: 'lifecycle', sessionKey: key, sessionId: id,
    data: { phase: 'start', startedAt: Date.now() } });
  // The upstream item event intentionally omits concrete session authority;
  // the real dispatcher must retain the earlier lifecycle in run context.
  emitAgentEvent({ runId: 'fixture-run', stream: 'item', data: { kind: 'preamble', phase: 'update',
    source: 'codex-app-server', itemId: 'fixture-item', progressText: 'Fixture preamble' } });
  let page;
  for (let guard = 0; guard < 40; guard++) {
    await new Promise(resolve => setTimeout(resolve, 25));
    page = await call('vimicate.narration.page', { contract: 'shared-narration-v1',
      stableSessionKey: key, sessionId: id, cursor: 0, limit: 128 });
    if (page.records.length) break;
  }
  assert.equal(page.records.length, 1);
  assert.equal(page.records[0].text, 'Fixture preamble');
  assert.equal(page.records[0].runId, 'fixture-run');
  assert.equal(page.hasMore, false);
  for (const { service } of host.registry.services) await service.stop();
  clearActivePluginRegistry();
  console.log('native API acceptance: exact method scopes, current binding, nonmutating probe, 1 narration record');
  process.exit(0);
}

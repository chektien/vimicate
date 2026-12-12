import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { awaitArchiveFixture as awaitRuntimeFixture } from './test-support/archive-fixture-lifecycle.mjs';
import { buildSqlitePlugin } from './build-sqlite-plugin.mjs';

// 12.5 run truth, visibility and billing against the native owners, in process. The 12.5 plugin registry
// factory is private to the loader (as on 9.9), so registration, method scopes and authorized dispatch are
// accepted on a started Gateway instead (isolated-gateway-acceptance). Here the built plugin's readers run
// over native `sessions.describe` exactly as dispatch runs it for the caller, with runs claimed in the
// native run registry, so native alone decides activity and visibility.
const target = process.env.OPENCLAW_HISTORY_TEST_PACKAGE_ROOT;
const FIXTURE = {
  io: ['io.runtime-Cgay-QbM.mjs', 't', 'captureRuntimeConfigAsyncReader'],
  rows: ['session-row-projection-DIdWwUDR.mjs', 't', 'createSessionRowProjection'],
  access: ['session-row-projection-access-w2LnU_PB.mjs', 't', 'bindSessionRowProjection'],
  read: ['sessions-read-Coh7kjXT.mjs', 't', 'sessionReadHandlers'],
  claim: ['agent-run-registry-FfTO4Wn9.mjs', 'i', 'claimAgentRunContext'],
  clear: ['agent-run-registry-FfTO4Wn9.mjs', 'o', 'clearAgentRunContext'],
};

if (process.env.VIMICATE_DECEMBER5_ACCEPTANCE_CHILD !== '1') {
  test('12.5 run truth and billing follow native describe for visible, hidden and absent sessions',
    { skip: !target }, async t => {
      const version = JSON.parse(await fs.readFile(path.join(target, 'package.json'), 'utf8')).version;
      if (version !== '2026.12.5') return t.skip('12.5 only');
      const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-december5-')));
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      const plugin = path.join(root, 'plugin');
      await buildSqlitePlugin(plugin);
      await fs.mkdir(path.join(root, 'state'), { mode: 0o700 });
      const child = fork(fileURLToPath(import.meta.url), [], { execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        env: { ...process.env, VIMICATE_DECEMBER5_ACCEPTANCE_CHILD: '1', VIMICATE_DECEMBER5_ROOT: root, VIMICATE_DECEMBER5_PLUGIN: plugin } });
      const { stdout, stderr, code } = await awaitRuntimeFixture(child, {
        label: '12.5 run truth', startupMs: 180_000, operationMs: 60_000, readinessType: 'december5-ready',
        operationLabel: '12.5 run truth operations/disposal', closedEvent: 'close', stop: () => child.kill('SIGKILL'),
      });
      assert.equal(code, 0, stderr);
      const report = JSON.parse(stdout.split('\n').find(line => line.startsWith('{"cases"')));
      console.log(JSON.stringify({ version, ...report }));
    });
} else {
  const root = process.env.VIMICATE_DECEMBER5_ROOT, pluginDir = process.env.VIMICATE_DECEMBER5_PLUGIN;
  const stateDir = path.join(root, 'state');
  process.env.OPENCLAW_STATE_DIR = stateDir;
  process.env.OPENCLAW_CONFIG_PATH = path.join(stateDir, 'openclaw.json');
  await fs.writeFile(process.env.OPENCLAW_CONFIG_PATH, '{}');
  const load = name => import(pathToFileURL(path.join(target, 'dist', name)).href);
  const bound = {};
  for (const [name, [file, key, expected]] of Object.entries(FIXTURE)) {
    bound[name] = (await load(file))[key];
    if (name !== 'read') assert.equal(bound[name]?.name, expected, `${file} ${key} is ${expected}`);
  }
  assert.equal(typeof bound.read?.['sessions.describe'], 'function', 'sessions.describe handler');
  await bound.io()();
  const native = await load('session-accessor-BQRwnFhY.mjs');
  const { getSessionEntryAsync } = await load('plugin-sdk/session-store-runtime.js');
  const packaged = name => import(pathToFileURL(path.join(pluginDir, name)).href);
  const { loadSessionRunTruthRuntime } = await packaged('session-run-truth.mjs');
  const { createDispatchRunTruthReader } = await packaged('session-run-truth-dispatch.mjs');
  const { createSessionBillingReader } = await packaged('session-billing.mjs');
  // The built plugin selects authorized dispatch on 12.5 after verifying the host read closure of this tree.
  assert.equal((await loadSessionRunTruthRuntime(target)).dispatch, true);

  const storePath = path.join(stateDir, 'agents/main/sessions/sessions.json');
  const put = (sessionKey, entry) => native.replaceSessionEntrySync({ agentId: 'main', sessionKey, storePath, env: process.env },
    { sessionStartedAt: 1700000000000, updatedAt: 1700000000000, ...entry });
  const key = 'agent:main:fixture', id = '11111111-1111-4111-8111-111111111111';
  const billed = 'agent:main:billed', billedId = '22222222-2222-4222-8222-222222222222';
  const absent = 'agent:main:absent';
  put(key, { sessionId: id });
  put(billed, { sessionId: billedId, authProfileOverride: 'fixture:alpha', authProfileOverrideSource: 'user',
    cliHistoryBoundary: { version: 1, sessionId: billedId, state: 'known', authFingerprint: 'c1'.repeat(32) } });
  const runs = { visible: '33333333-3333-4333-8333-333333333331', private: '33333333-3333-4333-8333-333333333332', coordination: '33333333-3333-4333-8333-333333333333' };
  for (const [name, sessionId] of Object.entries(runs)) put(`agent:main:run-${name}`, { sessionId });

  const projection = await bound.rows({ cfg: {}, modelCatalog: [] });
  const context = { getRuntimeConfig: () => ({}), logGateway: { info() {}, warn() {}, error() {}, debug() {} } };
  bound.access(context, () => projection);
  const operator = { connId: 'fixture-operator', connect: { role: 'operator', scopes: ['operator.read'] } };
  // Dispatch runs the native handler as the current client. This is that call, without the WebSocket.
  const describeAs = client => async ({ params, respond }) => bound.read['sessions.describe']({ params: { key: params.key }, respond, context, client,
    req: { type: 'req', id: 'fixture-request', method: 'sessions.describe', params: { key: params.key } }, isWebchatConnect: () => false });
  const reply = async (handler, params) => { let r; await handler({ params, respond: (...args) => { r = args; } }); assert.ok(r, 'handler responds'); return r; };
  const readers = client => ({ describe: describeAs(client), runs: createDispatchRunTruthReader({ describe: describeAs(client) }),
    billing: createSessionBillingReader({ describe: describeAs(client), getSessionEntry: getSessionEntryAsync }) });
  const as = readers(operator);
  const RUN_FIELDS = ['activeRunId', 'activeRunIds', 'attachedRunId', 'activeRunOrigin'];
  const observe = async (who, sessionKey) => {
    const [nativeReply, pluginReply] = [await reply(who.describe, { key: sessionKey }), await reply(who.runs, { sessionKey })];
    return { nativeReply, pluginReply };
  };

  if (!process.send) throw new Error('12.5 run truth fixture requires an IPC parent');
  await new Promise((resolve, reject) => process.send({ type: 'december5-ready' }, error => error ? reject(error) : resolve()));
  const cases = {};
  try {
    // Idle and absent.
    const idle = await observe(as, key);
    assert.equal(idle.nativeReply[0], true, JSON.stringify(idle.nativeReply[2]));
    assert.deepEqual(idle.pluginReply[1], { session: { key, sessionId: id, hasActiveRun: false,
      ...(idle.nativeReply[1].session.status ? { status: idle.nativeReply[1].session.status } : {}) } });
    const missing = await observe(as, absent);
    assert.equal(missing.pluginReply[0], missing.nativeReply[0]);
    if (missing.nativeReply[0]) assert.equal(missing.pluginReply[1].session, null);
    else assert.deepEqual(missing.pluginReply[2], missing.nativeReply[2]);
    cases.idle = { native: idle.nativeReply[1].session.hasActiveRun, plugin: idle.pluginReply[1].session.hasActiveRun };
    cases.absent = { native: missing.nativeReply[0] ? 'null' : missing.nativeReply[2]?.code, plugin: missing.pluginReply[0] ? 'null' : missing.pluginReply[2]?.code };
    // Billing, including an entry carrying a CLI history boundary, which is never echoed.
    const bill = await reply(as.billing, { routes: [key, billed, absent] });
    assert.equal(bill[0], true, JSON.stringify(bill[2]));
    assert.deepEqual(bill[1].sessions, [{ sessionKey: key, found: true, sessionId: id },
      { sessionKey: billed, found: true, sessionId: billedId, authProfileId: 'fixture:alpha', authProfileSource: 'user' },
      { sessionKey: absent, found: false }]);
    assert.doesNotMatch(JSON.stringify(bill), /c1c1c1|cliHistoryBoundary/u);
    // Runs in the native run registry: a visible one, and the two kinds native hides from session activity.
    for (const [name, flags, expected] of [['visible', { projectSessionActive: true }, true],
      ['private', { projectSessionActive: false, projectSessionMessages: false, isControlUiVisible: false }, false],
      ['coordination', { projectSessionActive: false, projectSessionMessages: false, isControlUiVisible: true }, false]]) {
      const activeKey = `agent:main:run-${name}`, activeId = runs[name], runId = `native-${name}-identity`;
      assert.equal((await observe(as, activeKey)).pluginReply[1].session.hasActiveRun, false, `${name}: idle before`);
      bound.claim(runId, { sessionKey: activeKey, sessionId: activeId, agentId: 'main', ...flags }, { trackOwner: true, ownsContext: true });
      try {
        const { nativeReply, pluginReply } = await observe(as, activeKey);
        const described = nativeReply[1].session, session = pluginReply[1].session;
        assert.equal(described.hasActiveRun, expected, `${name}: native activity`);
        assert.equal(session.hasActiveRun, described.hasActiveRun, `${name}: plugin follows native activity`);
        assert.equal(session.status, described.status, `${name}: native status`);
        assert.equal(session.sessionId, activeId);
        // Native may name a run. Run truth never does, because no public port proves the control target.
        for (const field of RUN_FIELDS) assert.equal(Object.hasOwn(session, field), false, `${name}: ${field}`);
        assert.equal(JSON.stringify(pluginReply).includes(runId), false, `${name}: run id withheld`);
        const billing = await reply(as.billing, { routes: [activeKey] });
        assert.deepEqual(billing[1].sessions, [{ sessionKey: activeKey, found: true, sessionId: activeId }], name);
        cases[name] = { native: described.hasActiveRun, plugin: session.hasActiveRun, status: session.status ?? null };
      } finally { bound.clear(runId); }
      const after = await observe(as, activeKey);
      assert.equal(after.pluginReply[1].session.hasActiveRun, after.nativeReply[1].session.hasActiveRun, `${name}: native activity after the context clears`);
    }
    // An incognito session another person cannot see is refused exactly as native refuses it.
    const hiddenKey = 'agent:main:dashboard:incognito-00000000-0000-4000-8000-000000000001';
    const guest = readers({ ...operator, authenticatedUserProfile: { profileId: 'guest' }, preparedSessionProfile: { profileId: 'guest', aliases: new Set(['guest']) } });
    const hidden = await observe(guest, hiddenKey);
    assert.equal(hidden.nativeReply[0], false);
    assert.deepEqual(hidden.pluginReply, hidden.nativeReply.slice(0, 1).concat([undefined, hidden.nativeReply[2]]));
    assert.match(hidden.pluginReply[2].message, /^Incognito session ".*" was not found\.$/u);
    const hiddenBill = await reply(guest.billing, { routes: [hiddenKey] });
    assert.deepEqual(hiddenBill[1].sessions, [{ sessionKey: hiddenKey, found: false }]);
    cases.incognito = { native: hidden.nativeReply[2].code, plugin: hidden.pluginReply[2].code };
  } finally { projection.dispose?.(); }
  console.log(JSON.stringify({ cases }));
  process.exit(0);
}

import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { identity } from './client.mjs';
import { checkFreshBackfill } from './fresh-backfill.mjs';
import { measureReach } from './reach.mjs';
import { foldReach } from './fold.mjs';
import { checkAcpTalkRefusal, checkReadDrift, checkTalkAdmission, expectedTalkRoute } from './admission.mjs';
import { checkPluginSurface, textOf } from './plugin-surface.mjs';
import { checkHistoryProof } from './history-proof-check.mjs';

const ABSENT = 'agent:main:absent-fixture';
// The exact plugin method surface (sqlite-plugin-runtime-acceptance holds the same list for audited in-process runtimes).
const VIMICATE_WRITE = ['vimicate.registry.updateThreads', 'vimicate.registry.removeProject'];
const VIMICATE_READ = ['vimicate.acp.identity', 'vimicate.antigravity.usage', 'vimicate.billing.read', 'vimicate.files.exportChunk', 'vimicate.files.list', 'vimicate.files.read',
  'vimicate.files.resolve', 'vimicate.history.family', 'vimicate.history.proof', 'vimicate.host.health', 'vimicate.narration.page',
  'vimicate.projectFiles.list', 'vimicate.projectFiles.read', 'vimicate.registry.read', 'vimicate.runs.read',
  'vimicate.sharedFiles.list', 'vimicate.sharedFiles.read', 'vimicate.sharedFiles.resolve', 'vimicate.talk.route.read'];

/** Every check runs over the WebSocket of a started Gateway. Expected rows come from the seed and the scripted model. */
export async function runChecks({ report, pass, expected, dirs, password, model, pluginDir, tree, sinceStart, connect, alive, output, variant, talk, shareReset }) {
  async function until(label, read, accept, ms = 60_000) {
    const end = performance.now() + ms;
    for (let last; ;) {
      if (!alive()) throw new Error(`Gateway exited: ${output().slice(-2000)}`);
      try { last = await read(); if (accept(last)) return last; } catch (error) { last = error.message; }
      if (performance.now() > end) throw new Error(`${label}: ${JSON.stringify(last)?.slice(0, 600)}`);
      await sleep(150);
    }
  }
  let admin;
  const hello = await until('admin connect', () => { admin = connect({ password, scopes: ['operator.admin', 'operator.read', 'operator.write', 'operator.pairing'] }); return admin.ready; }, () => true, 120_000);
  assert.equal(hello.server.version, report.version);
  report.notes.firstHelloMs = sinceStart();
  async function person(user, scopes = ['operator.read', 'operator.write']) {
    const options = { user, scopes, keys: identity() }, first = connect(options);
    await first.ready.catch(() => {});
    const { pending } = await admin.call('device.pair.list', {});
    await admin.call('device.pair.approve', { requestId: pending.find(request => request.deviceId === first.deviceId).requestId });
    const client = connect(options), ready = await client.ready;
    assert.deepEqual([...ready.auth.scopes].sort(), [...scopes].sort());
    return Object.assign(client, { options });
  }
  const alice = await person('alice@example.test'), bob = await person('bob@example.test');
  const raw = (who, method, params) => who.call(method, params, { raw: true });
  const create = async label => (await until(`create ${label}`, () => alice.call('sessions.create', { label }), () => true)).key;
  if (variant === 'read-drift') {
    await checkReadDrift({ admin, expected, until, output });
    pass('one changed pinned worker refuses the protected readers, while native describe still works');
    return;
  }
  if (variant === 'stock-talk' || variant === 'mixed-talk') {
    assert.equal(talk.admitted, false, 'a stock or mixed control must not carry every Talk owner');
    const expectedControl = expectedTalkRoute(talk);
    await checkTalkAdmission({ owner: alice, other: bob, sessionKey: await create('stock or mixed Talk route'), expected: expectedControl });
    // Without every core owner, only a stock session-route shape admits (12.7, 12.10). Nothing else does, whatever the grant.
    pass(talk.stock ? 'stock or mixed Talk owners admit the stock session route, not the core route' : 'stock or mixed Talk owners refuse admission even with the hook grant');
    if (talk.stock && talk.loads) {
      report.notes.acpTalk = await checkAcpTalkRefusal({ owner: admin, acpTalk: expected.acpTalk });
      pass('on the stock session route a thread bound to an ACP agent is refused as acp-session');
    }
    return;
  }

  const truth = (who, sessionKey) => raw(who, 'vimicate.runs.read', { sessionKey });
  const native = (who, key) => raw(who, 'sessions.describe', { key });
  if (variant === 'restart') {
    const ready = await until('first start', () => alice.call('vimicate.registry.read', {}), value => value.capabilities.archivedSessionFamily === 'sqlite-family-v1');
    assert.equal(ready.currentSessionGenerations[expected.key].sessionId, expected.current);
    report.notes.firstStartReadyMs = sinceStart();
    const own = await create('restart');
    assert.equal((await truth(alice, own)).payload.session.sessionId, (await native(alice, own)).payload.session.sessionId);
    pass('the first start serves history before the restart', { readyMs: report.notes.firstStartReadyMs });
    return { member: alice.options, own };
  }
  // Startup with an existing agent database, under native admission.
  const refusals = new Set();
  await until('registry', async () => {
    const frame = await raw(alice, 'vimicate.registry.read', {});
    if (!frame.ok) refusals.add(`${frame.error.code}: ${frame.error.message}`.slice(0, 140));
    return frame;
  }, frame => frame.ok);
  report.notes.registryReadyMs = sinceStart();
  report.notes.beforeReady = [...refusals];
  const registry = await until('capabilities', () => alice.call('vimicate.registry.read', {}),
    value => value.capabilities.archivedSessionFamily === 'sqlite-family-v1' && value.capabilities.sharedNarration === 'shared-narration-v1');
  report.notes.allCapabilitiesMs = sinceStart();
  for (const [name, value] of Object.entries({ sessionHistory: 'sqlite-display-v1', projectFiles: 'project-files-read-v1', files: 'bounded-files-read-v1', sessionBilling: 'session-billing-v1' })) assert.equal(registry.capabilities[name], value);
  assert.equal(registry.currentSessionGenerations[expected.key].sessionId, expected.current);
  assert.doesNotMatch(output(), /SQLite history unavailable/i);
  pass('plugin starts under database admission', { registryReadyMs: report.notes.registryReadyMs, allCapabilitiesMs: report.notes.allCapabilitiesMs });
  await until('sessions ready', () => alice.call('sessions.list', {}), () => true);

  const packaged = name => import(pathToFileURL(path.join(pluginDir, name)).href);
  const { PROFILES } = await packaged('sqlite-history-profiles.mjs'), { DISPATCH_PROFILES } = await packaged('session-run-truth-dispatch.mjs');
  const dispatchProfile = DISPATCH_PROFILES[report.version], historyProfile = PROFILES[report.version];
  const additional = new Map();
  if (dispatchProfile.closure || historyProfile.closure) {
    const { verifyPinnedClosure } = await packaged('runtime-closure-november11.mjs');
    for (const closure of new Set([dispatchProfile.closure, historyProfile.closure].filter(Boolean))) {
      const pin = await verifyPinnedClosure(path.join(tree, 'dist'), closure, 'fixture closure differs from this composed Gateway');
      additional.set(closure, closure.accepted.find(item => item.digest === pin.digest)?.additionalPaths ?? []);
      report.notes.hostClosure = pin;
    }
  }
  const inProfile = (profile, name) => Object.hasOwn(profile.pins, name)
    || profile.closure?.paths.includes(name) === true || additional.get(profile.closure)?.includes(name) === true;
  // A compressed cold session, backfilled in a worker that started for it. First, because the broker keeps two such workers.
  if (Object.keys(expected.fresh).length) {
    report.fresh = await checkFreshBackfill({ admin, fresh: expected.fresh, stateDir: dirs.state,
      isPinned: name => inProfile(dispatchProfile, name), version: report.version, until });
    report.notes.fresh = Object.fromEntries(Object.entries(report.fresh).map(([rpc, { ended, url, evaluated, executed, unpinned }]) => [rpc, { ended, url, evaluated: evaluated.length, executed: executed.length, unpinned }]));
    for (const [rpc, { unpinned }] of Object.entries(report.fresh)) assert.deepEqual(unpinned, [], `${rpc} fresh backfill worker`);
    pass('a compressed cold session is backfilled in a fresh worker that evaluates only pinned modules', report.notes.fresh);
  }

  // Real turns.
  const visible = await create('visible'), activeKey = await create('active');
  if (talk) {
    const expectedTalk = expectedTalkRoute(talk);
    await checkTalkAdmission({ owner: alice, other: bob, sessionKey: visible, expected: expectedTalk });
    pass(expectedTalk.label);
  }
  const send = (sessionKey, message) => alice.call('chat.send', { sessionKey, message, idempotencyKey: `fixture-${Math.random()}` });
  for (const n of [1, 2, 3]) {
    await send(visible, `ASK-${n}`);
    await until(`answer ${n}`, () => alice.call('chat.history', { sessionKey: visible, limit: 50 }), history => history.messages.some(message => message.role === 'assistant' && textOf(message).includes(`answer ${n}`)), 90_000);
  }
  const history = await alice.call('chat.history', { sessionKey: visible, limit: 50 });
  assert.deepEqual(history.messages.filter(message => ['user', 'assistant'].includes(message.role)).map(message => [message.role, /ASK-\d|answer \d/.exec(textOf(message))?.[0]]),
    [1, 2, 3].flatMap(n => [['user', `ASK-${n}`], ['assistant', `answer ${n}`]]));
  pass('native chat.history matches the scripted turns');

  // Run truth and billing for visible, active, hidden and absent sessions.
  const bill = async (who, routes) => (await who.call('vimicate.billing.read', { routes })).sessions;
  const idle = await until('idle', () => truth(alice, visible), frame => frame.ok && frame.payload.session?.hasActiveRun === false);
  const described = (await native(alice, visible)).payload.session;
  assert.equal(idle.payload.session.sessionId, described.sessionId);
  assert.deepEqual((await truth(alice, ABSENT)).payload, { session: null });
  await send(activeKey, 'HOLD');
  await until('held run', async () => model.heldCount(), count => count > 0);
  const active = (await until('active', () => truth(alice, activeKey), frame => frame.ok && frame.payload.session?.hasActiveRun === true)).payload.session;
  const nativeActive = (await native(alice, activeKey)).payload.session;
  assert.deepEqual([active.status, active.sessionId, nativeActive.hasActiveRun], ['running', nativeActive.sessionId, true]);
  for (const field of ['activeRunId', 'activeRunIds', 'attachedRunId', 'activeRunOrigin']) assert.equal(Object.hasOwn(active, field), false, field);
  pass('run truth for a visible idle, an active and an absent session');
  for (const [label, key] of [['idle', visible], ['active', activeKey], ['absent', ABSENT]]) {
    const [mine, theirs] = [await truth(bob, key), await native(bob, key)];
    assert.deepEqual([mine.ok, mine.payload, mine.error?.code, mine.error?.message], [theirs.ok, theirs.payload, theirs.error?.code, theirs.error?.message], label);
    if (label === 'absent') { assert.deepEqual(mine.payload, { session: null }); continue; }
    assert.equal(mine.ok, false);
    assert.match(mine.error.message, /^Session ".*" was not found\.$/);
    for (const secret of [described.sessionId, nativeActive.sessionId]) assert.equal(JSON.stringify(mine).includes(secret), false);
  }
  pass('run truth answers for another person\'s idle and active sessions exactly as native describe');
  const routes = [visible, activeKey, ABSENT];
  assert.deepEqual(await bill(alice, routes), [{ sessionKey: visible, found: true, sessionId: described.sessionId }, { sessionKey: activeKey, found: true, sessionId: nativeActive.sessionId }, { sessionKey: ABSENT, found: false }]);
  assert.deepEqual(await bill(bob, routes), routes.map(sessionKey => ({ sessionKey, found: false })));
  // A pinned profile of a session that nothing has read, so its entry comes from the worker.
  const { sessionKey: pinned, sessionId: pinnedId, authProfileId } = expected.untouched.pop();
  assert.deepEqual(await bill(admin, [pinned]), [{ sessionKey: pinned, found: true, sessionId: pinnedId, authProfileId, authProfileSource: 'user' }]);
  assert.deepEqual(await bill(bob, [pinned]), [{ sessionKey: pinned, found: false }]);
  pass('billing finds own idle and active sessions and a stored pinned profile, and hidden is identical to absent');
  const incognitoKey = (await admin.call('sessions.create', { label: 'private', incognito: true })).key;
  const [hidden, nativeHidden] = [await truth(bob, incognitoKey), await native(bob, incognitoKey)];
  // The direct call is refused before its handler and the dispatched one inside it, so only the noun may differ.
  assert.deepEqual([hidden.ok, hidden.error?.code], [false, nativeHidden.error?.code]);
  for (const frame of [hidden, nativeHidden]) assert.match(frame.error.message, /^(?:Incognito session|Session) ".*" was not found\.$/);
  assert.deepEqual(await bill(bob, [incognitoKey]), [{ sessionKey: incognitoKey, found: false }]);
  assert.equal((await truth(admin, incognitoKey)).ok, true);
  pass('an incognito session is hidden from another person and readable by its owner');
  const unscoped = await person('carol@example.test', ['operator.sessions.read']), reader = await person('dave@example.test', ['operator.read']);
  for (const [method, params] of [['vimicate.runs.read', { sessionKey: visible }], ['vimicate.billing.read', { routes }], ['vimicate.registry.read', {}], ['vimicate.host.health', {}]]) {
    const frame = await raw(unscoped, method, params);
    assert.deepEqual([frame.ok, frame.error?.code], [false, 'FORBIDDEN'], method);
  }
  pass('a caller without operator.read is refused');
  // Plugin API on the real loader. A method nobody registered answers a non-admin with the default admin-scope
  // refusal, so a refusal naming operator.read or operator.write shows the scope the plugin registered.
  const control = await raw(reader, 'vimicate.fixture.unregistered', {});
  assert.deepEqual([control.ok, control.error?.code], [false, 'FORBIDDEN']);
  assert.match(control.error.message, /operator\.admin/);
  // A hello after registration advertises the methods the loader holds.
  const later = connect(reader.options), laterHello = await later.ready;
  later.close();
  const advertised = Array.isArray(laterHello.features?.methods) ? laterHello.features.methods.filter(name => name.startsWith('vimicate.')).sort() : undefined;
  if (advertised) assert.deepEqual(advertised, [...VIMICATE_READ, ...VIMICATE_WRITE].sort(), 'advertised Vimicate methods');
  for (const method of VIMICATE_READ) {
    const asReader = await raw(reader, method, { fixtureProbe: true }), asUnscoped = await raw(unscoped, method, { fixtureProbe: true });
    assert.ok(asReader.ok || asReader.error?.code !== 'FORBIDDEN', `${method} is read-scoped: ${JSON.stringify(asReader.error)}`);
    assert.deepEqual([asUnscoped.ok, asUnscoped.error?.code], [false, 'FORBIDDEN'], method);
    assert.match(asUnscoped.error.message, /operator\.read/u, method);
  }
  for (const method of VIMICATE_WRITE) {
    const asReader = await raw(reader, method, { fixtureProbe: true });
    assert.deepEqual([asReader.ok, asReader.error?.code], [false, 'FORBIDDEN'], method);
    assert.match(asReader.error.message, /operator\.write/u, method);
  }
  pass('every Vimicate method is registered on the real loader with its exact scope', { methods: VIMICATE_READ.length + VIMICATE_WRITE.length, advertised: advertised?.length ?? 'not advertised' });
  assert.ok(model.release() > 0);
  await until('released', () => truth(alice, activeKey), frame => frame.ok && frame.payload.session?.hasActiveRun === false);
  pass('run truth returns to idle when the run ends');
  await checkHistoryProof({ version: report.version, alice, bob, admin, until, pass, send, create, truth, model, expected });

  const { readSegments, pageParams } = await checkPluginSurface({ alice, admin, reader, unscoped, raw, until, pass, bill, expected, dirs, talk, visible, activeKey,
    described, pinned, pinnedId, authProfileId, shareReset });

  // A Talk closure the plugin's loader refuses (stock 11.7) is the expected fail-closed refusal, logged once per attempt.
  const logged = talk && !talk.loads ? output().replace(/^.*vimicate talk consult route unavailable: Talk consult route runtime: import closure integrity mismatch$/gmu, '') : output();
  assert.doesNotMatch(logged, /fingerprint mismatch|integrity mismatch|dispatch is reserved|context\.chat(?:AbortControllers|QueuedTurns)/i);
  pass('no pin, dispatch or removed-registry failure is logged');

  // Reach: the code each RPC repeatably executes in these scenarios must be verified by the loader that serves that RPC, on
  // runtimes whose boundary was measured. Intermittent main-thread modules are counted in the notes but not asserted.
  await send(activeKey, 'HOLD');
  await until('held again', async () => model.heldCount(), count => count > 0);
  report.reach = await measureReach({ alice, bob, admin, unscoped, visible, activeKey, incognitoKey, untouched: [...expected.untouched], unindexed: [...expected.unindexed], family: readSegments, page: () => alice.call('vimicate.history.family', pageParams(0, 0, 3)) });

  model.release();
  const loaders = { runs: dispatchProfile, billing: dispatchProfile, history: historyProfile, registry: historyProfile };
  const unpinned = {};
  report.notes.reach = {};
  for (const [rpc, { main, mainSometimes, workers }] of Object.entries(report.reach)) {
    const profile = loaders[rpc.slice(0, rpc.indexOf('.'))], outside = names => names.filter(name => !inProfile(profile, name)), worker = Object.values(workers).flat();
    report.notes.reach[rpc] = { main: main.length, worker: worker.length, unpinned: outside(main).length + outside(worker).length, sometimesUnpinned: outside(mainSometimes).length };
    const missing = outside([...main, ...worker]);
    if (missing.length) unpinned[rpc] = missing;
  }
  // Attribution itself works only if the calls known to read through the transcript worker show it.
  // 12.13 authorizes describe from its prepared session rows with the same sharing policy, so an absent session named
  // only inside `routes` opens no worker there. `runs.read` names it as a session field, and the Gateway still looks it up.
  const transcriptReads = ['billing.read untouched', ...(['2026.12.13', '2026.12.14', '2026.12.15'].includes(report.version) ? [] : ['billing.read absent']), 'runs.read absent', 'history.family page', 'registry.read'];
  for (const rpc of transcriptReads) assert.ok(report.reach[rpc].workers['config/sessions/session-transcript.worker.js']?.length > 20, `${rpc} worker attribution`);
  for (const rpc of ['billing.read untouched', 'runs.read untouched']) assert.ok(report.reach[rpc].workers['state/openclaw-state-read.worker.js']?.length > 10, `${rpc} state worker attribution`);
  // 12.10, 12.11 and 12.13 read a cold row's facts without storing them, so their unindexed reads run in the state reader, as untouched ones do.
  const rowWriter = ['2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(report.version) ? ['state/openclaw-state-read.worker.js', 10] : ['infra/sqlite-store.worker.js', 40];
  for (const rpc of ['billing.read unindexed', 'runs.read unindexed']) assert.ok(report.reach[rpc].workers[rowWriter[0]]?.length > rowWriter[1], `${rpc} row backfill attribution`);
  if (report.version !== '2026.11.6') assert.deepEqual(unpinned, {}, 'every module an RPC repeatably executes is pinned by its own loader');
  pass(report.version === '2026.11.6' ? 'reach measured per RPC, 11.6 pins are not a measured boundary' : 'every module an RPC repeatably executes is pinned by the loader that serves it');

  // Folding: what repeatably measured reach left outside the history and dispatch roots before the measured roots, zero
  // after, and a negative control that drops one measured root and must leave a measured module outside.
  const folding = await foldReach({ dist: path.join(tree, 'dist'), version: report.version, reach: report.reach, fresh: report.fresh });
  if (folding) {
    report.folding = folding;
    report.notes.folding = { executed: folding.executed, unfolded: folding.unfolded.escapes.length, unfoldedBySite: folding.unfolded.bySite,
      folded: folding.folded.escapes.length, measuredRootsExecuted: `${folding.measuredRootsExecuted.length}/${folding.measuredRoots}`,
      control: folding.control && { dropped: folding.control.dropped, escapes: folding.control.escapes } };
    assert.deepEqual(folding.folded.escapes, [], 'no repeatably measured module escapes the folded closure');
    if (folding.control) {
      assert.equal(folding.control.executed, true, 'the control root executed');
      assert.ok(folding.control.escapes.length > 0, `dropping ${folding.control.dropped} must leave an executed module outside`);
    }
    pass('measured roots fold every repeatably measured escape and dropping one turns the check red', report.notes.folding);
  }
}

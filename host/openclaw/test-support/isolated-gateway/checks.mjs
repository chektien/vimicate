import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { identity } from './client.mjs';
import { checkFreshBackfill } from './fresh-backfill.mjs';
import { measureReach } from './reach.mjs';

const ABSENT = 'agent:main:absent-fixture';
const textOf = message => (Array.isArray(message.content) ? message.content.filter(part => part.type === 'text').map(part => part.text).join('') : String(message.content ?? ''));

/** Every check runs over the WebSocket of a started Gateway. Expected rows come from the seed and the scripted model. */
export async function runChecks({ report, pass, expected, dirs, password, model, pluginDir, sinceStart, connect, alive, output }) {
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
    return client;
  }
  const alice = await person('alice@example.test'), bob = await person('bob@example.test');
  const raw = (who, method, params) => who.call(method, params, { raw: true });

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
  // A compressed cold session, backfilled in a worker that started for it. First, because the broker keeps two such workers.
  if (Object.keys(expected.fresh).length) {
    report.fresh = await checkFreshBackfill({ admin, fresh: expected.fresh, stateDir: dirs.state, pins: DISPATCH_PROFILES[report.version].pins, until });
    report.notes.fresh = Object.fromEntries(Object.entries(report.fresh).map(([rpc, { ended, url, evaluated, executed, unpinned }]) => [rpc, { ended, url, evaluated: evaluated.length, executed: executed.length, unpinned }]));
    for (const [rpc, { unpinned }] of Object.entries(report.fresh)) assert.deepEqual(unpinned, [], `${rpc} fresh backfill worker`);
    pass('a compressed cold session is backfilled in a fresh worker that evaluates only pinned modules', report.notes.fresh);
  }

  // Real turns.
  const create = async label => (await until(`create ${label}`, () => alice.call('sessions.create', { label }), () => true)).key;
  const visible = await create('visible'), activeKey = await create('active');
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
  const truth = (who, sessionKey) => raw(who, 'vimicate.runs.read', { sessionKey });
  const native = (who, key) => raw(who, 'sessions.describe', { key });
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
  assert.ok(model.release() > 0);
  await until('released', () => truth(alice, activeKey), frame => frame.ok && frame.payload.session?.hasActiveRun === false);
  pass('run truth returns to idle when the run ends');

  // Archived pages against the seeded rows.
  const family = { contract: 'sqlite-family-v1', stableSessionKey: expected.key, expectedCurrentSessionId: expected.current, expectedCurrentSessionStartedAtMs: 9000 };
  const readSegments = () => alice.call('vimicate.history.family', { ...family, mode: 'segments', cursor: 0, limit: 128 });
  const census = await readSegments(), archives = Object.entries(expected.archives);
  assert.deepEqual(census.segments.map(segment => segment.sessionId), [...archives.map(([sessionId]) => sessionId), expected.current]);
  const pageParams = (order, offset, limit) => ({ ...family, mode: 'page', familyToken: census.familyToken, sessionId: census.segments[order].sessionId, segmentOrder: order, sourceRevision: census.segments[order].sourceRevision, offset, limit });
  for (const limit of [1, 2, 3, 16]) for (const [order, [, seeded]] of archives.entries()) {
    const rows = [], starts = [];
    for (let offset = 0; ;) {
      const page = await alice.call('vimicate.history.family', pageParams(order, offset, limit));
      starts.push(offset);
      assert.equal(page.totalMessages, seeded.length);
      rows.unshift(...page.messages.map(message => [message.__openclaw?.id, message.role, textOf(message)]));
      if (!page.hasMore) break;
      assert.ok(page.nextOffset > offset);
      offset = page.nextOffset;
    }
    assert.deepEqual(rows, seeded, `limit ${limit}`);
    assert.deepEqual(starts, Array.from({ length: Math.ceil(seeded.length / limit) }, (_, i) => i * limit), `limit ${limit}`);
  }
  pass('archived pages match the seeded rows at page sizes 1, 2, 3 and 16');
  for (const [change, pattern] of [[{ familyToken: 'x'.repeat(43) }, /stale/], [{ expectedCurrentSessionStartedAtMs: 8999 }, /generation changed/], [{ sessionId: archives[1][0] }, /selector/], [{ offset: -1 }, /offset/]]) {
    const frame = await raw(alice, 'vimicate.history.family', { ...pageParams(0, 0, 2), ...change });
    assert.equal(frame.ok, false);
    assert.match(frame.error.message, pattern);
  }
  pass('a stale token, a stale epoch, a wrong selector and a bad offset are refused');

  // Registry.
  const entry = { threadID: visible, parentProjectID: 'fixture', label: 'Visible', state: 'active', order: 1, currentBinding: { backend: 'openclaw', stableSessionKey: visible, state: 'current', sessionID: 'client-claim' }, bindings: [] };
  const upsert = { contract: 'host-current-v1', mode: 'upsert', entries: [entry] };
  assert.equal((await alice.call('vimicate.registry.updateThreads', upsert)).outcome, 'updated');
  const stored = await alice.call('vimicate.registry.read', {});
  assert.equal(JSON.parse(stored.threads.json).threads[0].currentBinding.sessionID, described.sessionId);
  const denied = await raw(reader, 'vimicate.registry.updateThreads', upsert);
  assert.equal(denied.ok, false);
  assert.match(JSON.stringify(denied.error), /operator\.write/);
  await admin.call('sessions.reset', { key: visible });
  const before = stored.currentSessionGenerations[visible];
  const reset = await until('reset generation', () => alice.call('vimicate.registry.read', {}), value => {
    const now = value.currentSessionGenerations[visible];
    return now && (now.sessionId !== before.sessionId || now.sessionStartedAtMs !== before.sessionStartedAtMs);
  });
  const currentId = reset.currentSessionGenerations[visible].sessionId;
  assert.equal(JSON.parse(reset.threads.json).threads[0].currentBinding.sessionID, currentId);
  pass('registry stores the native generation, refuses a read-only caller and follows a reset');

  // Narration.
  await alice.call('fixture.preamble', { sessionKey: visible, sessionId: currentId, runId: 'fixture-run', text: 'Isolated preamble' });
  const narration = await until('narration', () => alice.call('vimicate.narration.page', { contract: 'shared-narration-v1', stableSessionKey: visible, sessionId: currentId, cursor: 0, limit: 128 }), page => page.records.length > 0);
  assert.deepEqual(narration.records.map(record => [record.text, record.runId]), [['Isolated preamble', 'fixture-run']]);
  pass('narration is recorded from the native event bus and paged');

  // Files.
  const project = { projectId: 'fixture', path: 'guide.md' }, location = { location: 'project', ...project };
  assert.deepEqual((await alice.call('vimicate.projectFiles.list', { projectId: 'fixture', path: '' })).entries.map(file => [file.name, file.kind]), [['guide.md', 'text']]);
  assert.equal((await alice.call('vimicate.projectFiles.read', project)).text, '# fixture guide\n');
  assert.equal((await alice.call('vimicate.files.resolve', { sourcePath: path.join(dirs.project, 'guide.md'), projectId: 'fixture' })).path, 'guide.md');
  const file = await alice.call('vimicate.files.read', location);
  const chunk = await alice.call('vimicate.files.exportChunk', { ...location, size: file.size, mtimeMs: file.mtimeMs, offset: 0 });
  assert.equal(Buffer.from(chunk.dataBase64, 'base64').toString(), '# fixture guide\n');
  for (const escape of ['../../state/openclaw.json', '/etc/hosts']) assert.equal((await raw(alice, 'vimicate.projectFiles.read', { projectId: 'fixture', path: escape })).ok, false);
  pass('files list, read, resolve and export, and traversal is refused');

  // Host health from delivered WebSocket responses.
  const health = () => alice.call('vimicate.host.health', {}), counts = [];
  const first = await health();
  assert.deepEqual([first.historySamples5m, first.historyP90Ms5m], [0, null]);
  counts.push(first.historySamples5m);
  await sleep(300);
  for (let i = 0; i < 6; i++) await alice.call('chat.history', { sessionKey: activeKey, limit: 20 });
  counts.push((await until('six samples', health, value => value.historySamples5m >= 6)).historySamples5m);
  await readSegments();
  await alice.call('sessions.list', {});
  const seven = await until('seven samples', health, value => value.historySamples5m >= 7);
  await sleep(500);
  counts.push((await health()).historySamples5m);
  assert.deepEqual(counts, [0, 6, 7], 'one sample per delivered chat.history or family response, and nothing else');
  assert.ok(Number.isFinite(seven.historyP90Ms5m) && Number.isFinite(seven.gatewayStallMaxMs5m));
  assert.ok(seven.top.length <= 3 && seven.top.every(item => !item.name.includes('/')));
  assert.equal((await raw(alice, 'vimicate.host.health', { sessionKey: visible })).ok, false);
  pass('host health rises from delivered history responses only', { samples: counts, p90Ms: seven.historyP90Ms5m, stallMs: seven.gatewayStallMaxMs5m, pressure: seven.memoryPressure, top: seven.top.length });

  assert.doesNotMatch(output(), /fingerprint mismatch|integrity mismatch|dispatch is reserved|context\.chat(?:AbortControllers|QueuedTurns)/i);
  pass('no pin, dispatch or removed-registry failure is logged');

  // Reach: each RPC's code must be verified by the loader that serves that RPC, on runtimes whose boundary was measured.
  await send(activeKey, 'HOLD');
  await until('held again', async () => model.heldCount(), count => count > 0);
  report.reach = await measureReach({ alice, bob, admin, unscoped, visible, activeKey, incognitoKey, untouched: [...expected.untouched], unindexed: [...expected.unindexed], family: readSegments, page: () => alice.call('vimicate.history.family', pageParams(0, 0, 3)) });

  model.release();
  const loaders = { runs: DISPATCH_PROFILES[report.version].pins, billing: DISPATCH_PROFILES[report.version].pins, history: PROFILES[report.version].pins, registry: PROFILES[report.version].pins };
  const unpinned = {};
  report.notes.reach = {};
  for (const [rpc, { main, mainSometimes, workers }] of Object.entries(report.reach)) {
    const pins = loaders[rpc.slice(0, rpc.indexOf('.'))], outside = names => names.filter(name => !Object.hasOwn(pins, name)), worker = Object.values(workers).flat();
    report.notes.reach[rpc] = { main: main.length, worker: worker.length, unpinned: outside(main).length + outside(worker).length, sometimesUnpinned: outside(mainSometimes).length };
    const missing = outside([...main, ...worker]);
    if (missing.length) unpinned[rpc] = missing;
  }
  // Attribution itself works only if the calls known to read through the transcript worker show it.
  for (const rpc of ['billing.read untouched', 'billing.read absent', 'runs.read absent', 'history.family page', 'registry.read']) assert.ok(report.reach[rpc].workers['config/sessions/session-transcript.worker.js']?.length > 20, `${rpc} worker attribution`);
  for (const rpc of ['billing.read untouched', 'runs.read untouched']) assert.ok(report.reach[rpc].workers['state/openclaw-state-read.worker.js']?.length > 10, `${rpc} state worker attribution`);
  for (const rpc of ['billing.read unindexed', 'runs.read unindexed']) assert.ok(report.reach[rpc].workers['infra/sqlite-store.worker.js']?.length > 40, `${rpc} row backfill attribution`);
  if (report.version !== '2026.11.6') assert.deepEqual(unpinned, {}, 'every module an RPC executes is pinned by its own loader');
  pass(report.version === '2026.11.6' ? 'reach measured per RPC, 11.6 pins are not a measured boundary' : 'every module an RPC executes is pinned by the loader that serves it');
}

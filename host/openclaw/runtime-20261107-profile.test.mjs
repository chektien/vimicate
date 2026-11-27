import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { loadSqliteHistoryRuntime } from './sqlite-history-runtime.mjs';
import { loadSessionRunTruthRuntime, registerSessionRunTruth } from './session-run-truth.mjs';
import { registerSessionBilling } from './session-billing.mjs';
import { DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';
import { SANITATION_PINS } from './runtime-reach-november7-display.mjs';
import { HISTORY_REACH_PINS, SHARED_REACH_PINS } from './runtime-reach-november7.mjs';
import { TRANSCRIPT_WORKER_PINS_A } from './worker-bundle-november7-transcript-a.mjs';
import { TRANSCRIPT_WORKER_PINS_B } from './worker-bundle-november7-transcript-b.mjs';

// Point OPENCLAW_PROFILE_BYTES at an installed-layout 2026.11.7 tree (pristine or composed) to run the byte audits.
const supplied = process.env.OPENCLAW_PROFILE_BYTES;
const root = supplied && JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === '2026.11.7' ? supplied : undefined;
const profile = PROFILES['2026.11.7'], dispatch = DISPATCH_PROFILES['2026.11.7'], prior = PROFILES['2026.11.6'];
const CLI = 'config/sessions/transcript-cli-session-history-C7UKuswt.mjs';
const COMPOSED = 'f2b33e0f65bd1bec1f0c6102bfdc846ee5ed5c6354a43516e4ed6ee6bec83ff4';
const stem = name => name.replace(/-[A-Za-z0-9_-]{8}(\.m?js)$/u, '$1');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const dist = name => fs.readFile(path.join(root, 'dist', name));
const named = {
  'chat-history-pages-MvIurjv5.mjs:n': 'readChatHistoryPage',
  'chat-history-pages-MvIurjv5.mjs:r': 'enrichChatHistoryCompactionMarkers',
  'chat-history-pages-MvIurjv5.mjs:i': 'prepareChatHistoryResponsePage',
  'chat-history-budget-DJl_F25V.mjs:l': 'replaceOversizedChatHistoryMessages',
  'session-utils.fs-bIf8ZZfW.mjs:t': 'capArrayByJsonBytes',
  'transcript-image-artifacts-CcmdOg97.mjs:i': 'composeTranscriptDisplay',
  'session-accessor.sqlite-transcript-watermark-DvPLwYtq.mjs:t': 'readSessionTranscriptWatermark',
  'runtime-process-entrypoints-Blm_vyJm.mjs:n': 'runtimeProcessEntrypoints',
  'sessions-read-_Qhbpr-r.mjs:t': 'sessionReadHandlers',
  'gateway-method-runtime-BMBlmP3B.mjs:t': 'dispatchGatewayMethod',
};
// The readers behind one session entry and behind a session that is not in memory. Billing returns what the first
// group reads, and describe decides from both.
const ENTRY_READERS = ['config/sessions/session-transcript.worker.js', 'config/sessions/transcript-session-entry-read.worker-BQqRDsQO.mjs',
  'config/sessions/transcript-session-entry-read-result.worker-DbyKV9_a.mjs', 'config/sessions/transcript-session-accessor.sqlite-entry-read-CxWSm3LG.mjs',
  'config/sessions/transcript-session-accessor.sqlite-entry-facts.worker-DatAam6T.mjs', 'config/sessions/transcript-store-entry-Ch3rW6qd.mjs',
  'config/sessions/transcript-session-canonical-key-xrxvccTe.mjs', 'config/sessions/transcript-openclaw-agent-db-readonly-open-Dv_3T_P6.mjs'];
const STATE_READERS = ['state/openclaw-state-read.worker.js', 'state/openclaw-state-read-openclaw-state-read-handlers-BQRCNakV.mjs', 'state/openclaw-state-read-placement-read-projection-By4aCcWW.mjs'];
/** The row backfill a read of an unloaded session schedules, whose stored result a later read can return. */
const ROW_BACKFILL = ['session-row-transcript-backfill.worker-Lgqkh6rX.mjs', 'state/openclaw-agent-execution.worker.js', 'session-display-projection-Gw_AmJmJ.mjs',
  'session-worker-execution-source-CT1To1FH.mjs', 'sqlite-worker-store-B38UlOyR.mjs', 'openclaw-agent-db-engine-LtxnqgCi.mjs'];
// One-byte drift in any of these must refuse. The classes are the decisions a dispatched describe or a
// history page relies on. The complete boundary is stated in runtime-reach-november7.mjs.
const CLASSES = {
  routing: [dispatch, ['plugin-sdk/gateway-method-runtime.js', 'gateway-method-runtime-BMBlmP3B.mjs', 'server-plugin-in-process-dispatch-5jy1XQ1d.mjs',
    'server-in-process-dispatch-BNCyhyCR.mjs', 'server-in-process-dispatch-CtHyUQL3.mjs', 'server-methods-CQRKbPQx.mjs', 'server-methods-D6OrYwUt.mjs',
    'lazy-core-handlers-CzhLmFts.mjs', 'core-handlers-CrMyIq4b.mjs', 'core-method-policy-CcbxxGLc.mjs', 'gateway-request-scope-BvvDhs5D.mjs', 'registry-lYllqfFW.mjs',
    'sessions-read-DYhbx-G9.mjs', 'sessions-read-_Qhbpr-r.mjs', 'protocol-validator-eSFGFzTX.mjs']],
  authorization: [dispatch, ['request-authorization-C5DsQU7j.mjs', 'request-authorization-B2cELQYF.mjs', 'method-scopes-Dpyb0Ck-.mjs', 'role-policy-15uLJJ6i.mjs',
    'operator-role-policy-Ba_rlzgV.mjs', 'operator-scopes-CULmYfyY.mjs', 'operator-access-policy-DMC07wm1.mjs', 'server-plugin-in-process-authority-0MaoJJMD.mjs',
    'admitted-run-context-0nydjd-r.mjs', 'authorization-lifetime-qBbc4Xfj.mjs', 'message-handler-C115YLbq.mjs', 'agent-database-admission-BLpHiStH.mjs']],
  visibility: [dispatch, ['session-sharing-policy-BbarkIuJ.mjs', 'session-sharing-incognito-Bvu6NB_A.mjs', 'session-sharing-read-CV3WiDfE.mjs', 'session-sharing-read-WjmADm2Y.mjs',
    'session-sharing-preparation-BfnSDoNI.mjs', 'session-list-visibility-CoDGotIh.mjs', 'session-row-projection-DdlZe9aJ.mjs', 'session-row-projection-access-CjLImwLs.mjs',
    'session-row-prepared-read-sWz2w5Cz.mjs', 'session-row-presentation-CpRi9TqP.mjs', 'agent-run-registry-BgxXNjex.mjs']],
  sanitation: [profile, ['chat-display-projection.sanitize-DYNE5Y5I.mjs', 'chat-display-projection.core-BSOFbjve.mjs', 'chat-display-projection.history-D5oblcFC.mjs',
    'chat-display-projection.canvas-XAAIxHM8.mjs', 'chat-message-content-DNUdbbJ8.mjs', 'strip-inbound-meta-BMUpr5S_.mjs', 'user-envelope-display-CY_79-Ey.mjs',
    'internal-runtime-context-BEUlDNuI.mjs', 'reasoning-tags-DL3sP_9k.mjs', 'tool-call-xml-DSl4fabj.mjs', 'directive-tags-batch-D0CxS-zY.mjs']],
  workerReaders: [dispatch, [...ENTRY_READERS, ...STATE_READERS]],
  rowBackfill: [dispatch, ROW_BACKFILL],
  workerSelection: [profile, ['runtime-worker-url-DRDkoS4J.mjs', 'runtime-process-url-BgweF11c.mjs', 'runtime-worker-generation-DrfyQnHd.mjs', 'runtime-process-entrypoints-Blm_vyJm.mjs',
    'runtime-process-bootstrap.generated-BU-efrDG.mjs', 'worker-pool-sizing-BAFxhrtU.mjs', 'worker-task-pool-CrertHY_.mjs', 'worker-task-pool-registry-CNIgRpUN.mjs',
    'session-transcript-worker-resources-DPiiGx2Q.mjs', 'session-transcript-worker-runtime-DtmYd76H.mjs', 'session-history-worker-runtime-Db_Tgegw.mjs', 'config/sessions/session-transcript.worker.js']],
};
// Static and minified `import{…}from"…"`, side-effect imports, re-exports and literal dynamic imports.
const IMPORT = /(?:import|export)\s*(?:[^'"`]*?from\s*)?["'](\.{1,2}\/[^"']+)["']|import\(\s*["'`](\.{1,2}\/[^"'`$]+)["'`]\s*\)/g;
const imports = (name, text) => [...text.matchAll(IMPORT)].map(match => ({ dynamic: match[1] === undefined,
  target: path.posix.normalize(path.posix.join(path.posix.dirname(name), match[1] ?? match[2])) }));

test('11.7 bindings name the audited functions and every pin matches the bytes', { skip: !root }, async () => {
  for (const [binding, name] of Object.entries(named)) {
    const [filename, key] = binding.split(':');
    assert.match((await dist(filename)).toString(), new RegExp(`export \\{[^}]*\\b${name} as ${key}\\b`), binding);
  }
  for (const [filename, pin] of Object.entries({ ...profile.pins, ...dispatch.pins })) {
    assert.ok((Array.isArray(pin) ? pin : [pin]).includes(sha(await dist(filename))), filename);
  }
});

test('11.7 keeps every 11.6 owner pinned and loads only main-thread bound modules', () => {
  const stems = new Map();
  for (const name of Object.keys(profile.pins)) stems.set(stem(name), (stems.get(stem(name)) ?? 0) + 1);
  const before = new Map();
  for (const name of Object.keys(prior.pins)) before.set(stem(name), (before.get(stem(name)) ?? 0) + 1);
  for (const [name, count] of before) assert.ok((stems.get(name) ?? 0) >= count, `${name} keeps ${count} pinned copies`);
  const dispatchStems = new Set(Object.keys(dispatch.pins).map(stem));
  for (const name of Object.keys(DISPATCH_PROFILES['2026.11.6'].pins)) assert.ok(dispatchStems.has(stem(name)), name);
  assert.ok(dispatchStems.has('server-plugin-in-process-authority.mjs'), 'the caller-authority owner is pinned');
  const bound = [...Object.values(profile.bindings.chat), profile.bindings.preparePage, profile.bindings.readers,
    profile.bindings.display, profile.bindings.accessor].map(([filename]) => filename);
  assert.deepEqual([...new Set(bound)].sort(), [...profile.loads].sort());
  for (const filename of profile.loads) {
    assert.ok(Object.hasOwn(profile.pins, filename), `${filename} is pinned`);
    assert.ok(!filename.startsWith('config/'), `${filename} is not a worker module`);
  }
});

test('each duplicated 11.7 stem is one implementation, and the pins name it', { skip: !root }, async () => {
  // The named owners. Reach tables also hold unrelated modules that share a stem, such as `runtime`.
  const pinned = Object.keys({ ...profile.pins, ...dispatch.pins }), reach = { ...HISTORY_REACH_PINS, ...SANITATION_PINS, ...SHARED_REACH_PINS,
    ...Object.fromEntries(Object.keys({ ...TRANSCRIPT_WORKER_PINS_A, ...TRANSCRIPT_WORKER_PINS_B }).map(name => [`config/sessions/${name}`, true])) };
  const stems = new Set([...Object.keys(profile.pins).filter(name => !Object.hasOwn(reach, name)), ...Object.keys(DISPATCH_PROFILES['2026.11.6'].pins).map(stem),
    'server-plugin-in-process-authority.mjs'].map(stem));
  const entries = [...await fs.readdir(path.join(root, 'dist')), ...(await fs.readdir(path.join(root, 'dist/config/sessions'))).map(name => `config/sessions/${name}`)];
  let duplicated = 0;
  for (const name of stems) {
    const copies = entries.filter(entry => stem(entry) === name);
    if (copies.length < 2) continue;
    duplicated++;
    // A namespace facade declares nothing. It can only forward what it imports.
    const texts = await Promise.all(copies.map(async copy => (await dist(copy)).toString()));
    const body = text => text.replace(/^\/\/.*$/gmu, '').replace(/(?:import|export)\s*(?:[^'"`;(]*?from\s*)?["'][^"']+["'];?/gu, '').replace(/export\s*\{[^}]*\};?/gu, '').trim();
    const implementations = copies.filter((_, index) => body(texts[index]) !== '');
    copies.forEach((copy, index) => {
      if (implementations.includes(copy) || /export\s*\{\s*\}/u.test(texts[index])) return;
      const targets = imports(copy, texts[index]).filter(edge => !edge.dynamic).map(edge => edge.target);
      assert.ok(implementations.some(target => targets.includes(target)), `${copy} forwards to the implementation`);
    });
    // Two stems are separate modules that share a file name, as in 11.6.
    const expected = { 'config/sessions/transcript-paths.mjs': 3, 'config/sessions/transcript-sender-identity.mjs': 2 }[name] ?? 1;
    assert.equal(implementations.length, expected, `${name}: ${implementations.join(', ')}`);
    for (const implementation of implementations) assert.ok(pinned.includes(implementation), `${implementation} is pinned`);
  }
  assert.ok(duplicated >= 30, `${duplicated} duplicated stems`);
  // The method loader imports the sessions-read facade, whose only source is the pinned implementation.
  const loaders = entries.filter(entry => stem(entry) === 'core-handlers.mjs');
  const edges = (await Promise.all(loaders.map(async loader => imports(loader, (await dist(loader)).toString())))).flat()
    .filter(edge => stem(edge.target) === 'sessions-read.mjs');
  assert.deepEqual(edges, [{ dynamic: true, target: 'sessions-read-DYhbx-G9.mjs' }]);
});

test('every module the Claude history worker can import is pinned', { skip: !root }, async () => {
  const closure = async dynamic => {
    const found = new Set(), stack = [CLI];
    while (stack.length) {
      const file = stack.pop();
      if (found.has(file)) continue;
      found.add(file);
      for (const edge of imports(file, (await dist(file)).toString())) if (dynamic || !edge.dynamic) stack.push(edge.target);
    }
    return found;
  };
  assert.equal((await closure(false)).size, 126, 'the worker and 125 modules through static imports');
  const seen = await closure(true);
  assert.equal(seen.size, 132, 'six more through literal dynamic imports');
  for (const file of seen) assert.ok(Object.hasOwn(profile.pins, file), `${file} is pinned`);
});

test('every routing, authorization, visibility, sanitation and worker-selection owner is pinned', () => {
  for (const [name, [owner, files]] of Object.entries(CLASSES)) for (const file of files) assert.ok(Object.hasOwn(owner.pins, file), `${name}: ${file}`);
  // The three reachable modules local repairs edit admit exactly stock and composed bytes. Nothing else has a second hash.
  assert.deepEqual(Object.entries(dispatch.pins).filter(([, pin]) => Array.isArray(pin)), [
    [CLI, profile.pins[CLI]],
    ['admitted-run-context-0nydjd-r.mjs', ['62c2c1d9292ae688bf95fe5bdb2ab00e1ff12465764d93be11f7e1a0d0ad904b', '707bd2c179c8f351c0f0ff78db354eb6e46263ed9578bbe82ceec446337ed1e4']],
    ['session-row-prepared-read-sWz2w5Cz.mjs', ['1b46945477dc13a9522f127226c4db0becbbe564317de70053a9a03e03761179', '3f935396d79518df254c57b9c846392938b943eedf3b298689fe5eeb7f895372']],
  ].sort(([a], [b]) => Object.keys(dispatch.pins).indexOf(a) - Object.keys(dispatch.pins).indexOf(b)));
  assert.deepEqual(Object.entries(profile.pins).filter(([, pin]) => Array.isArray(pin)).map(([name]) => name), [CLI]);
});

test('drift in each reachable class refuses, and only the loader that relies on it', { skip: !root, timeout: 600_000 }, async t => {
  // One fixture per loader. With both sets in one, the history imports get far enough to leave Node an unhandled link failure.
  const loaders = [];
  for (const [loads, pins] of [[loadSqliteHistoryRuntime, profile.pins], [loadSessionRunTruthRuntime, dispatch.pins]]) {
    const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-117-class-')));
    t.after(() => fs.rm(fixture, { recursive: true, force: true }));
    await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.7' }));
    for (const name of new Set([...Object.keys(pins), ...Object.values(CLASSES).flatMap(([, files]) => files)])) {
      await fs.mkdir(path.dirname(path.join(fixture, 'dist', name)), { recursive: true });
      await fs.copyFile(path.join(root, 'dist', name), path.join(fixture, 'dist', name));
    }
    loaders.push([loads, pins, fixture]);
  }
  // Without drift each loader passes its pins and then fails on the fixture's missing dependencies, so a pin refusal is distinguishable.
  const refusal = /fingerprint mismatch|integrity mismatch/;
  for (const [loads, , fixture] of loaders) await assert.rejects(loads(fixture), error => !refusal.test(error.message));
  for (const [label, [owner, files]] of Object.entries(CLASSES)) for (const name of files) for (const [loads, pins, fixture] of loaders) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    const flipped = Buffer.from(bytes); flipped[Math.floor(flipped.length / 2)] ^= 1;
    await fs.writeFile(target, flipped);
    const pinned = Object.hasOwn(pins, name);
    await assert.rejects(loads(fixture), error => refusal.test(error.message) === pinned && (!pinned || error.message.endsWith(name)), `${label}: ${name}`);
    if (pins === owner.pins) assert.ok(pinned, `${label}: ${name}`);
    await fs.writeFile(target, bytes);
  }
});

test('a drifted worker reader refuses run truth and billing instead of answering from it', { skip: !root, timeout: 600_000 }, async t => {
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-117-worker-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.7' }));
  for (const name of [...Object.keys(dispatch.pins), ...ENTRY_READERS, ...STATE_READERS, ...ROW_BACKFILL]) {
    await fs.mkdir(path.dirname(path.join(fixture, 'dist', name)), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), path.join(fixture, 'dist', name));
  }
  for (const name of [...ENTRY_READERS, ...STATE_READERS, ...ROW_BACKFILL]) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target), flipped = Buffer.from(bytes);
    flipped[Math.floor(flipped.length / 2)] ^= 1;
    await fs.writeFile(target, flipped);
    const methods = new Map();
    const api = { registerGatewayMethod: (method, handler) => methods.set(method, handler),
      runtime: { agent: { session: { getSessionEntryAsync: async () => assert.fail('billing read an entry through a drifted reader') } } } };
    registerSessionBilling(api, { packageRoot: fixture });
    registerSessionRunTruth(api, { packageRoot: fixture });
    for (const [method, params] of [['vimicate.billing.read', { routes: ['agent:main:x'] }], ['vimicate.runs.read', { sessionKey: 'agent:main:x' }]]) {
      let reply;
      await methods.get(method)({ params, respond: (...args) => { reply = args; } });
      assert.equal(reply[0], false, `${method} ${name}`);
      assert.deepEqual([reply[2].code, reply[2].message], ['UNAVAILABLE', `Active-run identity runtime integrity mismatch: ${name}`], method);
    }
    await fs.writeFile(target, bytes);
  }
});

test('every worker bundle that serves a loader\'s reads is pinned whole by that loader', { skip: !root }, async () => {
  const bundle = async entry => {
    const found = new Set(), stack = [entry];
    while (stack.length) {
      const file = stack.pop();
      if (found.has(file)) continue;
      found.add(file);
      for (const { target } of imports(file, (await dist(file)).toString())) stack.push(target);
    }
    return found;
  };
  const transcript = await bundle('config/sessions/session-transcript.worker.js'), state = await bundle('state/openclaw-state-read.worker.js');
  assert.deepEqual([transcript.size, state.size], [437, 237]);
  for (const file of transcript) for (const [label, pins] of [['dispatch', dispatch.pins], ['history', profile.pins]]) assert.ok(Object.hasOwn(pins, file), `${label}: ${file}`);
  for (const file of state) assert.ok(Object.hasOwn(dispatch.pins, file), `dispatch: ${file}`);
  // Both bundles are closed. Nothing in them imports a main-thread chunk that the rule above would miss.
  for (const file of transcript) assert.ok(file.startsWith('config/sessions/'), file);
  for (const file of state) assert.ok(file.startsWith('state/'), file);
});

test('the Claude history worker admits exactly the pristine and composed repair bytes', () => {
  assert.deepEqual(profile.pins[CLI], ['f5251444fd4747627e93abf3142313bb0330e7e4c8f979993a813f261091a059', COMPOSED]);
  const admitted = [profile.pins[CLI], ...Object.entries(profile.pins).filter(([name]) => name !== CLI).map(([, pin]) => pin)].flat();
  // The 11.6 row text still applies to 11.7 but binds renamed imports (a date-string parser for
  // numeric timestamps). Those bytes, and the 11.6 composition, must never be admitted.
  for (const refused of ['1c1ca019e1544eb504c11e9aa5a287c7bb74dbf3c961edec833f0cae015561b8', ...prior.pins['config/sessions/transcript-cli-session-history-NZRv6SgL.mjs']]) {
    assert.equal(admitted.includes(refused), false, refused);
  }
});

test('11.7 history and run identity load from a real tree, and one-byte drift is refused before import', { skip: !root, timeout: 600_000 }, async t => {
  const history = await loadSqliteHistoryRuntime(root);
  assert.equal(typeof history.chat.i, 'function');
  assert.equal(typeof history.preparePage, 'function');
  const runtime = await loadSessionRunTruthRuntime(root);
  assert.equal(runtime.dispatch, true);
  // Outside an authenticated plugin request scope, dispatch must refuse rather than act.
  await assert.rejects(runtime.describe({ params: { key: 'agent:main:x' }, respond: () => {} }), /Gateway method dispatch is reserved/);
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-117-pins-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.7' }));
  for (const name of [...Object.keys(profile.pins), ...Object.keys(dispatch.pins)]) {
    const target = path.join(fixture, 'dist', name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), target);
  }
  // The fixture has no dependencies, so reaching an import would fail differently.
  for (const name of Object.keys(profile.pins)) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSqliteHistoryRuntime(fixture), new RegExp(`fingerprint mismatch: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), name);
    await fs.writeFile(target, bytes);
  }
  for (const name of Object.keys(dispatch.pins)) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSessionRunTruthRuntime(fixture), /integrity mismatch/, name);
    await fs.writeFile(target, bytes);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { DISPATCH_PROFILES, loadDispatchDescribe } from './session-run-truth-dispatch.mjs';
import { HOST_CLOSURE_NOVEMBER_11, verifyPinnedClosure, HOST_CLOSURE_MAX_FILES } from './runtime-closure-november11.mjs';
import { HOST_CLOSURE_DECEMBER_3 } from './runtime-closure-december3.mjs';
import { HOST_CLOSURE_DECEMBER_4 } from './runtime-closure-december4.mjs';
import { HOST_CLOSURE_DECEMBER_5 } from './runtime-closure-december5.mjs';
import { HOST_CLOSURE_DECEMBER_6 } from './runtime-closure-december6.mjs';
import { HOST_CLOSURE_DECEMBER_7 } from './runtime-closure-december7.mjs';
import { HOST_CLOSURE_DECEMBER_10 } from './runtime-closure-december10.mjs';
import { HOST_CLOSURE_DECEMBER_11 } from './runtime-closure-december11.mjs';
import { HOST_CLOSURE_DECEMBER_13 } from './runtime-closure-december13.mjs';
import { HOST_CLOSURE_DECEMBER_14, HOST_CLOSURE_DECEMBER_14_ROOTS, HOST_CLOSURE_DECEMBER_14_DYNAMIC,
  HOST_CLOSURE_DECEMBER_14_TABLES } from './runtime-closure-december14.mjs';
import { loadSqliteHistoryRuntime, SQLITE_HISTORY_SUPPORTED_RUNTIMES } from './sqlite-history-runtime.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultCoreRoute, loadTalkConsultRuntime,
  talkConsultCoreRouteHashes } from './talk-consult-runtime.mjs';
import crypto from 'node:crypto';

const version = '2026.12.14';
const STOCK = '4e1be2b757bc26a176482791eaa34bab481acc1ed78c02bf7485cb9332ce9d90';
// The core, Talk-publisher and catalog owners inside this boundary that the 12.14 publishers change, and the
// Claude CLI session history index. Their 12.14 core and core plus Talk digests go in PUBLISHED.
const CATALOG_OWNER = 'prepared-model-catalog-worker-CD47kMyx.mjs';
const TALK_OWNER = 'agent-consult-tool-BQkI9mvM.mjs';
const COMPOSED_OWNER = 'infra/shared-worker-host-cli-session-history-7xwq1AZl.mjs';
const TALK_STOCK = 'e51d36bd5bbbdf04098c26ed4389fceb643a785c83bd27ff1d8f6a6591d68276';
const PREWARM_STUB = 'session-row-projection-Dn1m0sQY.mjs';
// The 12.14 core composition and core plus Talk: host and Talk digests and the Talk publisher's owner hashes.
// Written by audit-composed-release.mjs --apply from the agent repo's 12.14 publishers. Undefined would mean stock only.
const PUBLISHED = Object.freeze({
  'core': '04fd77be9900fa9538baad3f6473c365a849fcbfac04db1ba09079caa4a33930',
  'coreTalk': '67c0d3bc9e88839564a0fc479fb5569d88b396e0af000acc466ffb681e53902a',
  'talkCore': '066d90f7b6e2b58213d64fdcd86638b9e8def9391227bd46b3e3dc25ee2ec96d',
  'talkCoreTalk': '2104598821abb518dece22c97a6a88fe4d9337636d2f54b8726f3a0f301b8922',
  'coreRoute': {
    'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-Dzn8Ye2M.mjs': '96225053c31fc6cc44bb6126ce96adcb97d97fed41cba4acc390956717a918e9',
    'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
    'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
    'agent-command-lvLGo6WX.mjs': '6f15d6f9c3c1f839f62a229131dde582c5def3c87a422704be9932114e8f1ad5'
  }
});
// The 12.14 Talk publisher's reviewed outputs. Four owners keep their stock 12.13 bytes and so their 12.13 outputs.
// The core route pins exactly these and the core-owned agent command, one hash each.
const TALK_OUTPUTS = Object.freeze({
  'agent-consult-tool-BQkI9mvM.mjs': '434ae0bb098a0c4ca61f3c2de9652e07af00a05bb02dbca64f948cc6bb5581ae',
  'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
  'handlers-Dzn8Ye2M.mjs': '96225053c31fc6cc44bb6126ce96adcb97d97fed41cba4acc390956717a918e9',
  'plugin-sdk/realtime-voice-provider.js': '67e8fb117fd208ca1d2ea443ebead043c0cad3efad0c6a7d11a23350249ecdc0',
  'realtime-quicksilver-delegation-controller-CtnM4q_y.mjs': '3a6286ab46b9059f80104475e67e51a64cffed20905061a37cea6531cb91632f',
});
const GENERATIONS = PUBLISHED ? [PUBLISHED] : [];
const HOST_ACCEPTED = [STOCK, ...GENERATIONS.flatMap(generation => [generation.core, generation.coreTalk])];
const CORE_TALK_DIGESTS = GENERATIONS.map(generation => generation.coreTalk);
/** The core digest of the same generation as a core plus Talk digest. */
const coreOf = coreTalk => GENERATIONS.find(generation => generation.coreTalk === coreTalk)?.core;
// A core that changes nothing in the Talk closure keeps the stock Talk digest, so that one is listed once.
const TALK_ACCEPTED = [...new Set([TALK_STOCK, ...(PUBLISHED ? [PUBLISHED.talkCore, PUBLISHED.talkCoreTalk] : [])])];
const RESET_OWNERS = ['session-reset.kernel-B7i5QU_R.mjs', 'session-reset.worker-CKYmkaih.mjs', 'session-accessor.sqlite-entry-store-vlBY8RR9.mjs'];
async function suppliedRoot(variable) {
  const supplied = process.env[variable];
  if (!supplied) return undefined;
  return JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? fs.realpath(supplied) : undefined;
}
const root = await suppliedRoot('OPENCLAW_PROFILE_BYTES');
const composedRoot = await suppliedRoot('OPENCLAW_PROFILE_COMPOSED_BYTES');

/** A dist holding only copied closure files, so a variant never touches the supplied package. */
async function copyClosure(t, from) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1214-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, 'dist');
  for (const name of HOST_CLOSURE_DECEMBER_14.paths) {
    await fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true });
    await fs.copyFile(path.join(from, 'dist', name), path.join(dist, name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return dir;
}

test('12.14 binds native history and authorized dispatch to the same complete pin set and keeps 12.13 to 11.11', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_DECEMBER_14);
  assert.equal(dispatch.closure, HOST_CLOSURE_DECEMBER_14);
  assert.deepEqual(history.pins, {});
  assert.deepEqual(dispatch.pins, {});
  for (const [rollback, closure] of [['2026.12.13', HOST_CLOSURE_DECEMBER_13], ['2026.12.11', HOST_CLOSURE_DECEMBER_11], ['2026.12.10', HOST_CLOSURE_DECEMBER_10], ['2026.12.7', HOST_CLOSURE_DECEMBER_7], ['2026.12.6', HOST_CLOSURE_DECEMBER_6],
    ['2026.12.5', HOST_CLOSURE_DECEMBER_5], ['2026.12.4', HOST_CLOSURE_DECEMBER_4], ['2026.12.3', HOST_CLOSURE_DECEMBER_3], ['2026.11.11', HOST_CLOSURE_NOVEMBER_11]]) {
    assert.equal(PROFILES[rollback].closure, closure);
    assert.equal(DISPATCH_PROFILES[rollback].closure, closure);
    assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(rollback), rollback);
  }
  assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(version));
  for (const unaudited of ['2026.12.12', '2026.12.16', '2026.12.14-1', '2026.12.14-beta.1', '2026.12.15-beta.1']) {
    assert.equal(Object.hasOwn(PROFILES, unaudited) || Object.hasOwn(DISPATCH_PROFILES, unaudited), false, unaudited);
  }
  const paths = HOST_CLOSURE_DECEMBER_14.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  assert.equal(paths.length, 4338);
  assert.ok(paths.length <= HOST_CLOSURE_MAX_FILES);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const bound = Object.values(history.bindings).flatMap(value => (Array.isArray(value) ? [value] : Object.values(value))).map(([name]) => name);
  const checked = [...Object.values(HOST_CLOSURE_DECEMBER_14_ROOTS).flat(), ...HOST_CLOSURE_DECEMBER_14_DYNAMIC,
    ...HOST_CLOSURE_DECEMBER_14_TABLES, ...history.loads, ...bound, history.entrypoints[0], COMPOSED_OWNER, TALK_OWNER, CATALOG_OWNER, PREWARM_STUB, ...RESET_OWNERS];
  for (const name of checked) assert.ok(names.has(name), name);
  // The adapter binds the same export letters as on 12.13.
  assert.deepEqual(JSON.parse(JSON.stringify(history.bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')),
    JSON.parse(JSON.stringify(PROFILES['2026.12.13'].bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')));
  // Exactly stock until the publishers exist, then stock, core and core plus Talk on the same paths.
  assert.deepEqual(HOST_CLOSURE_DECEMBER_14.accepted, HOST_ACCEPTED.map(digest => ({ files: paths.length, digest })));
  assert.equal(HOST_ACCEPTED.length, PUBLISHED ? 3 : 1);
  assert.equal(new Set(HOST_ACCEPTED).size, HOST_ACCEPTED.length);
  for (const older of [HOST_CLOSURE_DECEMBER_13, HOST_CLOSURE_DECEMBER_11, HOST_CLOSURE_DECEMBER_10, HOST_CLOSURE_DECEMBER_7, HOST_CLOSURE_DECEMBER_6, HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4,
    HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    assert.equal(older.accepted.some(pin => HOST_ACCEPTED.includes(pin.digest)), false);
  }
});

test('12.14 Talk route profile accepts exactly the audited compositions, with the core route pinned once published', () => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  assert.equal(talk.coreRouteRequired, true);
  // The entry owners, each with its export and exact bytes, so a wrong hash fails without a package tree.
  assert.deepEqual(Object.values(talk.entries).map(entry => [...entry]), [
    ['session-utils-projection-3qcVCRvH.mjs', 'i', 'e7447be13f02a23638f02109894276c5c7ac3a6ce5103b0c1847c644beff26a6'],
    ['session-meta-readonly-DsqaJ_CP.mjs', 'r', '75bbc9cb2b0af4931a9998c11b20fcd79e05d7af0b4450e25e916c6d90a587b2'],
    ['plugin-sdk/model-session-runtime.js', 'resolveSessionModelRef', 'e24c23430b9bf6d19be9f596d373fe49fbca952e60cae5c631e62eafd08e3bd2'],
    ['session-utils-model-selection-Ce_d8F07.mjs', 'n', 'ca59f3a0f2bbcf67f65df954fbd4201a4666281f348ca414065e229d866f4298'],
  ]);
  if (PUBLISHED) {
    // The Talk publisher's owners, all six, and its consult owner among them, one exact hash each.
    assert.deepEqual({ ...TALK_CONSULT_CORE_ROUTE_PROFILES[version] }, PUBLISHED.coreRoute);
    for (const [name, hash] of Object.entries(TALK_OUTPUTS)) assert.equal(PUBLISHED.coreRoute[name], hash, name);
    assert.equal(Object.keys(PUBLISHED.coreRoute).length, 6);
    assert.ok(Object.hasOwn(PUBLISHED.coreRoute, TALK_OWNER));
  } else {
    // No composed core route recorded yet. Stock 12.14 is admitted on the stock session route instead.
    assert.equal(Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES, version), false);
  }
  const paths = talk.closure.paths;
  assert.equal(new Set(paths).size, 2027);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.deepEqual(talk.closure.accepted, TALK_ACCEPTED.map(digest => ({ files: 2027, digest })));
  for (const [name] of Object.values(talk.entries)) assert.ok(paths.includes(name), name);
  // The Talk publisher's consult owner and the core's admitted run context are inside, so core and core plus Talk need digests.
  for (const name of [TALK_OWNER, 'admitted-run-context-BkT2VdUK.mjs']) assert.ok(paths.includes(name), name);
  // The entries bind the same export letters as on 12.13.
  const shape = profile => Object.values(profile.entries).map(([name, letter]) => [name.replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs'), letter]);
  assert.deepEqual(shape(talk), shape(TALK_CONSULT_RUNTIME_PROFILES['2026.12.13']));
  for (const older of ['2026.12.13', '2026.12.11', '2026.12.10', '2026.12.7', '2026.12.6', '2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    assert.equal(TALK_CONSULT_RUNTIME_PROFILES[older].closure.accepted.some(pin => TALK_ACCEPTED.includes(pin.digest)), false, older);
  }
});

test('12.14 core route pins only the reviewed outputs, one hash each, and the 12.13 core route is unchanged', () => {
  // Without PUBLISHED there is no 12.14 core route, and Live Voice on stock 12.14 is the stock session route.
  const profile = TALK_CONSULT_CORE_ROUTE_PROFILES[version];
  if (PUBLISHED) {
    for (const [name, value] of Object.entries(profile)) {
      assert.equal(typeof value, 'string', name);
      assert.deepEqual(talkConsultCoreRouteHashes(value), [value], name);
    }
    for (const [name, hash] of Object.entries(TALK_OUTPUTS)) assert.equal(profile[name], hash, name);
    assert.deepEqual(Object.keys(profile).filter(name => !Object.hasOwn(TALK_OUTPUTS, name)), ['agent-command-lvLGo6WX.mjs']);
  } else {
    assert.equal(profile, undefined);
  }
  const earlier = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.13'];
  assert.equal(Object.keys(earlier).length, 6);
  assert.equal(earlier['handlers-DO5mAKKc.mjs'], '34dcef8daa5f5cda6e2d376c5d2e7c306a5316971dc428b014de1580ca1b1d88');
  assert.equal(earlier['agent-command-DFHEyEPh.mjs'], 'ff09f2abb8d400565e252b88cd1bf80b0a4a526c4968d833c4dfbc1ea2cde8c8');
  for (const name of Object.keys(TALK_OUTPUTS).filter(name => !name.startsWith('handlers-'))) assert.equal(earlier[name], TALK_OUTPUTS[name], name);
  assert.equal(earlier['extensions/openai/capability-catalog.js'], TALK_OUTPUTS['extensions/openai/capability-catalog.js']);
});

test('12.14 Talk route pins reproduce the parser audit of the supplied tree and a one-byte entry is refused', { skip: !root }, async t => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  const audit = path.join(import.meta.dirname, 'audit-talk-static-imports.mjs');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, path.join(root, 'dist'),
    ...Object.values(talk.entries).map(([name]) => name)], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  const receipt = JSON.parse(stdout);
  // The supplied tree may be stock, core or core plus Talk (the rehearsal supplies the composed package).
  assert.equal(receipt.files, 2027);
  assert.ok(TALK_ACCEPTED.includes(receipt.digest), receipt.digest);
  assert.deepEqual([...receipt.paths].sort(), talk.closure.paths);
  const stub = { requireFrom: () => new Proxy({}, { get: () => () => undefined }) };
  const loaded = await loadTalkConsultRuntime(root, stub);
  const coreTalk = Boolean(PUBLISHED) && receipt.digest === PUBLISHED.talkCoreTalk;
  assert.deepEqual([loaded.version, loaded.coreRouteRequired, loaded.coreSessionRoute], [version, true, coreTalk]);
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-talk-1214-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const name of talk.closure.paths) {
    await fs.mkdir(path.dirname(path.join(dir, 'dist', name)), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), path.join(dir, 'dist', name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  assert.equal((await loadTalkConsultRuntime(dir, stub)).coreRouteRequired, true);
  await fs.appendFile(path.join(dir, 'dist', talk.entries.projection[0]), '\n');
  await assert.rejects(loadTalkConsultRuntime(dir, stub), /integrity mismatch/u);
});

test('12.14 refuses an unknown package tree before importing any native module', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1214-unknown-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'dist'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  // A trap: importing any bound owner would throw a different error.
  await fs.writeFile(path.join(dir, 'dist', 'chat-history-pages-D4JdKBQh.mjs'), 'throw new Error("imported before verification");');
  await assert.rejects(loadSqliteHistoryRuntime(dir), /^Error: vimicate sqlite history: private native reader fingerprint mismatch: missing module: /u);
  await assert.rejects(loadDispatchDescribe(dir, version), /^Error: Active-run identity runtime integrity mismatch: missing module: /u);
});

test('12.14 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = path.join(root, 'dist');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.12.14', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, '12.14 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_DECEMBER_14.paths].sort());
  // The 12.13 to 11.11 boundaries must not admit a 12.14 tree.
  for (const older of [HOST_CLOSURE_DECEMBER_13, HOST_CLOSURE_DECEMBER_11, HOST_CLOSURE_DECEMBER_10, HOST_CLOSURE_DECEMBER_7, HOST_CLOSURE_DECEMBER_6, HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4,
    HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    await assert.rejects(verifyPinnedClosure(dist, older, 'refused'), /^Error: refused: (?:missing module: |closure integrity mismatch$)/u);
  }
});

test('12.14 refuses a one-byte variant of stock in history and run truth, including a core or reset owner', { skip: !root }, async t => {
  const dir = await copyClosure(t, root);
  const dist = path.join(dir, 'dist');
  const accepted = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused');
  // Stock, core or core plus Talk, as on 12.13 (the rehearsal supplies the composed package).
  assert.ok(HOST_ACCEPTED.includes(accepted.digest), accepted.digest);
  for (const name of [COMPOSED_OWNER, CATALOG_OWNER, TALK_OWNER, RESET_OWNERS[0], 'chat-history-pages-D4JdKBQh.mjs', 'sessions-read--yCXA7Wc.mjs']) {
    const file = path.join(dist, name), bytes = await fs.readFile(file);
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
    await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused'), /^Error: refused: closure integrity mismatch$/u, name);
    await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: closure integrity mismatch/u, name);
    await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: closure integrity mismatch/u, name);
    await fs.writeFile(file, bytes);
  }
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused'), accepted);
  // The prewarm's projection re-export alone missing refuses history and run truth before any import.
  const stub = path.join(dist, PREWARM_STUB);
  await fs.rename(stub, `${stub}.aside`);
  await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused'), new RegExp(`^Error: refused: missing module: ${PREWARM_STUB}`, 'u'));
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: missing module: session-row-projection-Dn1m0sQY/u);
  await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: missing module: session-row-projection-Dn1m0sQY/u);
  await fs.rename(`${stub}.aside`, stub);
  // Only core plus Talk has the core route. Stock and core alone never do.
  assert.equal(await detectTalkConsultCoreRoute(path.join(root, 'dist'), version), Boolean(PUBLISHED) && CORE_TALK_DIGESTS.includes(accepted.digest));
});

test('12.14 refuses every composed tree until the publishers\' digests are accepted', { skip: !composedRoot || Boolean(PUBLISHED) }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const stock = await verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_14, 'refused').catch(() => undefined);
  if (stock?.digest === STOCK) return t.skip('supply a composed 12.14 tree');
  await assert.rejects(verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_14, 'refused'), /closure integrity mismatch|missing module/u);
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch/u);
});

test('12.14 accepts a published composition, admits the core route only on core plus Talk and refuses a partly composed tree', { skip: !composedRoot || !PUBLISHED }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const dist = path.join(dir, 'dist');
  const { digest } = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused');
  if (digest === STOCK) return t.skip('supply a composed 12.14 tree');
  assert.ok(HOST_ACCEPTED.slice(1).includes(digest), digest);
  const withTalk = CORE_TALK_DIGESTS.includes(digest);
  assert.equal(await detectTalkConsultCoreRoute(path.join(composedRoot, 'dist'), version), withTalk);
  const stub = { requireFrom: () => new Proxy({}, { get: () => () => undefined }) };
  const talk = await loadTalkConsultRuntime(composedRoot, stub);
  assert.deepEqual([talk.coreRouteRequired, talk.coreSessionRoute], [true, withTalk]);
  if (withTalk && root) {
    // The Talk consult owner is the only Talk owner in this boundary, so core plus Talk without it is the core
    // composition here, and the six-owner check below is what refuses the mix.
    const owner = path.join(dist, TALK_OWNER), bytes = await fs.readFile(owner);
    await fs.copyFile(path.join(root, 'dist', TALK_OWNER), owner);
    assert.equal((await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_14, 'refused')).digest, coreOf(digest));
    await fs.writeFile(owner, bytes);
  }
  // One owner of the six reverted breaks the core route.
  if (withTalk) {
    const [name] = Object.keys(PUBLISHED.coreRoute).filter(owner => owner !== TALK_OWNER);
    const copy = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-route-1214-')));
    t.after(() => fs.rm(copy, { recursive: true, force: true }));
    for (const owner of Object.keys(PUBLISHED.coreRoute)) {
      await fs.mkdir(path.dirname(path.join(copy, owner)), { recursive: true });
      await fs.copyFile(path.join(composedRoot, 'dist', owner), path.join(copy, owner));
    }
    assert.equal(await detectTalkConsultCoreRoute(copy, version), true);
    await fs.appendFile(path.join(copy, name), '\n');
    assert.equal(await detectTalkConsultCoreRoute(copy, version), false);
    // Each Talk owner is its reviewed output. Any other byte sequence refuses the core route.
    await fs.copyFile(path.join(composedRoot, 'dist', name), path.join(copy, name));
    for (const owner of Object.keys(TALK_OUTPUTS)) {
      const hash = crypto.createHash('sha256').update(await fs.readFile(path.join(copy, owner))).digest('hex');
      assert.equal(hash, TALK_OUTPUTS[owner], owner);
      const bytes = await fs.readFile(path.join(copy, owner));
      await fs.appendFile(path.join(copy, owner), '\n');
      assert.equal(await detectTalkConsultCoreRoute(copy, version), false, owner);
      await fs.writeFile(path.join(copy, owner), bytes);
    }
    assert.equal(await detectTalkConsultCoreRoute(copy, version), true);
  }
});

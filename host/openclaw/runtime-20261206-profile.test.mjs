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
import { HOST_CLOSURE_DECEMBER_6, HOST_CLOSURE_DECEMBER_6_ROOTS, HOST_CLOSURE_DECEMBER_6_DYNAMIC,
  HOST_CLOSURE_DECEMBER_6_TABLES } from './runtime-closure-december6.mjs';
import { loadSqliteHistoryRuntime, SQLITE_HISTORY_SUPPORTED_RUNTIMES } from './sqlite-history-runtime.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultCoreRoute, loadTalkConsultRuntime } from './talk-consult-runtime.mjs';

const version = '2026.12.6';
const STOCK = 'f48cd40efeb7a8e57ed93a7636a54c9e4e1b98303dc0bb5d6c68ee012020543d';
// The core, Talk-publisher and catalog owners inside this boundary that the 12.6 publishers are expected to change,
// and the Claude CLI session history index 12.6 rewrote. Their 12.6 core and core plus Talk digests are in PUBLISHED.
const CATALOG_OWNER = 'prepared-model-catalog-worker-C1tV7Y-j.mjs';
const TALK_OWNER = 'agent-consult-tool-CCU5qa7O.mjs';
const COMPOSED_OWNER = 'infra/shared-worker-host-cli-session-history-Br6b4jF-.mjs';
const TALK_STOCK = '3903bb485be2122cba82d9a39244aacfdd6a172e90ffe75280480eeb6e62331e';
const PREWARM_STUB = 'session-row-projection-BBw_dNuw.mjs';
// The 12.6 core composition and core plus Talk: host and Talk digests and the Talk publisher's owner hashes.
// `audit-composed-release.mjs --apply` writes it once the agent repo's 12.6 publishers exist. Undefined is stock only.
// Written by audit-composed-release.mjs --apply.
const PUBLISHED = Object.freeze({
  'core': '3e8bc7b43f03fc209f7b0c6b1ba5cd4faf7921c2dca52b7afdf2b9a59c34357a',
  'coreTalk': '1245c051aca1e52a18e572c6e94c6207a9e13dd203e7ac3a9e72a13d5a1f6004',
  'talkCore': 'd63735cd3cb6c5bd03136187ad84cb838daec9fc006c7bc2f2344dd0fdaa7213',
  'talkCoreTalk': '271e84ba18ea0502ae1bc754dbb88cda814f29f1015c68f8d2f43d184d48bb86',
  'coreRoute': {
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': 'ecf0b87bd35c7ecf344a5ae8938fc393358ea1a4a3ef62eea69e30d7b02e1b8c',
    'handlers-D1LH5QH5.mjs': 'a274d41e73b64a2d75032d3504521aba458f779b32537f8b859dc9c17e527eb9',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-Be8sJLFn.mjs': '904a8c1277475564f8d94e16ee1355a9a6776c981888a849e45fed027f0e3d5a',
    'agent-command-CECqu_GB.mjs': '43d628755e0ae079687f11aa464af33da56dc728cb0827ca68647c8c835489d4'
  }
});
const HOST_ACCEPTED = [STOCK, ...(PUBLISHED ? [PUBLISHED.core, PUBLISHED.coreTalk] : [])];
// A core that changes nothing in the Talk closure keeps the stock Talk digest, so that one is listed once.
const TALK_ACCEPTED = [...new Set([TALK_STOCK, ...(PUBLISHED ? [PUBLISHED.talkCore, PUBLISHED.talkCoreTalk] : [])])];
const RESET_OWNERS = ['session-reset.kernel-BeaoOncn.mjs', 'session-reset.worker-CXgIRA_D.mjs', 'session-accessor.sqlite-entry-store-dmh_dEHQ.mjs'];
async function suppliedRoot(variable) {
  const supplied = process.env[variable];
  if (!supplied) return undefined;
  return JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? fs.realpath(supplied) : undefined;
}
const root = await suppliedRoot('OPENCLAW_PROFILE_BYTES');
const composedRoot = await suppliedRoot('OPENCLAW_PROFILE_COMPOSED_BYTES');

/** A dist holding only copied closure files, so a variant never touches the supplied package. */
async function copyClosure(t, from) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1206-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, 'dist');
  for (const name of HOST_CLOSURE_DECEMBER_6.paths) {
    await fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true });
    await fs.copyFile(path.join(from, 'dist', name), path.join(dist, name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return dir;
}

test('12.6 binds native history and authorized dispatch to the same complete pin set and keeps 12.5 to 11.11', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_DECEMBER_6);
  assert.equal(dispatch.closure, HOST_CLOSURE_DECEMBER_6);
  assert.deepEqual(history.pins, {});
  assert.deepEqual(dispatch.pins, {});
  for (const [rollback, closure] of [['2026.12.5', HOST_CLOSURE_DECEMBER_5], ['2026.12.4', HOST_CLOSURE_DECEMBER_4],
    ['2026.12.3', HOST_CLOSURE_DECEMBER_3], ['2026.11.11', HOST_CLOSURE_NOVEMBER_11]]) {
    assert.equal(PROFILES[rollback].closure, closure);
    assert.equal(DISPATCH_PROFILES[rollback].closure, closure);
    assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(rollback), rollback);
  }
  assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(version));
  for (const unaudited of ['2026.12.8', '2026.12.6-1', '2026.12.6-beta.1']) {
    assert.equal(Object.hasOwn(PROFILES, unaudited) || Object.hasOwn(DISPATCH_PROFILES, unaudited), false, unaudited);
  }
  const paths = HOST_CLOSURE_DECEMBER_6.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  assert.equal(paths.length, 4254);
  assert.ok(paths.length <= HOST_CLOSURE_MAX_FILES);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const bound = Object.values(history.bindings).flatMap(value => (Array.isArray(value) ? [value] : Object.values(value))).map(([name]) => name);
  const checked = [...Object.values(HOST_CLOSURE_DECEMBER_6_ROOTS).flat(), ...HOST_CLOSURE_DECEMBER_6_DYNAMIC,
    ...HOST_CLOSURE_DECEMBER_6_TABLES, ...history.loads, ...bound, history.entrypoints[0], COMPOSED_OWNER, TALK_OWNER, CATALOG_OWNER, ...RESET_OWNERS];
  for (const name of checked) assert.ok(names.has(name), name);
  // The adapter binds the same export letters as on 12.5.
  assert.deepEqual(JSON.parse(JSON.stringify(history.bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')),
    JSON.parse(JSON.stringify(PROFILES['2026.12.5'].bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')));
  // Exactly stock, then also the core composition and core plus Talk once published, on the same paths.
  assert.deepEqual(HOST_CLOSURE_DECEMBER_6.accepted, HOST_ACCEPTED.map(digest => ({ files: paths.length, digest })));
  assert.equal(new Set(HOST_ACCEPTED).size, HOST_ACCEPTED.length);
  for (const older of [HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4, HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    assert.equal(older.accepted.some(pin => HOST_ACCEPTED.includes(pin.digest)), false);
  }
});

test('12.6 Talk route profile accepts exactly the audited compositions and Live Voice needs the published core route', () => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  assert.equal(talk.coreRouteRequired, true);
  if (PUBLISHED) {
    // The Talk publisher's owners, all six, and its consult owner among them.
    assert.deepEqual({ ...TALK_CONSULT_CORE_ROUTE_PROFILES[version] }, PUBLISHED.coreRoute);
    assert.equal(Object.keys(PUBLISHED.coreRoute).length, 6);
    assert.ok(Object.hasOwn(PUBLISHED.coreRoute, TALK_OWNER));
  } else {
    // Stock only, so Live Voice stays refused.
    assert.equal(Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES, version), false);
  }
  const paths = talk.closure.paths;
  assert.equal(new Set(paths).size, 1979);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.deepEqual(talk.closure.accepted, TALK_ACCEPTED.map(digest => ({ files: 1979, digest })));
  for (const [name] of Object.values(talk.entries)) assert.ok(paths.includes(name), name);
  // The Talk publisher's consult owner and the core's admitted run context are inside, so core and core plus Talk need digests.
  for (const name of [TALK_OWNER, 'admitted-run-context-CE2j0Xzi.mjs']) assert.ok(paths.includes(name), name);
  // The entries bind the same export letters as on 12.5.
  const shape = profile => Object.values(profile.entries).map(([name, letter]) => [name.replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs'), letter]);
  assert.deepEqual(shape(talk), shape(TALK_CONSULT_RUNTIME_PROFILES['2026.12.5']));
  for (const older of ['2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    assert.equal(TALK_CONSULT_RUNTIME_PROFILES[older].closure.accepted.some(pin => TALK_ACCEPTED.includes(pin.digest)), false, older);
  }
});

test('12.6 Talk route pins reproduce the parser audit of the supplied tree and a one-byte entry is refused', { skip: !root }, async t => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  const audit = path.join(import.meta.dirname, 'audit-talk-static-imports.mjs');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, path.join(root, 'dist'),
    ...Object.values(talk.entries).map(([name]) => name)], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  const receipt = JSON.parse(stdout);
  // The supplied tree may be stock, core or core plus Talk (the rehearsal supplies the composed package).
  assert.equal(receipt.files, 1979);
  assert.ok(TALK_ACCEPTED.includes(receipt.digest), receipt.digest);
  assert.deepEqual([...receipt.paths].sort(), talk.closure.paths);
  const stub = { requireFrom: () => new Proxy({}, { get: () => () => undefined }) };
  const loaded = await loadTalkConsultRuntime(root, stub);
  const coreTalk = Boolean(PUBLISHED) && receipt.digest === PUBLISHED.talkCoreTalk;
  assert.deepEqual([loaded.version, loaded.coreRouteRequired, loaded.coreSessionRoute], [version, true, coreTalk]);
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-talk-1206-')));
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

test('12.6 refuses an unknown package tree before importing any native module', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1206-unknown-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'dist'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  // A trap: importing any bound owner would throw a different error.
  await fs.writeFile(path.join(dir, 'dist', 'chat-history-pages-BVa2LFk_.mjs'), 'throw new Error("imported before verification");');
  await assert.rejects(loadSqliteHistoryRuntime(dir), /^Error: vimicate sqlite history: private native reader fingerprint mismatch: missing module: /u);
  await assert.rejects(loadDispatchDescribe(dir, version), /^Error: Active-run identity runtime integrity mismatch: missing module: /u);
});

test('12.6 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = path.join(root, 'dist');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.12.6', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, '12.6 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_DECEMBER_6.paths].sort());
  // The 12.5, 12.4, 12.3 and 11.11 boundaries must not admit a 12.6 tree.
  for (const older of [HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4, HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    await assert.rejects(verifyPinnedClosure(dist, older, 'refused'), /^Error: refused: (?:missing module: |closure integrity mismatch$)/u);
  }
});

test('12.6 refuses a one-byte variant of stock in history and run truth, including a core or reset owner', { skip: !root }, async t => {
  const dir = await copyClosure(t, root);
  const dist = path.join(dir, 'dist');
  const accepted = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused');
  // Stock, core or core plus Talk, as on 12.5 (the rehearsal supplies the composed package).
  assert.ok(HOST_ACCEPTED.includes(accepted.digest), accepted.digest);
  for (const name of [COMPOSED_OWNER, CATALOG_OWNER, TALK_OWNER, RESET_OWNERS[0], 'chat-history-pages-BVa2LFk_.mjs', 'sessions-read-Cfa70IX6.mjs']) {
    const file = path.join(dist, name), bytes = await fs.readFile(file);
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
    await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused'), /^Error: refused: closure integrity mismatch$/u, name);
    await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: closure integrity mismatch/u, name);
    await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: closure integrity mismatch/u, name);
    await fs.writeFile(file, bytes);
  }
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused'), accepted);
  // The prewarm's projection re-export alone missing refuses history and run truth before any import.
  const stub = path.join(dist, PREWARM_STUB);
  await fs.rename(stub, `${stub}.aside`);
  await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused'), new RegExp(`^Error: refused: missing module: ${PREWARM_STUB}`, 'u'));
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: missing module: session-row-projection-BBw_dNuw/u);
  await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: missing module: session-row-projection-BBw_dNuw/u);
  await fs.rename(`${stub}.aside`, stub);
  // Only core plus Talk has the core route. Stock and core alone never do.
  assert.equal(await detectTalkConsultCoreRoute(path.join(root, 'dist'), version), Boolean(PUBLISHED) && accepted.digest === PUBLISHED.coreTalk);
});

test('12.6 refuses every composed tree until the publishers\' digests are accepted', { skip: !composedRoot || Boolean(PUBLISHED) }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const stock = await verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_6, 'refused').catch(() => undefined);
  if (stock?.digest === STOCK) return t.skip('supply a composed 12.6 tree');
  await assert.rejects(verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_6, 'refused'), /closure integrity mismatch|missing module/u);
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch/u);
});

test('12.6 accepts a published composition, admits the core route only on core plus Talk and refuses a partly composed tree', { skip: !composedRoot || !PUBLISHED }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const dist = path.join(dir, 'dist');
  const { digest } = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused');
  if (digest === STOCK) return t.skip('supply a composed 12.6 tree');
  assert.ok([PUBLISHED.core, PUBLISHED.coreTalk].includes(digest));
  const withTalk = digest === PUBLISHED.coreTalk;
  assert.equal(await detectTalkConsultCoreRoute(path.join(composedRoot, 'dist'), version), withTalk);
  const stub = { requireFrom: () => new Proxy({}, { get: () => () => undefined }) };
  const talk = await loadTalkConsultRuntime(composedRoot, stub);
  assert.deepEqual([talk.coreRouteRequired, talk.coreSessionRoute], [true, withTalk]);
  if (withTalk && root) {
    // The Talk consult owner is the only Talk owner in this boundary, so core plus Talk without it is the core
    // composition here, and the six-owner check below is what refuses the mix.
    const owner = path.join(dist, TALK_OWNER), bytes = await fs.readFile(owner);
    await fs.copyFile(path.join(root, 'dist', TALK_OWNER), owner);
    assert.equal((await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_6, 'refused')).digest, PUBLISHED.core);
    await fs.writeFile(owner, bytes);
  }
  // One owner of the six reverted breaks the core route.
  if (withTalk) {
    const [name] = Object.keys(PUBLISHED.coreRoute).filter(owner => owner !== TALK_OWNER);
    const copy = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-route-1206-')));
    t.after(() => fs.rm(copy, { recursive: true, force: true }));
    for (const owner of Object.keys(PUBLISHED.coreRoute)) {
      await fs.mkdir(path.dirname(path.join(copy, owner)), { recursive: true });
      await fs.copyFile(path.join(composedRoot, 'dist', owner), path.join(copy, owner));
    }
    assert.equal(await detectTalkConsultCoreRoute(copy, version), true);
    await fs.appendFile(path.join(copy, name), '\n');
    assert.equal(await detectTalkConsultCoreRoute(copy, version), false);
  }
});

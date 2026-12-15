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
import { HOST_CLOSURE_DECEMBER_11, HOST_CLOSURE_DECEMBER_11_ROOTS, HOST_CLOSURE_DECEMBER_11_DYNAMIC,
  HOST_CLOSURE_DECEMBER_11_TABLES } from './runtime-closure-december11.mjs';
import { loadSqliteHistoryRuntime, SQLITE_HISTORY_SUPPORTED_RUNTIMES } from './sqlite-history-runtime.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultCoreRoute, loadTalkConsultRuntime,
  talkConsultCoreRouteHashes } from './talk-consult-runtime.mjs';
import crypto from 'node:crypto';

const version = '2026.12.11';
const STOCK = '48c26828e1e6f0c7b842bc130b91174d70be5c9db97351c8a5cd109dc65214f2';
// The core, Talk-publisher and catalog owners inside this boundary that the 12.11 publishers are expected to
// change, and the Claude CLI session history index. Their 12.11 core and core plus Talk digests go in PUBLISHED.
const CATALOG_OWNER = 'prepared-model-catalog-worker-B3EAWNjU.mjs';
const TALK_OWNER = 'agent-consult-tool-CCU5qa7O.mjs';
const COMPOSED_OWNER = 'infra/shared-worker-host-cli-session-history-DgbaKx8d.mjs';
const TALK_STOCK = 'd6fa7bfbe63d58d6d80b30f4a6ef20dfc6a75a214316c4ba12ad71bf3bf11dfb';
const PREWARM_STUB = 'session-row-projection-Dv3FCXct.mjs';
// The 12.11 core composition and core plus Talk: host and Talk digests and the Talk publisher's owner hashes.
// Written by audit-composed-release.mjs --apply from the agent repo's 12.11 publishers. Undefined would mean stock only.
const PUBLISHED = Object.freeze({
  'core': '914b165062834031f5ec54f28b510927b0a037b2936c35fdb6317cda9bed5aac',
  'coreTalk': '44c194b6499a93e1c2568af43368fe089dfcd1f6e6bef984e4803b41270dc3a9',
  'talkCore': 'ae87ea92c26b3e4801b09d56c93a02e17addde1229b9927911ced8428ac307e6',
  'talkCoreTalk': 'b2458635e8e83792d06984802a48e344bb1bcf2fbc34777b89bc9cb506c31356',
  'coreRoute': {
    'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
    'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
    'handlers-DztDytir.mjs': 'cdc974eb34d4ede97b0b5cdf5bc5f7822a46a42fe5e1b6a18c7b18a02cd60763',
    'plugin-sdk/realtime-voice-provider.js': 'f7cabb4fd4e0e9b7c4af2c47d524524bed87c03563512403840a0b09e79688eb',
    'realtime-quicksilver-delegation-controller-CsG1umTh.mjs': '3303bcbfce72e15dafff612f1486f7b32b733559d7cf97273d9354408f057234',
    'agent-command-pBLkHEgY.mjs': 'b9a61cea2a20e52cfe5c5277edb90d63640ffb9d261edfb2a149ba3e0494b2d3'
  }
});
// Stock 12.11 keeps the 12.10 GPT-Live delegation controller and capability catalog byte for byte, so the 12.11
// Talk publisher carries the launch acknowledgment layer and produces only the later audited outputs, the ones
// without the spoken launch note. The 12.11 core route pins exactly these, one hash each.
const LAUNCH_ACK_OUTPUTS = Object.freeze({
  'extensions/openai/capability-catalog.js': 'c2a25121c021a0344fdb7f463a7a8f48f9fa467e00bd1c1e0aa224e52002ce13',
  'realtime-quicksilver-delegation-controller-CsG1umTh.mjs': '3303bcbfce72e15dafff612f1486f7b32b733559d7cf97273d9354408f057234',
});
const GENERATIONS = PUBLISHED ? [PUBLISHED] : [];
const HOST_ACCEPTED = [STOCK, ...GENERATIONS.flatMap(generation => [generation.core, generation.coreTalk])];
const CORE_TALK_DIGESTS = GENERATIONS.map(generation => generation.coreTalk);
/** The core digest of the same generation as a core plus Talk digest. */
const coreOf = coreTalk => GENERATIONS.find(generation => generation.coreTalk === coreTalk)?.core;
// A core that changes nothing in the Talk closure keeps the stock Talk digest, so that one is listed once.
const TALK_ACCEPTED = [...new Set([TALK_STOCK, ...(PUBLISHED ? [PUBLISHED.talkCore, PUBLISHED.talkCoreTalk] : [])])];
const RESET_OWNERS = ['session-reset.kernel-z1rXeinB.mjs', 'session-reset.worker-B8f3AIqZ.mjs', 'session-accessor.sqlite-entry-store-DEtRVF7l.mjs'];
async function suppliedRoot(variable) {
  const supplied = process.env[variable];
  if (!supplied) return undefined;
  return JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? fs.realpath(supplied) : undefined;
}
const root = await suppliedRoot('OPENCLAW_PROFILE_BYTES');
const composedRoot = await suppliedRoot('OPENCLAW_PROFILE_COMPOSED_BYTES');

/** A dist holding only copied closure files, so a variant never touches the supplied package. */
async function copyClosure(t, from) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1211-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, 'dist');
  for (const name of HOST_CLOSURE_DECEMBER_11.paths) {
    await fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true });
    await fs.copyFile(path.join(from, 'dist', name), path.join(dist, name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return dir;
}

test('12.11 binds native history and authorized dispatch to the same complete pin set and keeps 12.10 to 11.11', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_DECEMBER_11);
  assert.equal(dispatch.closure, HOST_CLOSURE_DECEMBER_11);
  assert.deepEqual(history.pins, {});
  assert.deepEqual(dispatch.pins, {});
  for (const [rollback, closure] of [['2026.12.10', HOST_CLOSURE_DECEMBER_10], ['2026.12.7', HOST_CLOSURE_DECEMBER_7], ['2026.12.6', HOST_CLOSURE_DECEMBER_6],
    ['2026.12.5', HOST_CLOSURE_DECEMBER_5], ['2026.12.4', HOST_CLOSURE_DECEMBER_4], ['2026.12.3', HOST_CLOSURE_DECEMBER_3], ['2026.11.11', HOST_CLOSURE_NOVEMBER_11]]) {
    assert.equal(PROFILES[rollback].closure, closure);
    assert.equal(DISPATCH_PROFILES[rollback].closure, closure);
    assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(rollback), rollback);
  }
  assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(version));
  for (const unaudited of ['2026.12.12', '2026.12.11-1', '2026.12.11-beta.1', '2026.12.12-beta.1', '2026.12.13-beta.1']) {
    assert.equal(Object.hasOwn(PROFILES, unaudited) || Object.hasOwn(DISPATCH_PROFILES, unaudited), false, unaudited);
  }
  const paths = HOST_CLOSURE_DECEMBER_11.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  assert.equal(paths.length, 4282);
  assert.ok(paths.length <= HOST_CLOSURE_MAX_FILES);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const bound = Object.values(history.bindings).flatMap(value => (Array.isArray(value) ? [value] : Object.values(value))).map(([name]) => name);
  const checked = [...Object.values(HOST_CLOSURE_DECEMBER_11_ROOTS).flat(), ...HOST_CLOSURE_DECEMBER_11_DYNAMIC,
    ...HOST_CLOSURE_DECEMBER_11_TABLES, ...history.loads, ...bound, history.entrypoints[0], COMPOSED_OWNER, TALK_OWNER, CATALOG_OWNER, PREWARM_STUB, ...RESET_OWNERS];
  for (const name of checked) assert.ok(names.has(name), name);
  // The adapter binds the same export letters as on 12.10.
  assert.deepEqual(JSON.parse(JSON.stringify(history.bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')),
    JSON.parse(JSON.stringify(PROFILES['2026.12.10'].bindings).replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs')));
  // Exactly stock until the publishers exist, then stock, core and core plus Talk on the same paths.
  assert.deepEqual(HOST_CLOSURE_DECEMBER_11.accepted, HOST_ACCEPTED.map(digest => ({ files: paths.length, digest })));
  assert.equal(HOST_ACCEPTED.length, PUBLISHED ? 3 : 1);
  assert.equal(new Set(HOST_ACCEPTED).size, HOST_ACCEPTED.length);
  for (const older of [HOST_CLOSURE_DECEMBER_10, HOST_CLOSURE_DECEMBER_7, HOST_CLOSURE_DECEMBER_6, HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4,
    HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    assert.equal(older.accepted.some(pin => HOST_ACCEPTED.includes(pin.digest)), false);
  }
});

test('12.11 Talk route profile accepts exactly the audited compositions, with the core route pinned once published', () => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  assert.equal(talk.coreRouteRequired, true);
  if (PUBLISHED) {
    // The Talk publisher's owners, all six, and its consult owner among them, one exact hash each.
    assert.deepEqual({ ...TALK_CONSULT_CORE_ROUTE_PROFILES[version] }, PUBLISHED.coreRoute);
    for (const [name, hash] of Object.entries(LAUNCH_ACK_OUTPUTS)) assert.equal(PUBLISHED.coreRoute[name], hash, name);
    assert.equal(Object.keys(PUBLISHED.coreRoute).length, 6);
    assert.ok(Object.hasOwn(PUBLISHED.coreRoute, TALK_OWNER));
  } else {
    // No composed core route recorded yet. Stock 12.11 is admitted on the stock session route instead.
    assert.equal(Object.hasOwn(TALK_CONSULT_CORE_ROUTE_PROFILES, version), false);
  }
  const paths = talk.closure.paths;
  assert.equal(new Set(paths).size, 2012);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.deepEqual(talk.closure.accepted, TALK_ACCEPTED.map(digest => ({ files: 2012, digest })));
  for (const [name] of Object.values(talk.entries)) assert.ok(paths.includes(name), name);
  // The Talk publisher's consult owner and the core's admitted run context are inside, so core and core plus Talk need digests.
  for (const name of [TALK_OWNER, 'admitted-run-context-DQJ5fUsS.mjs']) assert.ok(paths.includes(name), name);
  // The entries bind the same export letters as on 12.10.
  const shape = profile => Object.values(profile.entries).map(([name, letter]) => [name.replace(/-[A-Za-z0-9_-]{8}\.mjs/gu, '.mjs'), letter]);
  assert.deepEqual(shape(talk), shape(TALK_CONSULT_RUNTIME_PROFILES['2026.12.10']));
  for (const older of ['2026.12.10', '2026.12.7', '2026.12.6', '2026.12.5', '2026.12.4', '2026.12.3', '2026.11.11']) {
    assert.equal(TALK_CONSULT_RUNTIME_PROFILES[older].closure.accepted.some(pin => TALK_ACCEPTED.includes(pin.digest)), false, older);
  }
});

test('12.11 core route pins only the launch acknowledgment outputs and 12.10 keeps both controller outputs', () => {
  // With PUBLISHED written the 12.11 core route pins exactly the launch acknowledgment outputs. Without it there is no
  // 12.11 core route, and Live Voice on stock 12.11 is the stock session route.
  const profile = TALK_CONSULT_CORE_ROUTE_PROFILES[version];
  if (PUBLISHED) {
    for (const [name, value] of Object.entries(profile)) {
      assert.equal(typeof value, 'string', name);
      assert.deepEqual(talkConsultCoreRouteHashes(value), [value], name);
    }
    for (const [name, hash] of Object.entries(LAUNCH_ACK_OUTPUTS)) assert.equal(profile[name], hash, name);
  } else {
    assert.equal(profile, undefined);
  }
  // The 12.10 copies still accept both of their audited outputs, the later one being exactly what 12.11 ships.
  for (const [name, hash] of Object.entries(LAUNCH_ACK_OUTPUTS)) {
    const hashes = talkConsultCoreRouteHashes(TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.10'][name]);
    assert.equal(hashes.length, 2, name);
    assert.equal(hashes[1], hash, name);
  }
});

test('12.11 Talk route pins reproduce the parser audit of the supplied tree and a one-byte entry is refused', { skip: !root }, async t => {
  const talk = TALK_CONSULT_RUNTIME_PROFILES[version];
  const audit = path.join(import.meta.dirname, 'audit-talk-static-imports.mjs');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, path.join(root, 'dist'),
    ...Object.values(talk.entries).map(([name]) => name)], { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  const receipt = JSON.parse(stdout);
  // The supplied tree may be stock, core or core plus Talk (the rehearsal supplies the composed package).
  assert.equal(receipt.files, 2012);
  assert.ok(TALK_ACCEPTED.includes(receipt.digest), receipt.digest);
  assert.deepEqual([...receipt.paths].sort(), talk.closure.paths);
  const stub = { requireFrom: () => new Proxy({}, { get: () => () => undefined }) };
  const loaded = await loadTalkConsultRuntime(root, stub);
  const coreTalk = Boolean(PUBLISHED) && receipt.digest === PUBLISHED.talkCoreTalk;
  assert.deepEqual([loaded.version, loaded.coreRouteRequired, loaded.coreSessionRoute], [version, true, coreTalk]);
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-talk-1211-')));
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

test('12.11 refuses an unknown package tree before importing any native module', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1211-unknown-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'dist'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  // A trap: importing any bound owner would throw a different error.
  await fs.writeFile(path.join(dir, 'dist', 'chat-history-pages-BqEr_k2i.mjs'), 'throw new Error("imported before verification");');
  await assert.rejects(loadSqliteHistoryRuntime(dir), /^Error: vimicate sqlite history: private native reader fingerprint mismatch: missing module: /u);
  await assert.rejects(loadDispatchDescribe(dir, version), /^Error: Active-run identity runtime integrity mismatch: missing module: /u);
});

test('12.11 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = path.join(root, 'dist');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.12.11', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, '12.11 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_DECEMBER_11.paths].sort());
  // The 12.10 to 11.11 boundaries must not admit a 12.11 tree.
  for (const older of [HOST_CLOSURE_DECEMBER_10, HOST_CLOSURE_DECEMBER_7, HOST_CLOSURE_DECEMBER_6, HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_4,
    HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    await assert.rejects(verifyPinnedClosure(dist, older, 'refused'), /^Error: refused: (?:missing module: |closure integrity mismatch$)/u);
  }
});

test('12.11 refuses a one-byte variant of stock in history and run truth, including a core or reset owner', { skip: !root }, async t => {
  const dir = await copyClosure(t, root);
  const dist = path.join(dir, 'dist');
  const accepted = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused');
  // Stock, core or core plus Talk, as on 12.10 (the rehearsal supplies the composed package).
  assert.ok(HOST_ACCEPTED.includes(accepted.digest), accepted.digest);
  for (const name of [COMPOSED_OWNER, CATALOG_OWNER, TALK_OWNER, RESET_OWNERS[0], 'chat-history-pages-BqEr_k2i.mjs', 'sessions-read-KooK30m4.mjs']) {
    const file = path.join(dist, name), bytes = await fs.readFile(file);
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
    await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused'), /^Error: refused: closure integrity mismatch$/u, name);
    await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: closure integrity mismatch/u, name);
    await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: closure integrity mismatch/u, name);
    await fs.writeFile(file, bytes);
  }
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused'), accepted);
  // The prewarm's projection re-export alone missing refuses history and run truth before any import.
  const stub = path.join(dist, PREWARM_STUB);
  await fs.rename(stub, `${stub}.aside`);
  await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused'), new RegExp(`^Error: refused: missing module: ${PREWARM_STUB}`, 'u'));
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: missing module: session-row-projection-Dv3FCXct/u);
  await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: missing module: session-row-projection-Dv3FCXct/u);
  await fs.rename(`${stub}.aside`, stub);
  // Only core plus Talk has the core route. Stock and core alone never do.
  assert.equal(await detectTalkConsultCoreRoute(path.join(root, 'dist'), version), Boolean(PUBLISHED) && CORE_TALK_DIGESTS.includes(accepted.digest));
});

test('12.11 refuses every composed tree until the publishers\' digests are accepted', { skip: !composedRoot || Boolean(PUBLISHED) }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const stock = await verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_11, 'refused').catch(() => undefined);
  if (stock?.digest === STOCK) return t.skip('supply a composed 12.11 tree');
  await assert.rejects(verifyPinnedClosure(path.join(dir, 'dist'), HOST_CLOSURE_DECEMBER_11, 'refused'), /closure integrity mismatch|missing module/u);
  await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch/u);
});

test('12.11 accepts a published composition, admits the core route only on core plus Talk and refuses a partly composed tree', { skip: !composedRoot || !PUBLISHED }, async t => {
  const dir = await copyClosure(t, composedRoot);
  const dist = path.join(dir, 'dist');
  const { digest } = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused');
  if (digest === STOCK) return t.skip('supply a composed 12.11 tree');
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
    assert.equal((await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_11, 'refused')).digest, coreOf(digest));
    await fs.writeFile(owner, bytes);
  }
  // One owner of the six reverted breaks the core route.
  if (withTalk) {
    const [name] = Object.keys(PUBLISHED.coreRoute).filter(owner => owner !== TALK_OWNER);
    const copy = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-route-1211-')));
    t.after(() => fs.rm(copy, { recursive: true, force: true }));
    for (const owner of Object.keys(PUBLISHED.coreRoute)) {
      await fs.mkdir(path.dirname(path.join(copy, owner)), { recursive: true });
      await fs.copyFile(path.join(composedRoot, 'dist', owner), path.join(copy, owner));
    }
    assert.equal(await detectTalkConsultCoreRoute(copy, version), true);
    await fs.appendFile(path.join(copy, name), '\n');
    assert.equal(await detectTalkConsultCoreRoute(copy, version), false);
    // Each controller copy is its launch acknowledgment output. Any other byte sequence refuses the core route.
    await fs.copyFile(path.join(composedRoot, 'dist', name), path.join(copy, name));
    for (const owner of Object.keys(LAUNCH_ACK_OUTPUTS)) {
      const hash = crypto.createHash('sha256').update(await fs.readFile(path.join(copy, owner))).digest('hex');
      assert.equal(hash, LAUNCH_ACK_OUTPUTS[owner], owner);
      const bytes = await fs.readFile(path.join(copy, owner));
      await fs.appendFile(path.join(copy, owner), '\n');
      assert.equal(await detectTalkConsultCoreRoute(copy, version), false, owner);
      await fs.writeFile(path.join(copy, owner), bytes);
    }
    assert.equal(await detectTalkConsultCoreRoute(copy, version), true);
  }
});

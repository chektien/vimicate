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
import { HOST_CLOSURE_DECEMBER_5, HOST_CLOSURE_DECEMBER_5_ROOTS, HOST_CLOSURE_DECEMBER_5_DYNAMIC,
  HOST_CLOSURE_DECEMBER_5_TABLES } from './runtime-closure-december5.mjs';
import { loadSqliteHistoryRuntime, SQLITE_HISTORY_SUPPORTED_RUNTIMES } from './sqlite-history-runtime.mjs';
import { TALK_CONSULT_CORE_ROUTE_PROFILES, TALK_CONSULT_RUNTIME_PROFILES, detectTalkConsultCoreRoute } from './talk-consult-runtime.mjs';

const version = '2026.12.5';
const STOCK = 'b8c39ce24408b03624e11fb7a659286adeffa56769661a7cd667864b9ae5a988';
// The 12.5 core publisher on stock, and core plus the 12.5 Talk publisher (agent repo devloop/u10 round 3).
const COMPOSED = 'cde706be0d057b7bebc14c5a4a40b15f6b4fea213e051c35f0152e47e188def1';
const CORE_TALK = '89a5915cb30835024416fffc08bd50e97af8bdb118007f77fd7f4e1eb68dadf9';
const TALK_STOCK = '997eca845446652d8a196c7926890d34123522ca2aa9d2d67f42cde555bcb8d8';
const TALK_COMPOSED = '3bffe63bc4165f030d1a0b092fd123a5f20711b820d00719f264970430c21758';
const TALK_CORE_TALK = 'fe7a92e260bf998e7878ad19bee25d065a49da25976a246f959c9ac5712afb87';
// The six `after` hashes of the agent repo's patches/talk-consult-20261205.json.
const CORE_ROUTE = {
  'agent-consult-tool-CCU5qa7O.mjs': 'f6252e8331fbc0071e371212ec8d9250b10ee12fa54568217152a83907559a98',
  'plugin-sdk/realtime-voice-provider.js': '4a7c69f54da2df2a972b221f37b49d1d045202c2cf79a766bdbe299e964279f2',
  'agent-command-DSvmqJ-R.mjs': 'b26b91116529aff264f83a7b68df1f70218ccbdedd8f2fb0c78582dd194f952d',
  'handlers-ajCY8bPK.mjs': '9734f6f94fa0a6a0e2beced0a98af74fa9ccc4eeea724ad5131700fec52bc608',
  'realtime-quicksilver-delegation-controller-CtlubxSI.mjs': '29f3c286548f983c176aaddd5b29a01c46087095e699e1c7bdd9e052bc344e62',
  'extensions/openai/capability-catalog.js': '7e6c277c030950f90ba4dee84846fba671eb2b1e6e059199da6b4f2f34194d51',
};
// The core owner whose idle-retire fix the 12.5 core publisher carries, the one Talk publisher owner inside this
// boundary and the Claude CLI session history index the composed runtime rows patch.
const CATALOG_OWNER = 'prepared-model-catalog-worker-D3vEVzfC.mjs';
const TALK_OWNER = 'agent-consult-tool-CCU5qa7O.mjs';
const COMPOSED_OWNER = 'infra/shared-worker-host-cli-session-history-B8GwN1wm.mjs';
// #212899 (a reset ends public sharing) changes these reset owners inside the boundary.
const RESET_OWNERS = ['session-reset.kernel-BGWl13St.mjs', 'session-reset.worker-Do7Zoy0f.mjs', 'session-accessor.sqlite-entry-store-DBqps5xm.mjs'];
async function suppliedRoot(variable) {
  const supplied = process.env[variable];
  if (!supplied) return undefined;
  return JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? fs.realpath(supplied) : undefined;
}
const root = await suppliedRoot('OPENCLAW_PROFILE_BYTES');
const composedRoot = await suppliedRoot('OPENCLAW_PROFILE_COMPOSED_BYTES');
const stem = name => name.replace(/-[A-Za-z0-9_-]{8}(\.mjs)$/u, '$1');

/** A dist holding only copied closure files, so a variant never touches the supplied package. */
async function copyClosure(t, from) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1205-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, 'dist');
  for (const name of HOST_CLOSURE_DECEMBER_5.paths) {
    await fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true });
    await fs.copyFile(path.join(from, 'dist', name), path.join(dist, name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return dir;
}

test('12.5 binds native history and authorized dispatch to the same complete pin set and keeps 12.4, 12.3 and 11.11', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_DECEMBER_5);
  assert.equal(dispatch.closure, HOST_CLOSURE_DECEMBER_5);
  assert.deepEqual(history.pins, {});
  assert.deepEqual(dispatch.pins, {});
  for (const [rollback, closure] of [['2026.12.4', HOST_CLOSURE_DECEMBER_4], ['2026.12.3', HOST_CLOSURE_DECEMBER_3], ['2026.11.11', HOST_CLOSURE_NOVEMBER_11]]) {
    assert.equal(PROFILES[rollback].closure, closure);
    assert.equal(DISPATCH_PROFILES[rollback].closure, closure);
    assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(rollback), rollback);
  }
  assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(version));
  for (const unaudited of ['2026.12.8', '2026.12.5-1', '2026.12.5-beta.1']) {
    assert.equal(Object.hasOwn(PROFILES, unaudited) || Object.hasOwn(DISPATCH_PROFILES, unaudited), false, unaudited);
  }
  const paths = HOST_CLOSURE_DECEMBER_5.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  assert.ok(paths.length <= HOST_CLOSURE_MAX_FILES);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const bound = Object.values(history.bindings).flatMap(value => (Array.isArray(value) ? [value] : Object.values(value))).map(([name]) => name);
  const checked = [...Object.values(HOST_CLOSURE_DECEMBER_5_ROOTS).flat(), ...HOST_CLOSURE_DECEMBER_5_DYNAMIC,
    ...HOST_CLOSURE_DECEMBER_5_TABLES, ...history.loads, ...bound, history.entrypoints[0], COMPOSED_OWNER, TALK_OWNER, CATALOG_OWNER, ...RESET_OWNERS];
  for (const name of checked) assert.ok(names.has(name), name);
  // The 12.4 boundary maps onto 12.5 file for file. Only hashed chunk names differ.
  assert.equal(paths.length, HOST_CLOSURE_DECEMBER_4.paths.length);
  assert.deepEqual(paths.map(stem).sort(), HOST_CLOSURE_DECEMBER_4.paths.map(stem).sort());
  // Exactly stock, the core composition and core plus Talk, on the same paths.
  assert.deepEqual(HOST_CLOSURE_DECEMBER_5.accepted, [STOCK, COMPOSED, CORE_TALK].map(digest => ({ files: paths.length, digest })));
  // No older digest is reused for 12.5.
  for (const older of [HOST_CLOSURE_DECEMBER_4, HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_NOVEMBER_11]) {
    assert.equal(older.accepted.some(pin => [STOCK, COMPOSED, CORE_TALK].includes(pin.digest)), false);
  }
});

test('12.5 Live Voice needs the six-owner core route of the 12.5 Talk publisher', () => {
  const profile = TALK_CONSULT_RUNTIME_PROFILES[version];
  assert.equal(profile.coreRouteRequired, true);
  assert.deepEqual(profile.closure.accepted, [TALK_STOCK, TALK_COMPOSED, TALK_CORE_TALK].map(digest => ({ files: 1967, digest })));
  for (const older of ['2026.12.4', '2026.12.3']) {
    assert.equal(TALK_CONSULT_RUNTIME_PROFILES[older].closure.accepted.some(pin => [TALK_STOCK, TALK_COMPOSED, TALK_CORE_TALK].includes(pin.digest)), false);
  }
  assert.equal(profile.closure.paths.length, 1967);
  assert.deepEqual(profile.closure.paths.map(stem).sort(), TALK_CONSULT_RUNTIME_PROFILES['2026.12.4'].closure.paths.map(stem).sort());
  for (const name of [TALK_OWNER, ...Object.values(profile.entries).map(([entry]) => entry)]) assert.ok(profile.closure.paths.includes(name), name);
  assert.deepEqual({ ...TALK_CONSULT_CORE_ROUTE_PROFILES[version] }, CORE_ROUTE);
  // Four owners keep their 12.4 names and after bytes. agent-command and handlers are the 12.5 owners.
  const december4 = TALK_CONSULT_CORE_ROUTE_PROFILES['2026.12.4'];
  assert.deepEqual(Object.keys(CORE_ROUTE).filter(name => december4[name] === CORE_ROUTE[name]),
    ['agent-consult-tool-CCU5qa7O.mjs', 'plugin-sdk/realtime-voice-provider.js', 'realtime-quicksilver-delegation-controller-CtlubxSI.mjs',
      'extensions/openai/capability-catalog.js']);
  assert.ok(profile.closure.paths.includes(TALK_OWNER));
});

test('12.5 refuses an unknown package tree before importing any native module', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1205-unknown-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'dist'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  // A trap: importing any bound owner would throw a different error.
  await fs.writeFile(path.join(dir, 'dist', 'chat-history-pages-BbaYrLTU.mjs'), 'throw new Error("imported before verification");');
  await assert.rejects(loadSqliteHistoryRuntime(dir), /^Error: vimicate sqlite history: private native reader fingerprint mismatch: missing module: /u);
  await assert.rejects(loadDispatchDescribe(dir, version), /^Error: Active-run identity runtime integrity mismatch: missing module: /u);
});

test('12.5 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = path.join(root, 'dist');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.12.5', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_5, '12.5 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_DECEMBER_5.paths].sort());
  // The 12.4, 12.3 and 11.11 boundaries must not admit a 12.5 tree.
  for (const older of [HOST_CLOSURE_DECEMBER_4, HOST_CLOSURE_DECEMBER_3]) {
    await assert.rejects(verifyPinnedClosure(dist, older, 'refused'), /^Error: refused: (?:missing module: |closure integrity mismatch$)/u);
  }
  await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_NOVEMBER_11, 'refused'), /^Error: refused: missing module: /u);
});

test('12.5 refuses a one-byte variant of an accepted tree in history and run truth, including a core or reset owner', { skip: !root }, async t => {
  const dir = await copyClosure(t, root);
  const dist = path.join(dir, 'dist');
  const accepted = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_5, 'refused');
  assert.ok([STOCK, COMPOSED, CORE_TALK].includes(accepted.digest));
  for (const name of [COMPOSED_OWNER, CATALOG_OWNER, TALK_OWNER, RESET_OWNERS[0], 'chat-history-pages-BbaYrLTU.mjs', 'sessions-read-Coh7kjXT.mjs']) {
    const file = path.join(dist, name), bytes = await fs.readFile(file);
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
    await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_5, 'refused'), /^Error: refused: closure integrity mismatch$/u, name);
    await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: closure integrity mismatch/u, name);
    await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: closure integrity mismatch/u, name);
    await fs.writeFile(file, bytes);
  }
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_5, 'refused'), accepted);
});

test('12.5 accepts stock and a composed tree but refuses a partly composed one, and admits the core route only on core plus Talk', { skip: !root || !composedRoot }, async t => {
  const copies = await Promise.all([root, composedRoot].map(from => copyClosure(t, from)));
  const digests = await Promise.all(copies.map(async copy => (await verifyPinnedClosure(path.join(copy, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused')).digest));
  if (new Set(digests).size !== 2 || !digests.includes(STOCK)) return t.skip('supply one stock and one composed 12.5 tree');
  const target = digests.find(digest => digest !== STOCK);
  assert.ok([COMPOSED, CORE_TALK].includes(target));
  // The supplied trees are read only. Stock never has the core route, and the composed tree has it exactly with Talk.
  assert.equal(await detectTalkConsultCoreRoute(path.join([root, composedRoot][digests.indexOf(STOCK)], 'dist'), version), false);
  assert.equal(await detectTalkConsultCoreRoute(path.join([root, composedRoot][digests.indexOf(target)], 'dist'), version), target === CORE_TALK);
  const stock = copies[digests.indexOf(STOCK)], composed = copies[digests.indexOf(target)];
  if (target === CORE_TALK) {
    // Only the Talk owner on stock is refused. Core plus Talk without it is exactly the core composition.
    const talk = await fs.readFile(path.join(composed, 'dist', TALK_OWNER)), plain = await fs.readFile(path.join(stock, 'dist', TALK_OWNER));
    await fs.writeFile(path.join(stock, 'dist', TALK_OWNER), talk);
    await assert.rejects(verifyPinnedClosure(path.join(stock, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused'), /closure integrity mismatch/u);
    await fs.writeFile(path.join(stock, 'dist', TALK_OWNER), plain);
    await fs.writeFile(path.join(composed, 'dist', TALK_OWNER), plain);
    assert.equal((await verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused')).digest, COMPOSED);
    await fs.writeFile(path.join(composed, 'dist', TALK_OWNER), talk);
  }
  // The composition with its catalog worker reverted to stock is refused.
  const catalog = await fs.readFile(path.join(composed, 'dist', CATALOG_OWNER));
  await fs.copyFile(path.join(stock, 'dist', CATALOG_OWNER), path.join(composed, 'dist', CATALOG_OWNER));
  await assert.rejects(verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused'), /closure integrity mismatch/u);
  await fs.writeFile(path.join(composed, 'dist', CATALOG_OWNER), catalog);
  assert.equal((await verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused')).digest, target);
  // Only the composed CLI history index on a stock tree, the other runtime rows absent.
  await fs.copyFile(path.join(composed, 'dist', COMPOSED_OWNER), path.join(stock, 'dist', COMPOSED_OWNER));
  await assert.rejects(verifyPinnedClosure(path.join(stock, 'dist'), HOST_CLOSURE_DECEMBER_5, 'refused'), /closure integrity mismatch/u);
  await assert.rejects(loadSqliteHistoryRuntime(stock), /private native reader fingerprint mismatch: closure integrity mismatch/u);
});

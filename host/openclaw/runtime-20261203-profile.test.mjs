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
import { HOST_CLOSURE_DECEMBER_3, HOST_CLOSURE_DECEMBER_3_ROOTS, HOST_CLOSURE_DECEMBER_3_DYNAMIC,
  HOST_CLOSURE_DECEMBER_3_TABLES } from './runtime-closure-december3.mjs';
import { loadSqliteHistoryRuntime, SQLITE_HISTORY_SUPPORTED_RUNTIMES } from './sqlite-history-runtime.mjs';

const version = '2026.12.3';
const STOCK = '6bf04dd6cc0cf5552cbc35f635d93c68a2920f89034456ef5e483b7d08ef7c26';
const COMPOSED = '16ee8fa7389a0ea5cb242eccc4b65e25c47485c63ef965bf3313fb35c7c1bafe';
// Core plus the 12.3 Talk publisher, the tree U4 installs.
const CORE_TALK = 'e93ec263ff405b26e8da3e1d17e4222a34517ec23563e76a54bff244aa518876';
// Core and core plus Talk before the catalog worker idle-retire re-port. Never installed, so not accepted.
const RETIRED = ['a874fdd3bb069fd3cc69963ed31931de9ecc59524e6ce764ddb6611049eb3e5b',
  'fe789e3168420ac64286e224784981894c0c8b08701a0d295a8a69c14ad275e4'];
// The core owner whose idle-retire re-port moved both composition digests.
const CATALOG_OWNER = 'prepared-model-catalog-worker-DrqkhaaI.mjs';
// The one Talk publisher owner inside this boundary.
const TALK_OWNER = 'agent-consult-tool-CCU5qa7O.mjs';
// The composed runtime rows patch the moved Claude CLI session history index in the shared worker host.
const COMPOSED_OWNER = 'infra/shared-worker-host-cli-session-history-C7XozC0W.mjs';
async function suppliedRoot(variable) {
  const supplied = process.env[variable];
  if (!supplied) return undefined;
  return JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? fs.realpath(supplied) : undefined;
}
const root = await suppliedRoot('OPENCLAW_PROFILE_BYTES');
const composedRoot = await suppliedRoot('OPENCLAW_PROFILE_COMPOSED_BYTES');

/** A dist holding only copied closure files, so a variant never touches the supplied package. */
async function copyClosure(t, from, closure = HOST_CLOSURE_DECEMBER_3) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1203-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dist = path.join(dir, 'dist');
  for (const name of closure.paths) {
    await fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true });
    await fs.copyFile(path.join(from, 'dist', name), path.join(dist, name));
  }
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return dir;
}

test('12.3 binds native history and authorized dispatch to the same complete pin set and keeps 11.11', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_DECEMBER_3);
  assert.equal(dispatch.closure, HOST_CLOSURE_DECEMBER_3);
  assert.deepEqual(history.pins, {});
  assert.deepEqual(dispatch.pins, {});
  assert.equal(PROFILES['2026.11.11'].closure, HOST_CLOSURE_NOVEMBER_11);
  assert.equal(DISPATCH_PROFILES['2026.11.11'].closure, HOST_CLOSURE_NOVEMBER_11);
  assert.ok(SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes(version) && SQLITE_HISTORY_SUPPORTED_RUNTIMES.includes('2026.11.11'));
  for (const unaudited of ['2026.12.1', '2026.12.2', '2026.12.3-1']) {
    assert.equal(Object.hasOwn(PROFILES, unaudited) || Object.hasOwn(DISPATCH_PROFILES, unaudited), false, unaudited);
  }
  const paths = HOST_CLOSURE_DECEMBER_3.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  assert.ok(paths.length <= HOST_CLOSURE_MAX_FILES);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  const bound = Object.values(history.bindings).flatMap(value => (Array.isArray(value) ? [value] : Object.values(value))).map(([name]) => name);
  const checked = [...Object.values(HOST_CLOSURE_DECEMBER_3_ROOTS).flat(), ...HOST_CLOSURE_DECEMBER_3_DYNAMIC,
    ...HOST_CLOSURE_DECEMBER_3_TABLES, ...history.loads, ...bound, history.entrypoints[0], COMPOSED_OWNER, TALK_OWNER, CATALOG_OWNER];
  for (const name of checked) assert.ok(names.has(name), name);
  // Exactly stock, the core composition and core plus Talk, on the same paths.
  assert.deepEqual(HOST_CLOSURE_DECEMBER_3.accepted.map(pin => pin.digest), [STOCK, COMPOSED, CORE_TALK]);
  for (const digest of RETIRED) assert.equal(HOST_CLOSURE_DECEMBER_3.accepted.some(pin => pin.digest === digest), false, digest);
  for (const pin of HOST_CLOSURE_DECEMBER_3.accepted) {
    assert.equal(pin.files, paths.length);
    assert.equal(pin.additionalPaths, undefined);
  }
  // No 11.11 composition digest is reused for 12.3.
  assert.equal(HOST_CLOSURE_NOVEMBER_11.accepted.some(pin => [STOCK, COMPOSED, CORE_TALK].includes(pin.digest)), false);
});

test('12.3 refuses an unknown package tree before importing any native module', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-1203-unknown-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'dist'));
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  // A trap: importing any bound owner would throw a different error.
  await fs.writeFile(path.join(dir, 'dist', 'chat-history-pages-DITtT0BS.mjs'), 'throw new Error("imported before verification");');
  await assert.rejects(loadSqliteHistoryRuntime(dir), /^Error: vimicate sqlite history: private native reader fingerprint mismatch: missing module: /u);
  await assert.rejects(loadDispatchDescribe(dir, version), /^Error: Active-run identity runtime integrity mismatch: missing module: /u);
});

test('12.3 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = path.join(root, 'dist');
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.12.3', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_3, '12.3 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_DECEMBER_3.paths].sort());
  // The 11.11 boundary must not admit a 12.3 tree.
  await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_NOVEMBER_11, 'refused'), /^Error: refused: missing module: /u);
});

test('12.3 refuses a one-byte variant of an accepted tree in history and run truth', { skip: !root }, async t => {
  const dir = await copyClosure(t, root);
  const dist = path.join(dir, 'dist');
  const accepted = await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_3, 'refused');
  assert.ok([STOCK, COMPOSED, CORE_TALK].includes(accepted.digest));
  for (const name of [COMPOSED_OWNER, 'chat-history-pages-DITtT0BS.mjs', 'sessions-read-J-dGB14G.mjs']) {
    const file = path.join(dist, name), bytes = await fs.readFile(file);
    await fs.writeFile(file, Buffer.concat([bytes, Buffer.from('\n')]));
    await assert.rejects(verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_3, 'refused'), /^Error: refused: closure integrity mismatch$/u, name);
    await assert.rejects(loadSqliteHistoryRuntime(dir), /private native reader fingerprint mismatch: closure integrity mismatch/u, name);
    await assert.rejects(loadDispatchDescribe(dir, version), /Active-run identity runtime integrity mismatch: closure integrity mismatch/u, name);
    await fs.writeFile(file, bytes);
  }
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_DECEMBER_3, 'refused'), accepted);
});

test('12.3 accepts stock and a composed candidate but refuses a partly composed tree', { skip: !root || !composedRoot }, async t => {
  const copies = await Promise.all([root, composedRoot].map(from => copyClosure(t, from)));
  const digests = await Promise.all(copies.map(async copy => (await verifyPinnedClosure(path.join(copy, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused')).digest));
  if (new Set(digests).size !== 2 || !digests.includes(STOCK)) return t.skip('supply one stock and one composed 12.3 tree');
  const target = digests.find(digest => digest !== STOCK);
  assert.ok([COMPOSED, CORE_TALK].includes(target));
  const stock = copies[digests.indexOf(STOCK)], composed = copies[digests.indexOf(target)];
  if (target === CORE_TALK) {
    // Only the Talk owner on stock is refused. Core plus Talk without it is exactly the core composition.
    const talk = await fs.readFile(path.join(composed, 'dist', TALK_OWNER)), plain = await fs.readFile(path.join(stock, 'dist', TALK_OWNER));
    await fs.writeFile(path.join(stock, 'dist', TALK_OWNER), talk);
    await assert.rejects(verifyPinnedClosure(path.join(stock, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused'), /closure integrity mismatch/u);
    await fs.writeFile(path.join(stock, 'dist', TALK_OWNER), plain);
    await fs.writeFile(path.join(composed, 'dist', TALK_OWNER), plain);
    assert.equal((await verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused')).digest, COMPOSED);
    await fs.writeFile(path.join(composed, 'dist', TALK_OWNER), talk);
  }
  // The composition with its catalog worker reverted to stock is refused.
  const catalog = await fs.readFile(path.join(composed, 'dist', CATALOG_OWNER));
  await fs.copyFile(path.join(stock, 'dist', CATALOG_OWNER), path.join(composed, 'dist', CATALOG_OWNER));
  await assert.rejects(verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused'), /closure integrity mismatch/u);
  await fs.writeFile(path.join(composed, 'dist', CATALOG_OWNER), catalog);
  assert.equal((await verifyPinnedClosure(path.join(composed, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused')).digest, target);
  // Only the composed CLI history index on a stock tree, the other runtime rows absent.
  await fs.copyFile(path.join(composed, 'dist', COMPOSED_OWNER), path.join(stock, 'dist', COMPOSED_OWNER));
  await assert.rejects(verifyPinnedClosure(path.join(stock, 'dist'), HOST_CLOSURE_DECEMBER_3, 'refused'), /closure integrity mismatch/u);
  await assert.rejects(loadSqliteHistoryRuntime(stock), /private native reader fingerprint mismatch: closure integrity mismatch/u);
});

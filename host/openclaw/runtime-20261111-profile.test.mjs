import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';
import { HOST_CLOSURE_NOVEMBER_11, HOST_CLOSURE_ROOTS, verifyPinnedClosure } from './runtime-closure-november11.mjs';

const version = '2026.11.11';
const supplied = process.env.OPENCLAW_PROFILE_BYTES;
const root = supplied && JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === version ? supplied : undefined;

test('11.11 binds native history and authorized dispatch to the same complete pin set', () => {
  const history = PROFILES[version], dispatch = DISPATCH_PROFILES[version];
  assert.equal(history.closure, HOST_CLOSURE_NOVEMBER_11);
  assert.equal(dispatch.closure, HOST_CLOSURE_NOVEMBER_11);
  const paths = HOST_CLOSURE_NOVEMBER_11.paths, names = new Set(paths);
  assert.equal(names.size, paths.length);
  const checked = [...Object.values(HOST_CLOSURE_ROOTS).flat(), ...history.loads, history.entrypoints[0]];
  for (const name of checked) assert.ok(names.has(name), name);
  for (const pin of HOST_CLOSURE_NOVEMBER_11.accepted) {
    assert.equal(pin.files, paths.length + (pin.additionalPaths?.length ?? 0));
    for (const extra of pin.additionalPaths ?? []) assert.equal(names.has(extra), false);
    assert.match(pin.digest, /^[a-f0-9]{64}$/u);
  }
});

test('11.11 accepts exactly the audited host compositions and no other digest', () => {
  const extra = ['claude-rate-limit-observations.local.mjs'];
  assert.deepEqual(HOST_CLOSURE_NOVEMBER_11.accepted.map(pin => [pin.files, pin.digest, pin.additionalPaths ?? []]), [
    [4181, '9470b33230c62595e26dbe28334c7829ec52d1edc9c022b5bc46a7d03bc593c6', []],
    [4181, '49962aa277c448279f7ef655c7adafd5793608849d00bd3f1b54e7be85f1b42d', []],
    [4182, '2b74406ef351a26efce8988f74e9ce980761ea6b7ea0f3a3aeb11bcc79640232', extra],
    [4182, '16aea32827d72720ae97853c2ed364abb09380e20c84337b44884c610bcd84e9', extra],
    // The catalog worker idle-retire update (agent 1f5be21) on the 6 December composition.
    [4182, '4ae4e93cfa36eecef3aaddbefe5d306aa23ffde0b844ef9497340e11b4e83401', extra],
  ]);
});

test('11.11 rejects transitive bytes, symlinks and missing modules before loading', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-pin-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const filename = path.join(dir, 'changed.mjs');
  const candidate = { paths: ['changed.mjs'], accepted: [{ files: 1, digest: '0'.repeat(64) }] };
  await fs.writeFile(filename, '// One unapproved native module.');
  await assert.rejects(verifyPinnedClosure(dir, candidate, 'refused'), /^Error: refused: closure integrity mismatch$/u);
  await fs.rename(filename, path.join(dir, 'real.mjs'));
  await assert.rejects(verifyPinnedClosure(dir, candidate, 'refused'), /missing module/u);
  await fs.symlink('real.mjs', filename);
  await assert.rejects(verifyPinnedClosure(dir, candidate, 'refused'), /unsafe module/u);
});

test('11.11 requires the composition-only owner and its exact bytes when the core changes', async t => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-host-composition-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const primary = 'core.mjs', extra = 'local.mjs';
  const sha = text => crypto.createHash('sha256').update(text).digest('hex');
  const stock = { files: 1, digest: sha(JSON.stringify([[primary, sha('stock')]])) };
  const composed = { files: 2, digest: sha(JSON.stringify([[primary, sha('composed')], [extra, sha('additional code')]])),
    additionalPaths: [extra] };
  const candidate = { paths: [primary], accepted: [stock, composed] };
  const verify = () => verifyPinnedClosure(dir, candidate, 'refused');
  await fs.writeFile(path.join(dir, primary), 'stock');
  assert.deepEqual(await verify(), stock);
  await fs.writeFile(path.join(dir, primary), 'composed');
  await assert.rejects(verify(), /closure integrity mismatch/u);
  await fs.writeFile(path.join(dir, extra), 'wrong');
  await assert.rejects(verify(), /closure integrity mismatch/u);
  await fs.writeFile(path.join(dir, extra), 'additional code');
  assert.deepEqual(await verify(), { files: composed.files, digest: composed.digest });
});

test('11.11 native host pins reproduce the parser audit of the supplied tree', { skip: !root }, async () => {
  const audit = path.join(import.meta.dirname, 'audit-rooted-closure.mjs');
  const dist = await fs.realpath(path.join(root, 'dist'));
  const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-vm-modules', audit, '--host-2026.11.11', dist], {
    timeout: 90_000, maxBuffer: 1024 * 1024,
  });
  const receipt = JSON.parse(stdout);
  assert.deepEqual(await verifyPinnedClosure(dist, HOST_CLOSURE_NOVEMBER_11, '11.11 manifest not accepted'),
    { files: receipt.files, digest: receipt.digest });
  const pin = HOST_CLOSURE_NOVEMBER_11.accepted.find(pin => pin.digest === receipt.digest);
  assert.deepEqual(receipt.paths, [...HOST_CLOSURE_NOVEMBER_11.paths, ...(pin?.additionalPaths ?? [])].sort());
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const workerArchivePath = /^worker-artifacts\/[a-f0-9]{64}\.tar\.gz$/u;
export const inventoryFiles = ['postinstall-inventory.json', 'postinstall-content-inventory.json'];
export const isDigest = hash => typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash);
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function distHashes(root) {
  const dist = path.join(root, 'dist'), hashes = new Map();
  assert.ok((await fs.lstat(dist)).isDirectory(), `expected dist directory: ${dist}`);
  async function walk(dir) {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name), name = path.relative(dist, file).split(path.sep).join('/');
      if (item.isDirectory()) {
        hashes.set(name, 'directory');
        await walk(file);
      } else if (item.isSymbolicLink()) hashes.set(name, `link:${await fs.readlink(file)}`);
      else if (item.isFile()) hashes.set(name, sha256(await fs.readFile(file)));
      else throw new Error(`unexpected dist entry: ${name}`);
    }
  }
  await walk(dist);
  return hashes;
}

function addOwner(expected, name, pin) {
  assert.ok(!expected.has(name), `duplicate owner: ${name}`);
  assert.ok((pin.before === null || isDigest(pin.before)) && isDigest(pin.after), `invalid owner pin: ${name}`);
  expected.set(name, { before: pin.before, after: pin.after });
}

function addWorkerBundle(expected, worker, stock, core, full) {
  const { before, after } = worker.archive;
  const oldName = 'worker-artifacts/' + before.name, newName = 'worker-artifacts/' + after.name;
  assert.ok([oldName, newName].every(name => workerArchivePath.test(name)) && oldName !== newName, 'invalid worker archive names');
  assert.equal(oldName, worker.stockArchive);
  assert.ok(isDigest(before.sha256) && isDigest(after.sha256), 'invalid worker archive digest');
  for (const [tree, name] of [[stock, oldName], [core, newName], [full, newName]]) {
    assert.deepEqual([...tree.keys()].filter(key => key.startsWith('worker-artifacts/')), [name], `expected sole archive ${name}`);
  }
  assert.ok(!expected.has(oldName) && !expected.has(newName), 'duplicate worker archive owner');
  expected.set(oldName, { before: before.sha256, after: null });
  expected.set(newName, { before: null, after: after.sha256 });
  assert.deepEqual(Object.keys(worker.inventories).sort(), [...inventoryFiles].sort(), 'expected both postinstall inventories');
  for (const name of inventoryFiles) {
    assert.ok(isDigest(worker.inventories[name].before), `missing stock pin: ${name}`);
    addOwner(expected, name, worker.inventories[name]);
  }
}

/** Check the actual stock-to-candidate delta in both directions, including any retained stock copies. */
function verifyTree(stock, tree, owners, suffix) {
  const expected = new Map(owners);
  for (const [name, pin] of owners) {
    if (pin.before === null) continue;
    const copy = (pin.after === null ? 'worker-artifacts' : name) + suffix;
    if (tree.has(copy)) addOwner(expected, copy, { before: null, after: pin.before });
  }
  const pins = new Map();
  for (const name of new Set([...stock.keys(), ...tree.keys(), ...expected.keys()])) {
    const before = stock.get(name) ?? null, after = tree.get(name) ?? null;
    if (before === after && !expected.has(name)) continue;
    // A pinned addition may create its parent directories on the stock clone.
    if (!expected.has(name) && before === null && after === 'directory' && [...owners.keys()].some(owner => owner.startsWith(name + '/'))) continue;
    const pin = { before, after };
    assert.deepEqual(pin, expected.get(name), `publication pin mismatch: ${name}`);
    if (before !== after) pins.set(name, pin);
  }
  return Object.fromEntries(pins);
}

export function composedReleasePins({ version, stock, core, full, receipt, patch }) {
  const candidate = receipt.stagedCandidate ?? receipt;
  assert.equal(receipt.stock?.core?.version ?? receipt.version ?? receipt.runtime, version, 'core receipt runtime');
  assert.equal(patch.runtime, version, 'Talk receipt runtime');
  const owners = new Map();
  for (const [name, pin] of Object.entries(candidate.pins)) addOwner(owners, name, pin);
  const worker = candidate.workerBundle;
  // 12.7, 12.10, 12.11, 12.13, 12.14 and 12.15 publish a repacked worker archive, so their receipt must carry it.
  if (['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(version)) assert.ok(worker, 'missing published worker bundle receipt');
  if (worker) addWorkerBundle(owners, worker, stock, core, full);
  const suffix = '.pre-runtime-' + version.split('.').map(part => part.padStart(2, '0')).join('');
  verifyTree(stock, core, owners, suffix);
  for (const name of core.keys()) assert.ok(full.has(name), `Talk tree removed ${name}`);
  for (const [name, pin] of Object.entries(patch.owners)) addOwner(owners, name, pin);
  return verifyTree(stock, full, owners, suffix);
}

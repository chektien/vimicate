import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { distHashes, inventoryFiles, isDigest, sha256, workerArchivePath } from '../../composed-release-pins.mjs';

function checkRemoval(pins, name) {
  const archives = Object.keys(pins).filter(key => key.startsWith('worker-artifacts/'));
  const replacement = archives.find(key => key !== name);
  assert.ok(workerArchivePath.test(name) && archives.length === 2 && workerArchivePath.test(replacement)
    && pins[replacement].before == null && isDigest(pins[replacement].after)
    && inventoryFiles.every(key => isDigest(pins[key]?.before) && isDigest(pins[key]?.after)),
  `refused removal outside a pinned worker replacement: ${name}`);
}

async function bytesAt(dist, name) {
  const parts = name.split('/');
  assert.ok(parts.every(part => part && part !== '.' && part !== '..'), `invalid dist path: ${name}`);
  let file = dist;
  try {
    for (const part of parts.slice(0, -1)) {
      file = path.join(file, part);
      assert.ok((await fs.lstat(file)).isDirectory(), `unexpected parent for ${name}`);
    }
    file = path.join(dist, name);
    assert.ok((await fs.lstat(file)).isFile(), `expected regular file: ${name}`);
    return await fs.readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function applyIsolatedPins({ tree, composed, pins, omit = new Set(), verifyDist = false }) {
  const targetDist = path.join(tree, 'dist'), sourceDist = path.join(composed, 'dist');
  for (const dist of [targetDist, sourceDist]) assert.ok((await fs.lstat(dist)).isDirectory(), `expected dist directory: ${dist}`);
  let applied = 0;
  for (const [name, pin] of Object.entries(pins)) {
    assert.ok(pin.before == null || isDigest(pin.before), `invalid before pin: ${name}`);
    if (pin.after === null) {
      assert.ok(isDigest(pin.before), `missing removal digest: ${name}`);
      checkRemoval(pins, name);
    } else assert.ok(isDigest(pin.after), `invalid after pin: ${name}`);
    const before = await bytesAt(targetDist, name), after = await bytesAt(sourceDist, name);
    assert.equal(before === null ? null : sha256(before), pin.before ?? null, `stock: ${name}`);
    assert.equal(after === null ? null : sha256(after), pin.after, `candidate: ${name}`);
    if (omit.has(name)) continue;
    const target = path.join(targetDist, name);
    if (before !== null) await fs.unlink(target);
    if (after !== null) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, after, { flag: 'wx', mode: 0o644 });
    }
    applied++;
  }
  if (verifyDist && !omit.size) {
    const [installed, candidate] = await Promise.all([tree, composed].map(distHashes));
    for (const name of new Set([...installed.keys(), ...candidate.keys()])) {
      assert.equal(installed.get(name), candidate.get(name), `replayed dist: ${name}`);
    }
  }
  return applied;
}

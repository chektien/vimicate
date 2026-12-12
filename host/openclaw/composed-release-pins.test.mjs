import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { composedReleasePins, distHashes } from './composed-release-pins.mjs';
import { applyIsolatedPins } from './test-support/isolated-gateway/apply-pins.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const archive = label => ({ name: sha(label) + '.tar.gz', sha256: sha(label + ' gzip') });
const before = archive('old'), after = archive('new');
const oldFile = 'worker-artifacts/' + before.name, newFile = 'worker-artifacts/' + after.name;
const inventories = ['postinstall-inventory.json', 'postinstall-content-inventory.json'];
const version = '2026.12.7';
const delta = (a, b) => ({ before: sha(a), after: sha(b) });
function fixture() {
  const stock = new Map([[oldFile, before.sha256], ['owner', sha('one')], ['talk', sha('quiet')]]);
  const core = new Map([['owner', sha('two')], ['talk', sha('quiet')], [newFile, after.sha256], ['added', sha('new owner')]]);
  for (const name of inventories) {
    stock.set(name, sha(name));
    core.set(name, sha(name + ' new'));
  }
  const workerBundle = { stockArchive: oldFile, archive: { before, after },
    inventories: Object.fromEntries(inventories.map(name => [name, delta(name, name + ' new')])) };
  const receipt = { stock: { core: { version } }, stagedCandidate: { workerBundle, pins: {
    owner: delta('one', 'two'), added: { before: null, after: sha('new owner') },
  } } };
  const patch = { runtime: version, owners: { talk: delta('quiet', 'loud') } };
  const full = new Map(core).set('talk', sha('loud'));
  const pins = () => composedReleasePins({ version, stock, core, full, receipt, patch });
  return { stock, core, full, receipt, patch, workerBundle, pins };
}

test('builder archive, both inventories and published owners reproduce the candidate dist', async t => {
  const f = fixture();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'composed-pins-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tree = path.join(root, 'clone'), composed = path.join(root, 'candidate');
  const retained = 'worker-artifacts.pre-runtime-20261207';
  f.full.set(retained, before.sha256);
  for (const dir of [tree, composed]) await fs.mkdir(path.join(dir, 'dist', 'worker-artifacts'), { recursive: true });
  for (const [name, bytes] of [[oldFile, 'old gzip'], ['owner', 'one'], ['talk', 'quiet'], ...inventories.map(name => [name, name])]) {
    await fs.writeFile(path.join(tree, 'dist', name), bytes);
  }
  for (const [name, bytes] of [[newFile, 'new gzip'], ['added', 'new owner'], ['owner', 'two'], ['talk', 'loud'],
    [retained, 'old gzip'], ...inventories.map(name => [name, name + ' new'])]) {
    await fs.writeFile(path.join(composed, 'dist', name), bytes);
  }
  const pins = f.pins();
  assert.deepEqual(pins[oldFile], { before: before.sha256, after: null });
  await applyIsolatedPins({ tree, composed, pins, verifyDist: true });
  assert.deepEqual(await distHashes(tree), await distHashes(composed));
  await fs.writeFile(path.join(tree, 'dist', 'stray'), 'unmatched');
  await assert.rejects(applyIsolatedPins({ tree, composed, pins: {}, verifyDist: true }), /replayed dist: stray/);
});

test('each side of the worker swap and both inventories must match the receipt in each composition', () => {
  for (const [label, names] of [['stock', [oldFile, ...inventories]], ['core', [newFile, ...inventories]], ['full', [newFile, ...inventories]]]) {
    for (const name of names) {
      const f = fixture();
      f[label].set(name, sha('wrong'));
      assert.throws(f.pins, { message: new RegExp(name) });
    }
  }
  for (const change of [
    f => f.full.set(oldFile, before.sha256),
    f => f.stock.set(newFile, after.sha256),
    f => f.full.delete(newFile),
    f => f.full.set('unexpected.pre-runtime-20261207', sha('foreign')),
    f => f.full.set('owner.pre-runtime-20261207', sha('wrong')),
    f => f.core.set('added', 'link:elsewhere'),
    f => f.stock.set('worker-artifacts/' + sha('extra') + '.tar.gz', sha('extra')),
    f => { f.full.set('other', 'link:elsewhere'); },
    f => f.full.set('worker-artifacts.pre-runtime-20261207', sha('wrong original')),
    f => f.full.delete('owner'),
    f => f.core.set('owner.pre-runtime-20261207', sha('one')),
    f => f.full.set('other', sha('extra')),
    f => f.full.set('extra-folder', 'directory'),
    f => { f.stock.set('other', sha('gone')); },
    f => { f.patch.owners.talk.before = sha('wrong'); },
    f => { f.receipt.stock.core.version = '2026.12.6'; },
    f => { delete f.receipt.stagedCandidate.workerBundle; },
    f => { delete f.workerBundle.inventories[inventories[1]]; },
    f => { f.receipt.stagedCandidate.pins.owner.after = null; },
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.pins, undefined, change.toString());
  }
});

test('isolated replay checks stock bytes, candidate absence and the empty destination for a new file', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'isolated-pins-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tree = path.join(root, 'tree'), composed = path.join(root, 'composed');
  const options = { tree, composed, pins: fixture().pins() };
  for (const dir of [tree, composed]) await fs.mkdir(path.join(dir, 'dist', 'worker-artifacts'), { recursive: true });
  const target = path.join(tree, 'dist', oldFile), source = path.join(composed, 'dist', oldFile);
  const removalFirst = { [oldFile]: options.pins[oldFile], ...options.pins };
  options.pins = removalFirst;
  await fs.writeFile(target, 'different');
  await assert.rejects(applyIsolatedPins(options), { message: new RegExp(oldFile) });
  assert.equal(await fs.readFile(target, 'utf8'), 'different');
  await fs.writeFile(target, 'old gzip');
  await fs.writeFile(source, 'still here');
  await assert.rejects(applyIsolatedPins(options), { message: new RegExp(oldFile) });
  assert.equal(await fs.readFile(target, 'utf8'), 'old gzip');
  await fs.writeFile(path.join(composed, 'dist', 'added'), 'new owner');
  await fs.writeFile(path.join(tree, 'dist', 'added'), 'already here');
  options.pins = { added: options.pins.added };
  await assert.rejects(applyIsolatedPins(options), /added/);
  options.pins = { added: { before: sha('already here'), after: null } };
  await fs.rm(path.join(composed, 'dist', 'added'));
  await assert.rejects(applyIsolatedPins(options), /added/);
  assert.equal(await fs.readFile(path.join(tree, 'dist', 'added'), 'utf8'), 'already here');
});

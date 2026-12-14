import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createThreadRegistry, updateThreadRegistryWhenReady } from './thread-registry.mjs';
const key = 'agent:main:dashboard:thread';
const id = '00000000-0000-4000-a000-000000000127';
const entry = { threadID: key, parentProjectID: 'notes', label: 'fixture', state: 'active', order: 1,
  currentBinding: { backend: 'openclaw', stableSessionKey: key, state: 'current', sessionID: 'stale' }, bindings: [] };
function fixture(t, entries = [entry], currentOverride, readCurrentGenerations) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: entries, preserved: 'metadata' }));
  const current = { sessionId: id, sessionStartedAtMs: 1000, lifecycleRevision: 'first' };
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: currentOverride ?? (route => route === key ? current : null),
    readCurrentGenerations, capabilities: () => ({ sessionHistory: 'sqlite-display-v1' }) });
  return { root, registry, current, bytes: () => fs.readFileSync(path.join(root, 'threads.json'), 'utf8'),
    update: (mode, entries) => registry.update({ contract: 'host-current-v1', mode, entries }) };
}
test('registry read projects native current identity without writing or reviving tombstones', async t => {
  const f = fixture(t, [entry, { ...entry, threadID: 'removed', state: 'removed' }]);
  const before = f.bytes(), result = await f.registry.read();
  const rows = JSON.parse(result.threads.json).threads;
  assert.equal(rows[0].currentBinding.sessionID, id);
  assert.equal(rows[0].currentBinding.sessionStartedAtSeconds, 1);
  assert.equal(rows[1].currentBinding.sessionID, 'stale');
  assert.equal(f.bytes(), before);
  assert.equal(result.capabilities.sessionHistory, 'sqlite-display-v1');
  assert.equal((await f.registry.read({ includeThreads: false })).threads, null);
});
test('one census result supplies the registry binding and the generation map', async t => {
  const generation = { sessionId: id, sessionStartedAtMs: 1234, lifecycleRevision: 'new' };
  let censusCalls = 0;
  const f = fixture(t, [entry], () => assert.fail('route was already validated by the census'), async () => {
    censusCalls++;
    return { [key]: generation };
  });
  const result = await f.registry.read();
  assert.equal(censusCalls, 1);
  assert.deepEqual(result.currentSessionGenerations[key], generation);
  assert.equal(JSON.parse(result.threads.json).threads[0].currentBinding.sessionID, id);
});
test('nonmutating probe and exact reconciliation preserve metadata and same-ID reset epochs', t => {
  const f = fixture(t), before = f.bytes();
  assert.equal(f.update('probe', []).outcome, 'unchanged'); assert.equal(f.bytes(), before);
  assert.equal(f.update('reconcileCurrentSession', [entry]).outcome, 'updated');
  assert.equal(JSON.parse(f.bytes()).preserved, 'metadata');
  assert.equal(f.update('reconcileCurrentSession', [entry]).outcome, 'unchanged');
  f.current.sessionStartedAtMs = 2000;
  f.update('reconcileCurrentSession', [entry]);
  assert.equal(JSON.parse(f.bytes()).threads[0].currentBinding.sessionStartedAtSeconds, 2);
});
test('host current authority wins hostile client timestamps and no binding reassignment is allowed', t => {
  const f = fixture(t);
  f.update('upsert', [{ ...entry, currentBinding: { ...entry.currentBinding, sessionID: 'hostile', sessionStartedAtSeconds: 999999999 } }]);
  assert.equal(JSON.parse(f.bytes()).threads[0].currentBinding.sessionID, id);
  assert.throws(() => f.update('upsert', [{ ...entry, currentBinding: { ...entry.currentBinding, stableSessionKey: 'agent:main:foreign' } }]), /reassign/);
});
test('removed threads need an explicit newer recreation; metadata-only stale clients cannot resurrect them', t => {
  const f = fixture(t);
  f.update('remove', [{ ...entry, removedAtSeconds: 100 }]);
  const before = f.bytes();
  assert.throws(() => f.update('upsert', [entry]), /newer recreation/);
  assert.throws(() => f.update('reconcileCurrentSession', [entry]), /active thread/);
  assert.equal(f.bytes(), before);
  f.update('upsert', [{ ...entry, explicitlyCreatedAtSeconds: 101 }]);
  assert.equal(JSON.parse(f.bytes()).threads[0].state, 'active');
});
test('malformed, oversized and unavailable requests fail without mutation; stop is terminal', async t => {
  const f = fixture(t), before = f.bytes();
  for (const request of [{}, { mode: 'probe', entries: [entry] }, { mode: 'upsert', entries: [] },
    { mode: 'upsert', entries: Array(129).fill(entry) }, { mode: 'upsert', entries: [{ ...entry, label: 'x'.repeat(4194304) }] }]) {
    assert.throws(() => f.registry.update({ contract: 'host-current-v1', ...request }));
  }
  assert.equal(f.bytes(), before);
  f.registry.dispose(); await assert.rejects(f.registry.read(), /stopped/); assert.throws(() => f.update('probe', []), /stopped/);
});
test('fixed registry files reject symlinks and do not follow an external target', async t => {
  const f = fixture(t);
  fs.renameSync(path.join(f.root, 'threads.json'), path.join(f.root, 'retained.json'));
  fs.symlinkSync('retained.json', path.join(f.root, 'threads.json'));
  await assert.rejects(f.registry.read()); assert.throws(() => f.update('probe', []));
});


test('new-thread publication waits for native epoch without writing partial bindings', async t => {
  let reads = 0;
  const f = fixture(t, [], () => {
    if (++reads < 3) {
      assert.deepEqual(JSON.parse(f.bytes()).threads, []);
      throw new Error('vimicate sqlite history: invalid current lifecycle metadata');
    }
    return f.current;
  });
  const result = await updateThreadRegistryWhenReady(f.registry, { contract: 'host-current-v1', mode: 'upsert', entries: [entry] }, new AbortController().signal);
  assert.equal(result.outcome, 'updated');
  assert.equal(JSON.parse(f.bytes()).threads[0].currentBinding.sessionID, id);
  assert.equal(reads, 3);
});

test('lifecycle readiness is bounded, cancellable and does not retry unrelated failures', async () => {
  let reads = 0;
  const registry = { update() { reads++; throw new Error('vimicate sqlite history: invalid current lifecycle metadata'); } };
  const request = { mode: 'upsert' };
  await assert.rejects(updateThreadRegistryWhenReady(registry, request, new AbortController().signal), /invalid current lifecycle/);
  assert.equal(reads, 6);
  const controller = new AbortController();
  reads = 0;
  const pending = updateThreadRegistryWhenReady(registry, request, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(reads, 1);
  reads = 0;
  await assert.rejects(updateThreadRegistryWhenReady({ update() { reads++; throw new Error('concurrent thread registry change'); } }, request, new AbortController().signal), /concurrent/);
  assert.equal(reads, 1);
});

test('project removal deletes exactly one projects.md section and nothing else', async t => {
  const f = fixture(t);
  const md = '# projects\n\nHeader prose.\n\n## Alpha\n- id: alpha\n- repo: ~/repos/alpha/\n\n## Beta Tryout\n- id: beta\n- repo: ~/repos/beta/\n- notes:\n  - keep the folder\n\n## Gamma\n- id: gamma\n';
  const file = path.join(f.root, 'projects.md');
  fs.writeFileSync(file, md); fs.chmodSync(file, 0o644);
  const folder = path.join(f.root, 'beta-folder'); fs.mkdirSync(folder);
  const threadsBefore = f.bytes();
  const sha = (await f.registry.read()).projects.sha256;
  const result = f.registry.removeProject({ contract: 'projects-md-v1', projectID: 'beta', expectedSha256: sha });
  const after = '# projects\n\nHeader prose.\n\n## Alpha\n- id: alpha\n- repo: ~/repos/alpha/\n\n## Gamma\n- id: gamma\n';
  assert.equal(fs.readFileSync(file, 'utf8'), after);
  assert.equal(result.projects.markdown, after);
  assert.equal(result.outcome, 'removed');
  assert.equal(fs.statSync(file).mode & 0o777, 0o644);
  assert.ok(fs.existsSync(folder));
  assert.equal(f.bytes(), threadsBefore);
  assert.equal((await f.registry.read()).capabilities.projectRemoval, 'projects-md-v1');
  const last = f.registry.removeProject({ contract: 'projects-md-v1', projectID: 'gamma', expectedSha256: result.projects.sha256 });
  assert.equal(last.projects.markdown, '# projects\n\nHeader prose.\n\n## Alpha\n- id: alpha\n- repo: ~/repos/alpha/\n');
});

test('project removal fails closed on stale, unknown, duplicate, final or malformed requests', async t => {
  const f = fixture(t);
  const file = path.join(f.root, 'projects.md');
  fs.writeFileSync(file, '## A\n- id: a\n\n## B\n- id: dup\n\n## C\n- id: dup\n');
  const sha = (await f.registry.read()).projects.sha256, before = fs.readFileSync(file, 'utf8');
  const remove = (projectID, expectedSha256 = sha, contract = 'projects-md-v1') => f.registry.removeProject({ contract, projectID, expectedSha256 });
  assert.throws(() => remove('a', '0'.repeat(64)), /changed since it was read/);
  assert.throws(() => remove('missing'), /not registered/);
  assert.throws(() => remove('dup'), /more than once/);
  assert.throws(() => remove('../a'), /invalid project removal/);
  assert.throws(() => remove('a', sha, 'host-current-v1'), /contract/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, '## Only\n- id: only\n');
  const lastProjectHash = (await f.registry.read()).projects.sha256;
  assert.throws(() => remove('only', lastProjectHash), /last registered project/);
  assert.deepEqual(fs.readdirSync(f.root).filter(name => name.endsWith('.tmp')), []);
});
test('read-time fallback for a binding missing from the census uses the async exact read', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [entry] }));
  const asyncReads = [];
  const registry = createThreadRegistry({ vimicateDir: root,
    readCurrent: () => assert.fail('synchronous fallback must not run'),
    readCurrentAsync: async route => { asyncReads.push(route); return { sessionId: id, sessionStartedAtMs: 1000, lifecycleRevision: 'first' }; },
    readCurrentGenerations: async () => ({}) });
  const rows = JSON.parse((await registry.read()).threads.json).threads;
  assert.deepEqual(asyncReads, [key]);
  assert.equal(rows[0].currentBinding.sessionID, id);
});
test('a binding whose session the exact read finds gone is not offered as current', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [{ ...entry, bindings: [{ ...entry.currentBinding }] }] }));
  let deadline;
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: () => assert.fail('sync'),
    readCurrentAsync: async () => null, readCurrentGenerations: async (_signal, budget) => { deadline = budget; return {}; } });
  const before = fs.readFileSync(path.join(root, 'threads.json'), 'utf8');
  const rows = JSON.parse((await registry.read()).threads.json).threads;
  assert.equal(rows[0].currentBinding.state, 'unavailable');
  assert.deepEqual(rows[0].bindings.map(binding => binding.state), ['unavailable']);
  assert.equal(fs.readFileSync(path.join(root, 'threads.json'), 'utf8'), before, 'read-time projection writes nothing');
  assert.ok(deadline - performance.now() <= 15_000 && deadline > performance.now(), 'census receives the shared deadline');
});
test('full and projects-only reads never overlap, including the exact fallback', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [entry] }));
  let active = 0, peak = 0;
  const enter = async () => { peak = Math.max(peak, ++active); await new Promise(resolve => setTimeout(resolve, 15)); active--; };
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: () => assert.fail('sync'),
    readCurrentAsync: async () => { await enter(); return { sessionId: id, sessionStartedAtMs: 1000, lifecycleRevision: 'first' }; },
    readCurrentGenerations: async () => { await enter(); return {}; } });
  await Promise.all([registry.read(), registry.read({ includeThreads: false }), registry.read()]);
  assert.equal(peak, 1, 'worker work from different reads overlapped');
});
test('time spent queued counts against the registry deadline', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [] }));
  const budgets = [];
  let releaseFirst;
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: () => null, readCurrentAsync: async () => null,
    readCurrentGenerations: async (_signal, deadline) => { budgets.push(deadline); if (budgets.length === 1) await new Promise(resolve => { releaseFirst = resolve; }); return {}; } });
  const first = registry.read();
  await new Promise(resolve => setImmediate(resolve));
  const requestedAt = performance.now();
  const second = registry.read({ includeThreads: false });
  await new Promise(resolve => setTimeout(resolve, 30));
  releaseFirst(); await first; await second;
  assert.ok(budgets[1] - requestedAt <= 15_000 + 5, 'the second read keeps the deadline from its request time');
});
test('a caller-supplied deadline (from RPC entry) bounds the whole read', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [] }));
  let seen;
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: () => null, readCurrentAsync: async () => null,
    readCurrentGenerations: async (_signal, deadline) => { seen = deadline; return {}; } });
  const deadline = performance.now() + 1234;
  await registry.read({}, undefined, deadline);
  assert.equal(seen, deadline);
});
test('a read that finishes its projection after the deadline fails instead of succeeding late', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-registry-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.writeFileSync(path.join(root, 'projects.md'), '# projects\n');
  fs.writeFileSync(path.join(root, 'threads.json'), JSON.stringify({ version: 1, threads: [entry] }));
  // The worker call returns inside the budget; only the fallback and projection cross it.
  const registry = createThreadRegistry({ vimicateDir: root, readCurrent: () => assert.fail('sync'),
    readCurrentAsync: async () => { await new Promise(resolve => setTimeout(resolve, 40)); return { sessionId: id, sessionStartedAtMs: 1000, lifecycleRevision: 'first' }; },
    readCurrentGenerations: async () => ({}) });
  await assert.rejects(registry.read({}, undefined, performance.now() + 20), /read exceeded its deadline/);
  for (const includeThreads of [true, false]) {
    const late = createThreadRegistry({ vimicateDir: root, readCurrent: () => null, readCurrentAsync: async () => null,
      readCurrentGenerations: async () => { await new Promise(resolve => setTimeout(resolve, 40)); return {}; } });
    await assert.rejects(late.read({ includeThreads }, undefined, performance.now() + 20), /read exceeded its deadline/);
  }
});
test('renaming onto a removed same-name label updates the renamed entry, not the tombstone', t => {
  const old = 'agent:main:dashboard:old';
  const tombstone = { threadID: old, parentProjectID: 'notes', label: 'marketing', state: 'removed', order: 1,
    explicitlyCreatedAtSeconds: 50, removedAtSeconds: 100,
    currentBinding: { backend: 'openclaw', stableSessionKey: old, state: 'current', sessionID: 'old-session' },
    bindings: [{ backend: 'openclaw', stableSessionKey: old, state: 'current', sessionID: 'old-session' }] };
  const live = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
  const f = fixture(t, [tombstone, live]);
  f.update('upsert', [{ ...live, label: 'marketing' }]);
  const rows = JSON.parse(f.bytes()).threads;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], tombstone);
  assert.equal(rows[1].threadID, key);
  assert.equal(rows[1].label, 'marketing');
  assert.equal(rows[1].state, 'active');
  assert.equal(rows.filter(row => row.state === 'active' && row.currentBinding?.stableSessionKey === key).length, 1);
  assert.equal(rows[1].removedAtSeconds, undefined);
  assert.equal(rows[1].currentBinding.sessionID, id);
  assert.deepEqual(rows[1].bindings.map(binding => binding.stableSessionKey), [key]);
});
const oldKey = 'agent:main:dashboard:old';
const tombstone = { threadID: oldKey, parentProjectID: 'notes', label: 'marketing', state: 'removed', order: 1,
  explicitlyCreatedAtSeconds: 50, removedAtSeconds: 100,
  currentBinding: { backend: 'openclaw', stableSessionKey: oldKey, state: 'current', sessionID: 'old-session' },
  bindings: [{ backend: 'openclaw', stableSessionKey: oldKey, state: 'current', sessionID: 'old-session' }] };
test('removing a thread past an earlier same-label tombstone removes that thread', t => {
  const live = { ...entry, label: 'marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
  const f = fixture(t, [tombstone, live]);
  f.update('remove', [{ ...live, removedAtSeconds: 300 }]);
  const rows = JSON.parse(f.bytes()).threads;
  assert.deepEqual(rows[0], tombstone);
  assert.equal(rows[1].threadID, key);
  assert.equal(rows[1].state, 'removed');
  assert.equal(rows[1].removedAtSeconds, 300);
});
test('a new thread explicitly recreated under a removed label reuses that row and clears its removal time', t => {
  const f = fixture(t, [tombstone]);
  f.update('upsert', [{ ...entry, label: 'marketing', explicitlyCreatedAtSeconds: 200 }]);
  const rows = JSON.parse(f.bytes()).threads;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].threadID, key);
  assert.equal(rows[0].state, 'active');
  assert.equal(rows[0].removedAtSeconds, undefined);
  assert.equal(rows[0].currentBinding.stableSessionKey, key);
});
test('a rename the app would hide behind a removed same-label row fails without mutation', t => {
  for (const created of [80, undefined]) {
    const live = { ...entry, label: 'notes marketing', order: 2, ...(created ? { explicitlyCreatedAtSeconds: created } : {}) };
    const f = fixture(t, [tombstone, live]), before = f.bytes();
    assert.throws(() => f.update('upsert', [{ ...live, label: 'Marketing ' }]), /belongs to a removed thread/);
    assert.equal(f.bytes(), before);
    f.update('upsert', [{ ...live, label: 'notes marketing' }]);
    assert.equal(JSON.parse(f.bytes()).threads[1].label, 'notes marketing');
  }
});
test('an upsert can never leave two active rows bound to one session', t => {
  const live = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
  const f = fixture(t, [tombstone, live]), before = f.bytes();
  assert.throws(() => f.update('upsert', [{ ...live, threadID: oldKey, label: 'marketing' }]), /already owns this OpenClaw session/);
  assert.equal(f.bytes(), before);
});
test('the hidden-label refusal covers boundaries, revival and unchanged rows', t => {
  const at100 = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 100 };
  const f = fixture(t, [tombstone, at100]), before = f.bytes();
  assert.throws(() => f.update('upsert', [{ ...at100, label: 'marketing' }]), /belongs to a removed thread/);
  assert.equal(f.bytes(), before);
  const hidden = { ...entry, label: 'Marketing', order: 2, explicitlyCreatedAtSeconds: 80 };
  const g = fixture(t, [tombstone, hidden]);
  assert.equal(g.update('upsert', [{ ...hidden, label: 'marketing  ' }]).outcome, 'updated');
  const newer = { ...tombstone, threadID: 'agent:main:dashboard:older', removedAtSeconds: 300,
    currentBinding: { ...tombstone.currentBinding, stableSessionKey: 'agent:main:dashboard:older' }, bindings: [] };
  const h = fixture(t, [tombstone, newer]), prior = h.bytes();
  assert.throws(() => h.update('upsert', [{ ...entry, label: 'marketing', explicitlyCreatedAtSeconds: 200 }]), /belongs to a removed thread/);
  assert.equal(h.bytes(), prior);
  h.update('upsert', [{ ...entry, label: 'marketing', explicitlyCreatedAtSeconds: 400 }]);
  const rows = JSON.parse(h.bytes()).threads;
  assert.equal(rows.filter(row => row.state === 'active').length, 1);
  assert.deepEqual(rows[1], newer);
});
// A removed row can still list a session in its history, or name it outright when a
// registry was edited by hand. The row that currently owns the session must be the one written.
const historical = { ...tombstone, bindings: [{ backend: 'openclaw', stableSessionKey: key, state: 'superseded', sessionID: 'earlier' }, ...tombstone.bindings] };
const exactTombstone = { ...tombstone, threadID: key, label: 'earlier name',
  currentBinding: { ...tombstone.currentBinding, stableSessionKey: key }, bindings: [{ ...tombstone.bindings[0], stableSessionKey: key }] };
test('an upsert reaches the active owner past an earlier removed row holding the same session', t => {
  for (const earlier of [historical, exactTombstone]) {
    const live = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
    const f = fixture(t, [earlier, live]);
    assert.equal(f.update('upsert', [{ ...live, label: 'renamed' }]).outcome, 'updated');
    const rows = JSON.parse(f.bytes()).threads;
    assert.deepEqual(rows[0], earlier);
    assert.equal(rows[1].label, 'renamed');
    assert.equal(rows[1].state, 'active');
    assert.equal(rows.filter(row => row.state === 'active').length, 1);
  }
});
test('a removal reaches the active owner past an earlier removed row holding the same session', t => {
  for (const earlier of [historical, exactTombstone]) {
    const live = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
    const f = fixture(t, [earlier, live]);
    f.update('remove', [{ ...live, removedAtSeconds: 300 }]);
    const rows = JSON.parse(f.bytes()).threads;
    assert.deepEqual(rows[0], earlier);
    assert.equal(rows[1].state, 'removed');
    assert.equal(rows[1].removedAtSeconds, 300);
    assert.equal(rows[1].label, 'notes marketing');
  }
});
test('the thread ID names the row whatever the row order, so a borrowed ID still cannot split a session', t => {
  const live = { ...entry, label: 'notes marketing', order: 2, explicitlyCreatedAtSeconds: 200 };
  for (const rows of [[tombstone, live], [live, tombstone]]) {
    const f = fixture(t, rows), before = f.bytes();
    assert.throws(() => f.update('upsert', [{ ...live, threadID: oldKey, label: 'marketing' }]), /already owns this OpenClaw session/);
    assert.equal(f.bytes(), before);
  }
});
test('a registry that already holds two active owners of one session refuses further writes to it', t => {
  const first = { ...entry, label: 'marketing', order: 1 }, second = { ...entry, label: 'notes marketing', order: 2 };
  const f = fixture(t, [first, second]), before = f.bytes();
  assert.throws(() => f.update('upsert', [{ ...second, label: 'renamed' }]), /already owns this OpenClaw session/);
  assert.equal(f.bytes(), before);
  f.update('remove', [{ ...second, removedAtSeconds: 300 }]);
  assert.deepEqual(JSON.parse(f.bytes()).threads.map(row => row.state), ['removed', 'active']);
});
test('a removed row that owns the session outranks an active row that only lists it in its history', t => {
  const other = 'agent:main:dashboard:other';
  const lister = { ...entry, threadID: other, label: 'other', order: 1,
    currentBinding: { ...entry.currentBinding, stableSessionKey: other },
    bindings: [{ ...entry.currentBinding, state: 'superseded' }, { ...entry.currentBinding, stableSessionKey: other }] };
  const owner = { ...exactTombstone, threadID: 'durable-owner', order: 2 };
  const f = fixture(t, [lister, owner]);
  f.update('upsert', [{ ...entry, label: 'back again', explicitlyCreatedAtSeconds: 200 }]);
  const rows = JSON.parse(f.bytes()).threads;
  assert.deepEqual(rows[0], lister);
  assert.equal(rows[1].state, 'active');
  assert.equal(rows[1].label, 'back again');
  assert.equal(rows[1].currentBinding.stableSessionKey, key);
});
test('one removal naming every active owner of a session closes them all', t => {
  const first = { ...entry, label: 'marketing', order: 1 }, second = { ...entry, label: 'notes marketing', order: 2 };
  const copy = { ...entry, threadID: 'durable-copy', label: 'copy', order: 3 };
  const f = fixture(t, [first, second, copy]);
  f.update('remove', [second, first, copy].map(row => ({ ...row, removedAtSeconds: 300 })));
  const rows = JSON.parse(f.bytes()).threads;
  assert.deepEqual(rows.map(row => [row.label, row.state, row.removedAtSeconds]),
    [['notes marketing', 'removed', 300], ['marketing', 'removed', 300], ['copy', 'removed', 300]]);
});

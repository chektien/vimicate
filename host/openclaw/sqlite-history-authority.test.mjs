import assert from 'node:assert/strict';
import test from 'node:test';
import { createSqliteHistoryAuthority } from './sqlite-history-authority.mjs';
import { archiveRecordsDigest } from './session-archive-verification.mjs';

const key = 'agent:main:fixture';
const id = '00000000-0000-4000-a000-000000000127';
const events = [{ type: 'session', id }, { type: 'message', id: 'one', message: { role: 'assistant', content: 'body' } }];
const archive = { sessionId: id, records: 2, importedBytes: JSON.stringify(events).length, importedDigest: archiveRecordsDigest(events) };
function fixture(overrides = {}) {
  const calls = [];
  const native = {
    current: scope => { calls.push(scope); return { sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life', privateField: 'omit' }; },
    owner: () => key,
    stats: () => ({ eventCount: 2, maxSeq: 1, sizeBytes: JSON.stringify(events).length }),
    revision: () => ({ generation: 'rewrite-1', maxSeq: 1 }),
    events: () => events.map((event, seq) => ({ seq, event })),
    ...overrides,
  };
  return { owner: createSqliteHistoryAuthority({ stateDir: '/stage/state', env: {}, native }), calls };
}
test('reads only explicit SQLite scope with readOnly and verifies imported content digest', async () => {
  const { owner, calls } = fixture();
  assert.deepEqual(owner.readCurrent(key), { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: 'life' });
  assert.equal(calls[0].readOnly, true);
  assert.equal(calls[0].storePath, '/stage/state/agents/main/sessions/sessions.json');
  const stamp = await owner.verifyArchive({ stableSessionKey: key, archive });
  assert.match(stamp, /^[0-9a-f]{64}$/);
  assert.equal(stamp, owner.readArchiveRevision({ stableSessionKey: key, sessionId: id }));
});
test('rejects unchanged-size corruption, missing records, foreign scope and oversize before materializing', async () => {
  const corrupt = structuredClone(events); corrupt[1].message.content = 'evil';
  for (const native of [{ events: () => corrupt.map((event, seq) => ({ seq, event })) },
    { events: () => [] }, { owner: () => 'agent:main:foreign' },
    { stats: () => ({ eventCount: 999999, maxSeq: 999999, sizeBytes: 1 }), events: () => { assert.fail('must not read'); } },
    { stats: () => ({ eventCount: 2, maxSeq: 2, sizeBytes: 33554433 }), events: () => { assert.fail('must not read'); } }]) {
    await assert.rejects(fixture(native).owner.verifyArchive({ stableSessionKey: key, archive }));
  }
});
test('checks watermark after verification and never accepts a rewritten import', async () => {
  let read = 0;
  await assert.rejects(fixture({ revision: () => ({ generation: `rewrite-${++read}`, maxSeq: 1 }) })
    .owner.verifyArchive({ stableSessionKey: key, archive }), /changed during verification/);
});
test('official legacy import may lack lifecycleRevision until its first native mutation', () => {
  const { owner } = fixture({ current: () => ({ sessionId: id, sessionStartedAt: 100 }) });
  assert.deepEqual(owner.readCurrent(key), { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: null });
});
test('configured current census is read-only, bounded and scoped, including root projects', async () => {
  const { owner } = fixture({ list: scope => {
    assert.equal(scope.readOnly, true); assert.equal(scope.agentId, 'main'); return [{ sessionKey: key, entry: { sessionId: id, sessionStartedAt: 100 } }];
  } });
  assert.deepEqual(await owner.readCurrentGenerations(['main']), { [key]: owner.readCurrent(key) });
  await assert.rejects(owner.readCurrentGenerations(['../main']), /invalid configured/);
  await assert.rejects(fixture({ list: () => [{ sessionKey: 'agent:other:foreign' }] }).owner.readCurrentGenerations(['main']), /scope/);
  await assert.rejects(fixture({ list: () => Array(4097).fill({ sessionKey: key }) }).owner.readCurrentGenerations(['main']), /bound/);
  assert.deepEqual(await fixture({ list: () => [{ sessionKey: key, entry: { updatedAt: 100 } }] }).owner.readCurrentGenerations(['main']), {});
  assert.deepEqual(await fixture({ list: () => [{ sessionKey: key,
    entry: { sessionId: 'old-explicit-smoke-test', sessionStartedAt: 100 } }] }).owner.readCurrentGenerations(['main']), {});
});
test('rejects absent scope, escaped agents, cancellation and missing lifecycle metadata', async () => {
  const { owner } = fixture();
  for (const bad of [undefined, 'agent:../main:fixture', 'agent:main:fixture\n', 'agent:main:' ]) {
    assert.throws(() => owner.readCurrent(bad));
  }
  assert.throws(() => fixture({ current: () => ({ sessionId: id, updatedAt: 100 }) }).owner.readCurrent(key));
  assert.throws(() => fixture({ owner: () => 'agent:main:other' }).owner.readCurrent(key), /another route/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(owner.verifyArchive({ stableSessionKey: key, archive, signal: controller.signal }));
});
test('a census yields between reads and stops when its owner aborts', async () => {
  const controller = new AbortController();
  const entry = { sessionId: id, sessionStartedAt: 100 };
  let reads = 0;
  const { owner } = fixture({
    list: () => Array.from({ length: 80 }, (_, i) => ({ sessionKey: `${key}-${i}`, entry })),
    current: () => {
      if (++reads === 1) setImmediate(() => controller.abort());
      return entry;
    },
    owner: scope => scope.sessionKey,
  });
  await assert.rejects(owner.readCurrentGenerations(['main'], controller.signal), { name: 'AbortError' });
  assert.ok(reads > 0 && reads < 80, `aborted after ${reads} reads`);
});
const fresh = '00000000-0000-4000-a000-000000000128';
const asyncFixture = (overrides = {}) => fixture({
  list: () => assert.fail('synchronous list must not run'), current: () => assert.fail('synchronous entry read must not run'),
  owner: () => assert.fail('synchronous owner read must not run'),
  listAsync: async () => [{ sessionKey: key, entry: { sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life' } }],
  currentAsync: async () => ({ sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life' }),
  ownerAsync: async target => target.sessionKey,
  ...overrides,
});

test('the census reads through async worker ports and never calls the synchronous readers', async () => {
  const scopes = [];
  const { owner } = asyncFixture({ listAsync: async scope => { scopes.push(scope); return [{ sessionKey: key, entry: { sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life' } }, { sessionKey: `${key}-legacy`, entry: { updatedAt: 1 } }]; } });
  assert.deepEqual(await owner.readCurrentGenerations(['main']), { [key]: { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: 'life' } });
  assert.equal(scopes[0].storePath, '/stage/state/agents/main/sessions/sessions.json');
  // A confirmed generation owned by another route is still fatal.
  await assert.rejects(asyncFixture({ ownerAsync: async () => 'agent:main:other' }).owner.readCurrentGenerations(['main']), /another route/);
  await assert.rejects(asyncFixture({ listAsync: async () => [{ sessionKey: key, entry: { sessionId: id, sessionStartedAt: 100, lifecycleRevision: '' } }] }).owner.readCurrentGenerations(['main']), /lifecycle metadata/);
});

test('a changed or owner-missed row is re-read exactly, so root projects keep a fresh generation', async () => {
  const base = { sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life' };
  const replaced = { sessionId: fresh, sessionStartedAt: 200, lifecycleRevision: 'new' };
  for (const [second, exact, expected] of [
    [[{ sessionKey: key, entry: replaced }], replaced, { [key]: { sessionId: fresh, sessionStartedAtMs: 200, lifecycleRevision: 'new' } }],
    [[], undefined, {}],
    [[{ sessionKey: key, entry: { ...base, lifecycleRevision: 'life-2' } }], { ...base, lifecycleRevision: 'life-2' }, { [key]: { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: 'life-2' } }]]) {
    let lists = 0;
    const { owner } = asyncFixture({ listAsync: async () => (lists++ ? second : [{ sessionKey: key, entry: base }]), currentAsync: async () => exact });
    assert.deepEqual(await owner.readCurrentGenerations(['main']), expected);
  }
  // An owner miss on the listed generation defers to the exact read, which settles on the replacement.
  let lists = 0;
  const { owner } = asyncFixture({ listAsync: async () => { lists++; return [{ sessionKey: key, entry: base }]; },
    currentAsync: async () => replaced, ownerAsync: async target => (target.sessionId === fresh ? key : 'agent:main:other') });
  assert.deepEqual(await owner.readCurrentGenerations(['main']), { [key]: { sessionId: fresh, sessionStartedAtMs: 200, lifecycleRevision: 'new' } });
  let steadyLists = 0;
  const steady = asyncFixture({ listAsync: async () => { steadyLists++; return [{ sessionKey: key, entry: base }]; }, currentAsync: async () => assert.fail('no per-row entry read') });
  assert.deepEqual(await steady.owner.readCurrentGenerations(['main']), { [key]: { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: 'life' } });
  assert.equal(steadyLists, 2);
});

test('the census stops scheduling reads at its deadline and on abort', async () => {
  const entry = { sessionId: id, sessionStartedAt: 100 };
  let reads = 0;
  await assert.rejects(asyncFixture({ listAsync: async () => Array.from({ length: 40 }, (_, i) => ({ sessionKey: `${key}-${i}`, entry })),
    ownerAsync: async target => { reads++; await new Promise(resolve => setTimeout(resolve, 20)); return target.sessionKey; } })
    .owner.readCurrentGenerations(['main'], undefined, performance.now() + 50), /deadline/);
  assert.ok(reads > 0 && reads < 10, `stopped after ${reads} reads`);
  const controller = new AbortController();
  reads = 0;
  await assert.rejects(asyncFixture({ listAsync: async () => Array.from({ length: 40 }, (_, i) => ({ sessionKey: `${key}-${i}`, entry })),
    ownerAsync: async target => { if (++reads === 3) controller.abort(); return target.sessionKey; } })
    .owner.readCurrentGenerations(['main'], controller.signal), { name: 'AbortError' });
  assert.equal(reads, 3);
});

test('the exact async read checks ownership of the freshly read generation', async () => {
  const { owner } = asyncFixture({ currentAsync: async () => ({ sessionId: fresh, sessionStartedAt: 200 }), ownerAsync: async target => target.sessionId === fresh ? key : 'agent:main:other' });
  assert.deepEqual(await owner.readCurrentAsync(key), { sessionId: fresh, sessionStartedAtMs: 200, lifecycleRevision: null });
  assert.equal(await asyncFixture({ currentAsync: async () => undefined }).owner.readCurrentAsync(key), null);
});

test('a reset during the ownership lookup is caught by the confirming read', async () => {
  let reads = 0;
  const rows = [{ sessionId: id, sessionStartedAt: 100 }, { sessionId: fresh, sessionStartedAt: 200 }, { sessionId: fresh, sessionStartedAt: 200 }, { sessionId: fresh, sessionStartedAt: 200 }];
  const { owner } = asyncFixture({ currentAsync: async () => rows[Math.min(reads++, rows.length - 1)] });
  // First attempt sees the old id, then a reset; the retry settles on the fresh generation.
  assert.deepEqual(await owner.readCurrentAsync(key), { sessionId: fresh, sessionStartedAtMs: 200, lifecycleRevision: null });
  let flips = 0;
  await assert.rejects(asyncFixture({ currentAsync: async () => ({ sessionId: flips++ % 2 ? fresh : id, sessionStartedAt: 100 }) }).owner.readCurrentAsync(key), /changed during the read/);
});

test('a slow SDK call rejects at the deadline, and the next read waits for it instead of stacking', async () => {
  let release, calls = 0;
  const slow = new Promise(resolve => { release = resolve; });
  const { owner } = asyncFixture({ currentAsync: async () => { calls++; await slow; return { sessionId: id, sessionStartedAt: 100 }; } });
  const started = performance.now();
  await assert.rejects(owner.readCurrentAsync(key, undefined, performance.now() + 30), /deadline/);
  assert.ok(performance.now() - started < 200, 'rejected at the deadline, not after the worker call');
  // A census started while that worker call is outstanding waits for it within its own deadline.
  await assert.rejects(owner.readCurrentGenerations(['main'], undefined, performance.now() + 30), /deadline/);
  assert.equal(calls, 1, 'no further worker call was started');
  release();
  const controller = new AbortController(); controller.abort();
  await assert.rejects(asyncFixture({ currentAsync: async () => assert.fail('must not start') }).owner.readCurrentAsync(key, controller.signal), { name: 'AbortError' });
});

test('a root created or first given an epoch between the lists is read exactly', async () => {
  const root = 'agent:main:direct:root';
  for (const firstRow of [[], [{ sessionKey: root, entry: { updatedAt: 1 } }]]) {
    let lists = 0;
    const { owner } = asyncFixture({ listAsync: async () => (lists++ ? [{ sessionKey: root, entry: { sessionId: fresh, sessionStartedAt: 200 } }] : firstRow),
      currentAsync: async () => ({ sessionId: fresh, sessionStartedAt: 200 }) });
    assert.deepEqual(await owner.readCurrentGenerations(['main']), { [root]: { sessionId: fresh, sessionStartedAtMs: 200, lifecycleRevision: null } });
  }
});

test('a row that loses its epoch during confirmation is dropped without failing the census', async () => {
  const root = 'agent:main:direct:root';
  const base = { sessionId: id, sessionStartedAt: 100 };
  let lists = 0;
  const { owner } = asyncFixture({
    listAsync: async () => (lists++ ? [{ sessionKey: key, entry: { updatedAt: 5 } }, { sessionKey: root, entry: base }] : [{ sessionKey: key, entry: base }, { sessionKey: root, entry: base }]),
    currentAsync: async ({ sessionKey }) => (sessionKey === key ? { updatedAt: 5 } : base),
  });
  assert.deepEqual(await owner.readCurrentGenerations(['main']), { [root]: { sessionId: id, sessionStartedAtMs: 100, lifecycleRevision: null } });
});

test('concurrent censuses wait for every outstanding worker call', async () => {
  let release, calls = 0;
  const slow = new Promise(resolve => { release = resolve; });
  const entry = { sessionId: id, sessionStartedAt: 100 };
  const { owner } = asyncFixture({ listAsync: async () => { calls++; await slow; return [{ sessionKey: key, entry }]; } });
  const results = await Promise.allSettled([
    owner.readCurrentGenerations(['main'], undefined, performance.now() + 20),
    owner.readCurrentGenerations(['main'], undefined, performance.now() + 20),
  ]);
  for (const result of results) assert.match(String(result.reason?.message), /deadline/);
  assert.equal(calls, 1, 'the concurrent census started no worker call while the first was outstanding');
  release();
  const after = await owner.readCurrentGenerations(['main']);
  assert.deepEqual(Object.keys(after), [key]);
  assert.equal(calls, 3, 'after the stalled call settled, the next census listed twice');
});

test('an aborted signal starts no worker call even through the census', async () => {
  const controller = new AbortController(); controller.abort();
  let calls = 0;
  const { owner } = asyncFixture({ listAsync: async () => { calls++; return []; }, currentAsync: async () => { calls++; return null; } });
  await assert.rejects(owner.readCurrentAsync(key, controller.signal), { name: 'AbortError' });
  await assert.rejects(owner.readCurrentGenerations(['main'], controller.signal), { name: 'AbortError' });
  assert.equal(calls, 0);
});

test('warm-up starts each census port once, concurrently, without blocking a census', async () => {
  const started = [];
  const stalled = new Promise(() => {});
  const { owner } = asyncFixture({
    listAsync: async () => { started.push('list'); return [{ sessionKey: key, entry: { sessionId: id, sessionStartedAt: 100 } }]; },
    currentAsync: async ({ sessionKey }) => { started.push('current'); if (sessionKey.endsWith('vimicate-warm')) await stalled; return null; },
    ownerAsync: async target => { started.push('owner'); return target.sessionKey; } });
  owner.warm(['main', '../escape']);
  assert.deepEqual([...started].sort(), ['current', 'list', 'owner']);
  // The stalled entry probe does not hold the census back.
  assert.deepEqual(Object.keys(await owner.readCurrentGenerations(['main'], undefined, performance.now() + 1000)), [key]);
});

// 12.3 stores transcript account provenance on the entry as the private `cliHistoryBoundary`, beside the CLI
// session bindings. Generations, the census and billing read named fields only, so every boundary state,
// including one naming another generation, leaves the result unchanged and is never echoed.
test('entries carrying a CLI history boundary read like any other and never echo it', async () => {
  const { createSessionBillingReader } = await import('./session-billing.mjs');
  const fingerprint = 'c1'.repeat(32);
  const boundaries = [{ version: 1, sessionId: id, state: 'known', authFingerprint: fingerprint },
    { version: 1, sessionId: id, state: 'unknown' }, { version: 1, sessionId: id, state: 'mixed' },
    { version: 1, sessionId: fresh, state: 'known', authFingerprint: fingerprint }];
  const base = { sessionId: id, sessionStartedAt: 100, lifecycleRevision: 'life', authProfileOverride: 'anthropic:beta', authProfileOverrideSource: 'user' };
  const read = async entry => {
    const sync = fixture({ current: () => entry, list: () => [{ sessionKey: key, entry }] }).owner;
    const worker = asyncFixture({ listAsync: async () => [{ sessionKey: key, entry }], currentAsync: async () => entry }).owner;
    let billed;
    await createSessionBillingReader({ describe: async ({ params, respond }) => respond(true, { session: { key: params.key, sessionId: id } }),
      getSessionEntry: async () => entry })({ params: { routes: [key] }, respond: (...reply) => { billed = reply; } });
    return { current: sync.readCurrent(key), census: await sync.readCurrentGenerations(['main']), worker: await worker.readCurrentGenerations(['main']), billed };
  };
  const plain = await read(base);
  assert.deepEqual(plain.billed[1].sessions, [{ sessionKey: key, found: true, sessionId: id, authProfileId: 'anthropic:beta', authProfileSource: 'user' }]);
  for (const cliHistoryBoundary of boundaries) {
    const carried = await read({ ...base, cliHistoryBoundary, cliSessionBindings: { 'claude-cli': { sessionId: 'cli-1', authFingerprint: fingerprint } },
      cliSessionIds: { 'claude-cli': 'cli-1' }, claudeCliSessionId: 'cli-1' });
    assert.deepEqual(carried, plain, cliHistoryBoundary.state);
    assert.doesNotMatch(JSON.stringify(carried), new RegExp(`${fingerprint}|cliHistoryBoundary|cli-1`, 'u'));
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DISPATCH_BACKFILL_CLOSURE_PINS } from './runtime-reach-november7-backfill.mjs';
import { registerSessionBilling } from './session-billing.mjs';
import { DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';
import { registerSessionRunTruth } from './session-run-truth.mjs';
import { SQLITE_WORKER_PINS_A } from './worker-bundle-november7-sqlite-a.mjs';
import { SQLITE_WORKER_PINS_B } from './worker-bundle-november7-sqlite-b.mjs';

// The row backfill that a run truth or billing read of an unloaded session schedules. Opt in as in runtime-20261107-profile.
const supplied = process.env.OPENCLAW_PROFILE_BYTES;
const root = supplied && JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === '2026.11.7' ? supplied : undefined;
const { pins } = DISPATCH_PROFILES['2026.11.7'];
const ADDED = Object.keys({ ...DISPATCH_BACKFILL_CLOSURE_PINS, ...SQLITE_WORKER_PINS_A, ...SQLITE_WORKER_PINS_B }).sort();

test('every module a fresh backfill worker evaluates is pinned by the dispatch loader', { skip: !root }, async () => {
  const seen = new Set(), queue = ['infra/sqlite-store.worker.js', 'state/openclaw-agent-execution.worker.js', 'session-row-transcript-backfill.worker-Lgqkh6rX.mjs'];
  while (queue.length) {
    const name = queue.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const source = await fs.readFile(path.join(root, 'dist', name), 'utf8');
    for (const [, specifier] of source.matchAll(/(?:^|[;\n}])\s*(?:import|export)\s*(?:[^'"`;()]*?from\s*)?["'](\.{1,2}\/[^"']+)["']/g)) queue.push(path.posix.join(path.posix.dirname(name), specifier));
  }
  assert.equal(seen.size, 619);
  assert.deepEqual([...seen].filter(name => !Object.hasOwn(pins, name)), []);
  for (const name of ['session-transcript-read-bytes-ydKFlbIA.mjs', 'zstd-codec-DyrkXXaa.mjs', 'transcript-payload-B_ce92u8.mjs', 'session-transcript-cold-error-zvtkWn39.mjs']) assert.ok(Object.hasOwn(pins, name), name);
  assert.deepEqual(ADDED.filter(name => Array.isArray(pins[name])), [], 'the core composition edits none of them');
});

test('drift in any added backfill file refuses run truth and billing', { skip: !root, timeout: 900_000 }, async t => {
  assert.deepEqual([Object.keys(DISPATCH_BACKFILL_CLOSURE_PINS).length, ADDED.length], [15, 402]);
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-117-backfill-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.7' }));
  for (const name of new Set([...Object.keys(pins), ...ADDED])) {
    await fs.mkdir(path.dirname(path.join(fixture, 'dist', name)), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), path.join(fixture, 'dist', name));
  }
  const missed = [];
  for (const name of ADDED) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target), flipped = Buffer.from(bytes);
    flipped[Math.floor(flipped.length / 2)] ^= 1;
    await fs.writeFile(target, flipped);
    const methods = new Map();
    const api = { registerGatewayMethod: (method, handler) => methods.set(method, handler),
      runtime: { agent: { session: { getSessionEntryAsync: async () => { throw new Error('billing read an entry'); } } } } };
    registerSessionBilling(api, { packageRoot: fixture });
    registerSessionRunTruth(api, { packageRoot: fixture });
    for (const [method, params] of [['vimicate.billing.read', { routes: ['agent:main:x'] }], ['vimicate.runs.read', { sessionKey: 'agent:main:x' }]]) {
      let reply;
      await methods.get(method)({ params, respond: (...args) => { reply = args; } });
      if (reply[0] !== false || reply[2].code !== 'UNAVAILABLE' || reply[2].message !== `Active-run identity runtime integrity mismatch: ${name}`) missed.push(`${method} ${name}`);
    }
    await fs.writeFile(target, bytes);
  }
  assert.deepEqual(missed, []);
});

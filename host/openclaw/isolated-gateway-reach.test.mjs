import assert from 'node:assert/strict';
import test from 'node:test';
import { poolTotals, workerReach } from './test-support/isolated-gateway/reach.mjs';

const URL = 'config/sessions/session-transcript.worker.js';
const FILE = 'session-transcript-kernel.mjs';
/** One sample's worker coverage: one pool entry per instance, each `{ file: { name: count } }`. */
const pool = (...counts) => ({ [URL]: counts.map(count => (count === undefined ? {} : { [FILE]: { read: count } })) });
const repeat = (count, sample) => Array.from({ length: count }, () => sample);

test('worker calls are summed per URL over the pool within one sample', () => {
  assert.deepEqual(poolTotals(pool(2, 3, undefined)), { [URL]: { [FILE]: { read: 5 } } });
  assert.deepEqual(poolTotals({}), {});
});

test('an increase split across pool workers counts against the per-sample baseline', () => {
  // No-op: one instance calls read twice. RPC: two instances call it twice each. Compared per
  // instance, neither exceeds the baseline of two. Summed per sample, four exceeds two.
  const reach = workerReach(repeat(8, pool(2, undefined)), repeat(8, pool(2, 2)));
  assert.deepEqual(Object.keys(reach), [URL]);
  assert.deepEqual([...reach[URL]], [`${FILE} read`]);
});

test('work spread over the pool in the no-op baseline is not an RPC increase', () => {
  // No-op: two instances call read once each (two in total). RPC: one instance calls it twice.
  assert.deepEqual(workerReach(repeat(8, pool(1, 1)), repeat(8, pool(2, undefined))), {});
});

test('a worker function counts only when it is above the baseline in every sample', () => {
  const samples = [...repeat(7, pool(3, 1)), pool(2, undefined)];
  assert.deepEqual(workerReach(repeat(8, pool(2, undefined)), samples), {});
  // The baseline is the lower median of the no-op samples, so two noisy no-ops do not hide the read.
  const noops = [...repeat(6, pool(1)), pool(9), pool(9)];
  assert.deepEqual([...workerReach(noops, repeat(8, pool(1, 1)))[URL]], [`${FILE} read`]);
});

test('a worker URL first seen after the first sample counts nothing', () => {
  assert.deepEqual(workerReach(repeat(8, {}), [{}, ...repeat(7, pool(4))]), {});
});

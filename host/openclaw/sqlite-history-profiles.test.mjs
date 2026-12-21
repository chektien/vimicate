import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';

const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value;

test('profile partitioning preserves every audited fingerprint, binding and runtime identity', () => {
  // Captured from the complete audited pre-split data. Any future profile audit
  // must intentionally update this digest, not silently alter old accepted pins.
  assert.deepEqual(Object.keys(PROFILES), [
    '2026.8.1', '2026.9.1', '2026.9.2', '2026.9.4', '2026.9.5', '2026.9.6',
    '2026.9.7', '2026.9.8', '2026.9.9', '2026.10.2', '2026.10.4', '2026.10.5',
    '2026.10.6', '2026.10.7', '2026.10.8', '2026.10.10', '2026.11.1', '2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15',
  ]);
  const accepted = Object.fromEntries(Object.entries(PROFILES).filter(([runtime]) => !['2026.11.3', '2026.11.4', '2026.11.6', '2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(runtime)));
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(accepted))).digest('hex'),
    '8e587ee226829fbd2cf8fa8822bc88545dd548e7fe774b94d703cd8780f2e157');
  // Audited 2026.11.3 owners, added without altering the accepted pins above.
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(PROFILES['2026.11.3']))).digest('hex'),
    '9352c165651eca4a7e8e8ec7f5bfd493528f4e636791b1581a1e6148cd842df1');
  // 11.4 adds exact stock and final composed Claude history owner outputs.
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(PROFILES['2026.11.4']))).digest('hex'),
    '7569e18dd13ff4d5c966fcd9a5b24bc96a4fbd07a2f50db6910d2efca9916503');
  // 11.6 pins main-thread and transcript-worker owners; it loads only the bound modules.
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(PROFILES['2026.11.6']))).digest('hex'),
    'f3558a95c7ff55fb1fe6b7dfcc387ac1025d3819269c785f43dfa8cb2444013d');
  // 11.7 keeps the 11.6 layout and adds the read-path owners that release changed.
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(PROFILES['2026.11.7']))).digest('hex'),
    'beb9d5ce074351e1e3473570c0845f2a581673e1119b70675d1e2526e37b964a');
  // Dispatch pins are admitted the same way. 11.6 keeps exactly what it was audited with.
  assert.deepEqual(Object.keys(DISPATCH_PROFILES), ['2026.11.6', '2026.11.7', '2026.11.11', '2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(DISPATCH_PROFILES['2026.11.6']))).digest('hex'),
    'cbda6a4fa605f0092a6e4dea68631d3de31cc973b62aa99c0fc93ae89185afa0');
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(canonical(DISPATCH_PROFILES['2026.11.7']))).digest('hex'),
    '3ae4d03ac163918b94d2cfb20f3d5c90fb57e4daa4d7b47a937f79276c934798');
});

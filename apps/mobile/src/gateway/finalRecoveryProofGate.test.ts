import { expect, it, vi } from 'vitest';
import { FinalRecoveryProofGate } from './finalRecoveryProofGate';
import { HistoryProofReader, PROOF_BRIEF_WAIT_MS } from './historyProof';
import { PendingFinalTrails, MAX_TRAIL_PAGES } from './pendingFinalTrail';
import type { PendingFinalAnswer } from './pendingFinalAnswerRegistry';

const KEY = 'agent:main:notes';
const proof = (n: number) => ({ sessionId: 'id-notes', proof: n.toString(16).padStart(64, '0') });
const run = (runId: string, extra: Partial<PendingFinalAnswer> = {}) => ({ sessionKey: KEY, runId, registeredAtMs: 1, ...extra }) as PendingFinalAnswer;

it('skips only after a complete check of the same scope and an equal proof for the same generation', () => {
  const gate = new FinalRecoveryProofGate(new HistoryProofReader(() => undefined), KEY, () => 'id-notes');
  const scope = FinalRecoveryProofGate.scope(true, [run('a')], ['a']);
  expect(gate.unchanged(proof(1), scope)).toBe(false);
  gate.settle(proof(1), scope, true);
  expect(gate.unchanged(proof(1), scope)).toBe(true);
  expect(gate.unchanged(proof(2), scope)).toBe(false);
  expect(gate.unchanged(undefined, scope)).toBe(false);
  // The fast ladder read only the newest window, so the first steady check (anchored trails) reads.
  expect(gate.unchanged(proof(1), FinalRecoveryProofGate.scope(false, [run('a')], ['a']))).toBe(false);
  // A newly placed trail, a joined obligation or a changed flag has not been read yet.
  expect(gate.unchanged(proof(1), FinalRecoveryProofGate.scope(true, [run('a')], ['a', 'b']))).toBe(false);
  expect(gate.unchanged(proof(1), FinalRecoveryProofGate.scope(true, [run('a'), run('b')], ['a']))).toBe(false);
  expect(gate.unchanged(proof(1), FinalRecoveryProofGate.scope(true, [run('a', { exhausted: true })], ['a']))).toBe(false);
  // An incomplete check or a proof of another generation records nothing.
  gate.settle(proof(1), scope, false);
  expect(gate.unchanged(proof(1), scope)).toBe(false);
  gate.settle({ ...proof(1), sessionId: 'other' }, scope, true);
  expect(gate.unchanged({ ...proof(1), sessionId: 'other' }, scope)).toBe(false);
  // The scope does not depend on obligation order.
  expect(FinalRecoveryProofGate.scope(true, [run('a'), run('b')], ['b', 'a'])).toBe(FinalRecoveryProofGate.scope(true, [run('b'), run('a')], ['a', 'b']));
});

it('reports a check incomplete when a trail read failed or stopped at its page cap', async () => {
  const page = (id: string, newerCursor?: string) => ({ sessionKey: KEY, sessionId: 'id-notes', messages: [{ role: 'toolResult', content: 'x', __openclaw: { id } }], ...(newerCursor ? { newerCursor } : {}) });
  let n = 0;
  const endless = { decorateMessages: (rows: unknown) => rows, anchoredHistory: vi.fn(async (_key: string, read: { messageId?: string }) => {
    n += 1; return { ...page(read.messageId ?? `p${n}`, `c${n}`), messages: [{ role: 'user', content: 'go', __openclaw: { id: read.messageId ?? `p${n}` } }] };
  }) };
  const trails = new PendingFinalTrails(KEY);
  const pending = [run('a', { promptMessageId: 'prompt' })];
  const capped = await trails.read(endless as never, pending, () => true);
  expect(endless.anchoredHistory).toHaveBeenCalledTimes(MAX_TRAIL_PAGES);
  expect(capped?.complete).toBe(false);
  const ended = { decorateMessages: (rows: unknown) => rows, anchoredHistory: vi.fn(async () => page('end')) };
  expect((await new PendingFinalTrails(KEY).read(ended as never, [run('a', { promptMessageId: 'end' })], () => true))?.complete).toBe(true);
  const failing = { decorateMessages: (rows: unknown) => rows, anchoredHistory: vi.fn(async () => { throw new Error('offline'); }) };
  expect((await new PendingFinalTrails(KEY).read(failing as never, pending, () => true))?.complete).toBe(false);
});

it('asks nothing while the run is known active, and waits briefly unless the check could skip', async () => {
  vi.useFakeTimers();
  try {
    let answer = true;
    const request = vi.fn(() => answer ? Promise.resolve({ schemaVersion: 1, sessions: [{ sessionKey: KEY, ...proof(1) }] }) : new Promise(() => undefined));
    const reader = new HistoryProofReader(() => ({ status: 'connected', connectionRevision: 1, request }));
    let running = true;
    const gate = new FinalRecoveryProofGate(reader, KEY, () => 'id-notes', () => running);
    const scope = FinalRecoveryProofGate.scope(true, [run('a')], ['a']);
    expect(await gate.before(scope, true)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
    running = false;
    // Nothing recorded: a hung method holds the check only briefly.
    answer = false;
    const brief = gate.before(scope, true);
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS);
    expect(await brief).toBeUndefined();
    answer = true;
    expect(await gate.before(scope, true)).toEqual(proof(1));
    gate.settle(proof(1), scope, true);
    // Recorded for this scope: the check could skip, so it waits up to the proof timeout. A silent run without its look cannot skip.
    answer = false;
    let settled = false;
    const full = gate.before(scope, true).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS);
    expect(settled).toBe(false);
    const unlooked = gate.before(scope, false);
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS);
    expect(await unlooked).toBeUndefined();
    expect(settled).toBe(false);
    void full;
  } finally { vi.useRealTimers(); }
});

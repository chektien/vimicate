import { expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { PROOF_BRIEF_WAIT_MS, PROOF_TIMEOUT_MS } from './historyProof';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { HistoryProof } from './historyProof';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

// BUG-337: discovery skips a session's read only when the Gateway's completeness proof, taken before
// that read, equals the proof taken before its last published full read. Each case below fails on main,
// where discovery has no proof and reads every census that moved a session's clock.
const project = (key: string, updatedAt = 1, sessionId = `generation-${key}`): WorkspaceProject => ({
  id: key, sessionKey: key, sessionId, name: key, path: '', branch: '', starred: false, threadCount: 0, state: 'idle', updatedAt,
});
const question = { role: 'assistant', content: 'Review?', openclawAsyncDelivery: { itemId: 'review', questions: [{ title: 'Review?', options: ['Yes', 'Later'] }] },
  __openclaw: { id: 'question', runId: 'run' } };
const quiet = { role: 'assistant', content: 'Done.', __openclaw: { id: 'final', runId: 'run0' } };
const drain = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const context = (owner?: AsyncQuestionOwner, extra: Record<string, unknown> = {}) => ({ revision: 'connection1:scene1', owns: () => true,
  ...(owner ? { ownerGeneration: () => owner.factGeneration } : {}), ...extra });
const digest = (value: string) => value.padStart(64, '0');

function gateway() {
  const state = { rows: [quiet] as Record<string, unknown>[], sessionId: 'generation-a', proof: digest('1') as string | undefined, order: [] as string[] };
  const read = vi.fn(async (key: string) => { state.order.push('read'); return { sessionKey: key, sessionId: state.sessionId, messages: state.rows }; });
  const proofs = vi.fn(async (keys: string[]) => {
    state.order.push('proof');
    return new Map<string, HistoryProof>(state.proof === undefined ? [] : keys.map(key => [key, { sessionId: state.sessionId, proof: state.proof! }]));
  });
  return { state, read, proofs };
}

it('does not reread a session whose clock moved but whose proof did not, and takes the proof before the read', async () => {
  const { state, read, proofs } = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(read, rows => owner.observe(rows), undefined, proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  expect(state.order).toEqual(['proof', 'read']);
  discovery.reconcile([project('a', 2)], context(owner)); await drain();
  expect(read).toHaveBeenCalledOnce();
  // A reconnect sweep skips it too: the recorded proof outlives retire().
  discovery.retire(); discovery.reconcile([project('a', 2)], { ...context(owner), revision: 'connection2:scene1' }); await drain();
  expect(read).toHaveBeenCalledOnce();
});

it('reads and publishes a question whose arrival moved the proof', async () => {
  const { state, read, proofs } = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(read, rows => owner.observe(rows), undefined, proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  state.rows = [quiet, question]; state.proof = digest('2');
  discovery.reconcile([project('a', 2)], context(owner)); await drain();
  expect(read).toHaveBeenCalledTimes(2);
  expect([...owner.pendingCounts(() => true)]).toEqual([['a', 1]]);
});

it('reads when no proof can vouch: a run in progress, a failed proof call, another generation or none recorded', async () => {
  const cases: Record<string, (g: ReturnType<typeof gateway>) => void> = {
    // The plugin answers no proof while a run is active or an input is queued.
    'no proof now': g => { g.state.proof = undefined; },
    'proof call failed': g => { g.proofs.mockRejectedValueOnce(new Error('timeout')); },
    'proof names another generation': g => { g.proofs.mockResolvedValueOnce(new Map([['a', { sessionId: 'other', proof: g.state.proof! }]])); },
  };
  for (const [label, arrange] of Object.entries(cases)) {
    const g = gateway(); const owner = new AsyncQuestionOwner();
    const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
    discovery.reconcile([project('a', 1)], context(owner)); await drain();
    arrange(g);
    discovery.reconcile([project('a', 2)], context(owner)); await drain();
    expect(g.read, label).toHaveBeenCalledTimes(2);
  }
  // A read taken without a proof records none, so an equal proof later still reads once.
  const g = gateway(); g.state.proof = undefined; const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  g.state.proof = digest('1');
  discovery.reconcile([project('a', 2)], context(owner)); await drain();
  discovery.reconcile([project('a', 3)], context(owner)); await drain();
  expect(g.read).toHaveBeenCalledTimes(2);
});

it('reads after the question store dropped a fact, and for a replaced generation, although the proof is unchanged', async () => {
  const g = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  owner.clear();
  discovery.reconcile([project('a', 2)], context(owner)); await drain();
  expect(g.read).toHaveBeenCalledTimes(2);
  g.state.sessionId = 'generation-b';
  discovery.reconcile([project('a', 3, 'generation-b')], context(owner)); await drain();
  expect(g.read).toHaveBeenCalledTimes(3);
});

it('reads a session that becomes a catch-up one although its shallow read was vouched for, and never records a proof for an abandoned read', async () => {
  const g = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  // The vouched read was one page. A question that is still open may be answered further back (BUG-346 keeps that read).
  const catchup = context(owner, { catchupSessions: new Set(['a']) });
  discovery.reconcile([project('a', 1)], catchup); await drain();
  expect(g.read).toHaveBeenCalledTimes(2);
  // A read whose authority went before it published leaves nothing that could vouch for a later skip.
  const h = gateway(); let owning = true; let finish!: () => void;
  const blocked = new Promise<void>(resolve => { finish = resolve; });
  const held = vi.fn(async (key: string) => { const value = await h.read(key); await blocked; return value; });
  const second = new AsyncQuestionDiscovery(held, rows => owner.observe(rows), undefined, h.proofs);
  second.reconcile([project('a', 1)], { ...context(owner), owns: () => owning }); await drain();
  owning = false; finish(); await drain();
  owning = true; second.reconcile([project('a', 2)], { ...context(owner), revision: 'connection1:scene2', owns: () => owning }); await drain();
  expect(held).toHaveBeenCalledTimes(2);
});

it('takes a proof when its session acquires a read slot, in one call only for the sessions starting together', async () => {
  const g = gateway(); const owner = new AsyncQuestionOwner();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const slow = vi.fn(async (key: string) => { if (key === 'a' || key === 'b') await gate; g.state.order.push(`read:${key}`); return g.read(key); });
  g.proofs.mockImplementation(async (keys: string[]) => { g.state.order.push(`proof:${keys.join(',')}`); return new Map(keys.map(key => [key, { sessionId: g.state.sessionId, proof: g.state.proof! }])); });
  const discovery = new AsyncQuestionDiscovery(slow, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile(['a', 'b', 'c', 'd'].map(key => project(key, 1)), context(owner)); await drain();
  expect(g.proofs.mock.calls.map(([keys]) => keys)).toEqual([['a', 'b']]);
  release(); await drain();
  // c and d were asked only after a and b had read and released their slots.
  const order = g.state.order.filter(step => step.startsWith('proof:') || step.startsWith('read:'));
  expect(order.indexOf('read:a')).toBeLessThan(order.findIndex(step => step.startsWith('proof:') && step.includes('c')));
  expect(order.indexOf('read:b')).toBeLessThan(order.findIndex(step => step.startsWith('proof:') && step.includes('d')));
});

// Fable r1 probe D1. A row lands in c while a and b hold both read slots, and c's census clock does not move again.
// Main reads c when its turn comes and shows the question. A proof prefetched at reconcile was older than the row (fails on bf2ecdb3).
async function lateRowWhileWaiting(withProofs: boolean, pauseFor?: number) {
  vi.useFakeTimers();
  try {
    const owner = new AsyncQuestionOwner();
    const rows: Record<string, Record<string, unknown>[]> = { a: [quiet], b: [quiet], c: [quiet] };
    const version: Record<string, number> = { a: 1, b: 1, c: 1 };
    let slow = false; let live = false;
    const read = vi.fn(async (key: string) => {
      if (slow && key !== 'c') await new Promise(resolve => setTimeout(resolve, 5_000));
      return { sessionKey: key, sessionId: `generation-${key}`, messages: rows[key] };
    });
    const proofs = vi.fn(async (keys: string[]) => new Map<string, HistoryProof>(keys.map(key => [key, { sessionId: `generation-${key}`, proof: digest(String(version[key])) }])));
    const discovery = new AsyncQuestionDiscovery(read, r => owner.observe(r), undefined, withProofs ? proofs : undefined);
    const ctx = context(owner, { paused: () => live });
    const census = (at: number) => discovery.reconcile(['a', 'b', 'c'].map(key => project(key, at)), ctx);
    census(1); await drain();
    version.a = 2; version.b = 2; slow = true;
    census(2); await drain();
    await vi.advanceTimersByTimeAsync(2_000);
    if (pauseFor !== undefined) { live = true; census(2); }
    rows.c = [quiet, question]; version.c = 2;
    if (pauseFor !== undefined) { await vi.advanceTimersByTimeAsync(pauseFor); live = false; census(2); }
    await vi.advanceTimersByTimeAsync(6_000); await drain();
    return { pending: [...owner.pendingCounts(() => true)], cReads: read.mock.calls.filter(([key]) => key === 'c').length };
  } finally { vi.useRealTimers(); }
}

it('reads a session whose row landed while it waited for a read slot, as main does (Fable probe D1)', async () => {
  expect(await lateRowWhileWaiting(false)).toEqual({ pending: [['c', 1]], cReads: 2 });
  expect(await lateRowWhileWaiting(true)).toEqual({ pending: [['c', 1]], cReads: 2 });
});

it('reads a session owed a read after a Live Voice pause when its row landed during the pause', async () => {
  // The pause starts while a and b read. Both are set aside, and c is owed a read once the call ends.
  expect(await lateRowWhileWaiting(false, 3_000)).toEqual({ pending: [['c', 1]], cReads: 2 });
  expect(await lateRowWhileWaiting(true, 3_000)).toEqual({ pending: [['c', 1]], cReads: 2 });
});

it('reads when the question store dropped a fact while the proof was awaited', async () => {
  const g = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  let answer!: () => void;
  g.proofs.mockImplementationOnce(keys => new Promise(resolve => { answer = () => resolve(new Map(keys.map(key => [key, { sessionId: g.state.sessionId, proof: g.state.proof! }]))); }));
  discovery.reconcile([project('a', 2)], context(owner)); await drain();
  owner.clear(); answer(); await drain();
  expect(g.read).toHaveBeenCalledTimes(2);
});

it('records no proof for a read whose publication moved the fact generation, even if another call synced to it', async () => {
  const g = gateway(); let generation = 0; let nested: (() => void) | undefined;
  const ctx = { ...context(), ownerGeneration: () => generation };
  const discovery: AsyncQuestionDiscovery = new AsyncQuestionDiscovery(g.read, () => { generation += 1; nested?.(); }, undefined, g.proofs);
  // Publication drops a fact, and a census arriving inside it syncs discovery to the new generation.
  nested = () => { nested = undefined; discovery.reconcile([project('a', 1)], ctx); };
  discovery.reconcile([project('a', 1)], ctx); await drain();
  discovery.reconcile([project('a', 2)], ctx); await drain();
  expect(g.read).toHaveBeenCalledTimes(2);
});

it('never asks for a session the census shows running, and reads it', async () => {
  const g = gateway(); const owner = new AsyncQuestionOwner();
  const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
  discovery.reconcile([project('a', 1)], context(owner)); await drain();
  discovery.reconcile([{ ...project('a', 2), state: 'running' }], context(owner)); await drain();
  expect(g.proofs).toHaveBeenCalledOnce();
  expect(g.read).toHaveBeenCalledTimes(2);
});

// Fable r1 probe D2: a proof call that never answers held every discovery read for 10 s (fails on bf2ecdb3).
it('waits briefly for a proof that cannot skip the read, and at most the proof timeout for one that could', async () => {
  vi.useFakeTimers();
  try {
    const g = gateway(); const owner = new AsyncQuestionOwner();
    const discovery = new AsyncQuestionDiscovery(g.read, rows => owner.observe(rows), undefined, g.proofs);
    g.proofs.mockImplementation(() => new Promise(() => undefined));
    discovery.reconcile([project('a', 1)], context(owner)); await drain();
    expect(g.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS); await drain();
    expect(g.read).toHaveBeenCalledOnce();
    // That read recorded no proof, so the next one cannot skip either and also waits briefly.
    discovery.reconcile([project('a', 2)], context(owner)); await drain();
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS); await drain();
    expect(g.read).toHaveBeenCalledTimes(2);
    // With a recorded proof, a hung call holds the read no longer than the proof timeout, then it reads.
    g.proofs.mockImplementationOnce(async keys => new Map(keys.map(key => [key, { sessionId: g.state.sessionId, proof: g.state.proof! }])));
    discovery.reconcile([project('a', 3)], context(owner)); await drain();
    expect(g.read).toHaveBeenCalledTimes(3);
    discovery.reconcile([project('a', 4)], context(owner)); await drain();
    await vi.advanceTimersByTimeAsync(PROOF_TIMEOUT_MS - 1); await drain();
    expect(g.read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1); await drain();
    expect(g.read).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

// Fable r2 SF1 (probe D6). On main a Live Voice pause that begins while a read is in flight sets that read aside and
// owes the session another read after the call. With proofs, the attempt can be waiting for its proof instead. An
// equal proof answered after the pause began must not end the attempt as a skip, or the session is no longer owed and a
// question that lands during the call without moving the clock is never read.
it('keeps a session owed when a Live Voice pause begins while its proof is awaited (Fable probe D6)', async () => {
  const questionRow = { ...question, __openclaw: { id: 'question-1', runId: 'run-1' } };
  const run = async (withProofs: boolean) => {
    const owner = new AsyncQuestionOwner();
    const rows: Record<string, unknown>[] = [quiet]; let version = 1; let live = false;
    let releaseRead: (() => void) | undefined; let holdRead = false;
    const read = vi.fn(async (key: string) => {
      const snapshot = [...rows];
      if (holdRead) await new Promise<void>(resolve => { releaseRead = resolve; });
      return { sessionKey: key, sessionId: `generation-${key}`, messages: snapshot };
    });
    let hold: (() => void) | undefined; let holding = false;
    const proofs = vi.fn((keys: string[]) => {
      const answer = new Map<string, HistoryProof>(keys.map(key => [key, { sessionId: `generation-${key}`, proof: digest(String(version)) }]));
      if (!holding) return Promise.resolve(answer);
      return new Promise<Map<string, HistoryProof>>(resolve => { hold = () => resolve(answer); });
    });
    const discovery = new AsyncQuestionDiscovery(read, r => owner.observe(r), undefined, withProofs ? proofs : undefined);
    const ctx = context(owner, { paused: () => live });
    discovery.reconcile([project('a', 1)], ctx); await drain();
    // The census moves the clock. The attempt is in flight (waiting for its proof, or on main for its read) when the call begins.
    holding = true; holdRead = !withProofs;
    discovery.reconcile([project('a', 2)], ctx); await drain();
    live = true; discovery.reconcile([project('a', 2)], ctx);
    holding = false; holdRead = false; hold?.(); releaseRead?.(); await drain();
    // A question lands during the call without moving the clock, and the call ends.
    rows.push(questionRow); version = 2;
    live = false; discovery.reconcile([project('a', 2)], ctx); await drain();
    return { pending: [...owner.pendingCounts(() => true)], reads: read.mock.calls.length, proofCalls: proofs.mock.calls.length };
  };
  expect(await run(false)).toMatchObject({ pending: [['a', 1]], reads: 3 });
  const proven = await run(true);
  expect(proven.pending).toEqual([['a', 1]]);
  // The equal proof was asked, but the pause set the attempt aside, so the owed read after the call found the question.
  expect(proven.proofCalls).toBeGreaterThanOrEqual(2);
  expect(proven.reads).toBe(2);
});

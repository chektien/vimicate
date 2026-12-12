import { expect, it, vi } from 'vitest';
import { HISTORY_PROOF_METHOD, HistoryProofReader, MAX_PROOF_ROUTES, PROOF_BRIEF_WAIT_MS, PROOF_COOLING_MS, PROOF_TIMEOUT_MS, historyProofReaderFor, parseHistoryProofs, sameHistoryProof } from './historyProof';

const A = 'agent:main:a'; const B = 'agent:main:b';
const proof = (n: number) => String(n).padStart(64, '0');
const refusal = (message: string) => Object.assign(new Error(message), { gatewayCode: 'INVALID_REQUEST' });

it('accepts only an exact reply for the routes asked about, and a key without a proof is no proof', () => {
  const ok = { schemaVersion: 1, sessions: [{ sessionKey: A, sessionId: 'g1', proof: proof(1) }, { sessionKey: B }] };
  expect([...parseHistoryProofs(ok, [A, B])]).toEqual([[A, { sessionId: 'g1', proof: proof(1) }]]);
  for (const bad of [null, [], { ...ok, schemaVersion: 2 }, { schemaVersion: 1, sessions: [{ sessionKey: 'agent:main:other', sessionId: 'g', proof: proof(1) }] },
    { schemaVersion: 1, sessions: [{ sessionKey: A, sessionId: 'g', proof: 'short' }] }, { schemaVersion: 1, sessions: [{ sessionKey: A, proof: proof(1) }] },
    { schemaVersion: 1, sessions: [{ sessionKey: A, sessionId: 'g', proof: proof(1) }, { sessionKey: A, sessionId: 'g', proof: proof(1) }] },
    { schemaVersion: 1, sessions: [ok.sessions[0], ok.sessions[1], { sessionKey: A }] }]) {
    expect(parseHistoryProofs(bad, [A, B]).size).toBe(0);
  }
});

it('compares generation and digest, and never treats a missing side as equal', () => {
  const p = { sessionId: 'g', proof: proof(1) };
  expect(sameHistoryProof(p, { ...p }, 'g')).toBe(true);
  expect(sameHistoryProof(p, { ...p, proof: proof(2) }, 'g')).toBe(false);
  expect(sameHistoryProof(p, p, 'other')).toBe(false);
  expect(sameHistoryProof(undefined, p, 'g')).toBe(false);
  expect(sameHistoryProof(p, undefined, 'g')).toBe(false);
});

it('batches 32 routes a call, stops asking an old plugin on that connection and never throws', async () => {
  const client = { status: 'connected', connectionRevision: 1, request: vi.fn(async (_m: string, params: Record<string, unknown>, _timeout?: number, _origin?: string) => ({
    schemaVersion: 1, sessions: (params.routes as string[]).map(sessionKey => ({ sessionKey, sessionId: 'g', proof: proof(1) })) })) };
  const reader = new HistoryProofReader(() => client);
  const keys = Array.from({ length: MAX_PROOF_ROUTES + 3 }, (_, i) => `agent:main:s${i}`);
  expect((await reader.read([...keys, 'not-a-route'], 'discovery')).size).toBe(keys.length);
  expect(client.request.mock.calls.map(([method, params, , origin]) => [method, (params.routes as string[]).length, origin]))
    .toEqual([[HISTORY_PROOF_METHOD, 32, 'discovery'], [HISTORY_PROOF_METHOD, 3, 'discovery']]);
  client.request.mockRejectedValueOnce(refusal(`unknown method: ${HISTORY_PROOF_METHOD}`));
  expect((await reader.read([A], 'latest')).size).toBe(0);
  const calls = client.request.mock.calls.length;
  expect((await reader.read([A], 'latest')).size).toBe(0);
  expect(client.request.mock.calls.length).toBe(calls);
  // A new connection asks again.
  client.connectionRevision = 2;
  expect((await reader.read([A], 'latest')).size).toBe(1);
});

it('answers nothing for a reply that arrives after a reconnect, or while disconnected', async () => {
  const client = { status: 'connected', connectionRevision: 1, request: vi.fn(async () => {
    client.connectionRevision = 2; return { schemaVersion: 1, sessions: [{ sessionKey: A, sessionId: 'g', proof: proof(1) }] };
  }) };
  expect((await new HistoryProofReader(() => client).read([A], 'latest')).size).toBe(0);
  client.status = 'disconnected';
  expect((await new HistoryProofReader(() => client).read([A], 'latest')).size).toBe(0);
  expect((await new HistoryProofReader(() => undefined).read([A], 'latest')).size).toBe(0);
});

// Fable r1 S1: a timeout or UNAVAILABLE was retried on the very next read, and every read waited up to 10 s for it.
it('asks with a short timeout and, after a timeout or any other failure, not again on that connection for a cooling period', async () => {
  let now = 0;
  const client = { status: 'connected', connectionRevision: 1, request: vi.fn(async (_m: string, params: Record<string, unknown>, _timeout?: number) => ({
    schemaVersion: 1, sessions: (params.routes as string[]).map(sessionKey => ({ sessionKey, sessionId: 'g', proof: proof(1) })) })) };
  const reader = new HistoryProofReader(() => client, () => now);
  expect((await reader.read([A], 'latest')).size).toBe(1);
  // Two seconds, not the transport's 10 s default.
  expect(client.request.mock.calls[0]![2]).toBe(2_000);
  expect(PROOF_TIMEOUT_MS).toBe(2_000);
  for (const failure of [new Error('chat.history timed out'), Object.assign(new Error('History proof unavailable.'), { gatewayCode: 'UNAVAILABLE' })]) {
    client.request.mockRejectedValueOnce(failure);
    expect((await reader.read([A], 'latest')).size).toBe(0);
    const calls = client.request.mock.calls.length;
    expect(reader.available()).toBe(false);
    expect((await reader.read([A, B], 'discovery')).size).toBe(0);
    now += PROOF_COOLING_MS - 1;
    expect((await reader.read([A], 'finalRecovery')).size).toBe(0);
    expect(client.request.mock.calls.length).toBe(calls);
    now += 1;
    expect((await reader.read([A], 'latest')).size).toBe(1);
  }
  // A failure on one connection does not cool the next.
  client.request.mockRejectedValueOnce(new Error('timeout'));
  await reader.read([A], 'latest');
  client.connectionRevision = 2;
  expect((await reader.read([A], 'latest')).size).toBe(1);
});

it('answers nothing past a caller\'s brief wait, and one reader serves every consumer of a client', async () => {
  vi.useFakeTimers();
  try {
    let answer!: () => void;
    const client = { status: 'connected', connectionRevision: 1, request: vi.fn(() => new Promise(resolve => {
      answer = () => resolve({ schemaVersion: 1, sessions: [{ sessionKey: A, sessionId: 'g', proof: proof(1) }] }); })) };
    const reader = new HistoryProofReader(() => client);
    const brief = reader.read([A], 'latest', { waitMs: PROOF_BRIEF_WAIT_MS });
    await vi.advanceTimersByTimeAsync(PROOF_BRIEF_WAIT_MS);
    expect((await brief).size).toBe(0);
    answer();
    const prompt = reader.read([A], 'latest', { waitMs: PROOF_BRIEF_WAIT_MS });
    answer();
    expect((await prompt).size).toBe(1);
    expect(historyProofReaderFor(client)).toBe(historyProofReaderFor(client));
    expect(historyProofReaderFor(client)).not.toBe(historyProofReaderFor({ ...client }));
  } finally { vi.useRealTimers(); }
});

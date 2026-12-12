import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => { let next = 0; return { randomUUID: () => `request-${++next}` }; });
vi.mock('expo-device', () => ({ isDevice: false, deviceType: 2, DeviceType: { PHONE: 1, TABLET: 2 } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordGatewayDiagnostic: () => undefined }));
vi.mock('./deviceIdentity', () => ({ buildDeviceAuth: async () => ({}), loadOrCreateIdentity: async () => ({}) }));
vi.mock('./mobileBootstrap', () => ({ bootstrapMobileOperator: async () => ({ deviceToken: '', scopes: [] }) }));
import { OpenClawClient } from './OpenClawClient';
import { HistoryReadAccounting } from './historyReadAccounting';
import type { GatewayProfile } from './setupCode';
import { historyReadSnapshot, resetHistoryReads, type HistoryReadRow } from '../diagnostics/historyReadLedger';
import { readRemoteQueueBatch, type GatewayQueuedInputScope } from './gatewayQueuedInput';
import { SharedNarrationHydration } from './sharedNarrationHydration';

type Request = { id: string; method: string; params?: Record<string, unknown> };
type Reply = { payload: unknown } | { error: { code: string; message: string } } | 'hold';
const profile = { endpoint: 'ws://gateway.test', credentialKind: 'deviceToken', credential: 'token' } as unknown as GatewayProfile;

/** A Gateway socket that answers each written frame from a script, or holds it. */
class ScriptedSocket {
  readyState = 1;
  static instances: ScriptedSocket[] = [];
  static reply: (request: Request) => Reply = () => ({ payload: {} });
  sent: Request[] = []; replies = new Map<string, string>(); held: Request[] = []; throwOnSend = false;
  onmessage: ((event: { data: string }) => void) | null = null; onerror: (() => void) | null = null; onclose: unknown;
  constructor() { ScriptedSocket.instances.push(this); }
  send(text: string) {
    if (this.throwOnSend) throw new Error('WebSocket is already in CLOSING or CLOSED state');
    const request = JSON.parse(text) as Request & { type: string };
    this.sent.push(request);
    const reply = ScriptedSocket.reply(request);
    if (reply === 'hold') this.held.push(request); else queueMicrotask(() => this.answer(request.id, reply));
  }
  answer(id: string, reply: Exclude<Reply, 'hold'>) {
    const data = JSON.stringify('error' in reply ? { type: 'res', id, ok: false, error: reply.error } : { type: 'res', id, ok: true, payload: reply.payload });
    this.replies.set(id, data);
    this.onmessage?.({ data });
  }
  close() { /* the client only needs close to exist */ }
}

function connectedClient(client = new OpenClawClient()) {
  const previous = globalThis.WebSocket;
  (globalThis as { WebSocket?: unknown }).WebSocket = ScriptedSocket;
  void client.connect(profile).catch(() => undefined);
  (globalThis as { WebSocket?: unknown }).WebSocket = previous;
  return { client, socket: ScriptedSocket.instances.at(-1)! };
}
const row = (origin: string, method = 'chat.history') => historyReadSnapshot().rows.find(entry => entry.origin === origin && entry.method === method);
const counts = (entry: HistoryReadRow | undefined) => entry && { sent: entry.sent, ok: entry.ok, error: entry.error, timeout: entry.timeout, dropped: entry.dropped, late: entry.late };
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => { resetHistoryReads(); ScriptedSocket.instances = []; ScriptedSocket.reply = () => ({ payload: {} }); });
afterEach(() => { vi.useRealTimers(); });

describe('history read accounting on the Gateway transport', () => {
  it('counts each owner once with the received frame length and leaves the wire unchanged', async () => {
    const { client, socket } = connectedClient();
    ScriptedSocket.reply = request => ({ payload: { sessionKey: 'k', messages: [{ role: 'assistant', content: `履歴 👩🏽‍💻 Résumé ${request.id}` }] } });
    await client.history('k', 80, 0, 'latest');
    await client.history('k', 80, 80, 'olderPaging');
    await client.history('k', 80, 0, 'discovery');
    await client.sharedNarrationRequest({ contract: 'shared-narration-v1', cursor: 0 }, 'narration');
    await client.request('chat.history', { sessionKey: 'k', limit: 1 });
    await client.request('chat.send', { sessionKey: 'k', message: 'not a history read' });

    expect(socket.sent[0]).toEqual({ type: 'req', id: 'request-1', method: 'chat.history', params: { sessionKey: 'k', limit: 80, offset: 0 } });
    expect(socket.sent.every(frame => !JSON.stringify(frame).includes('latest') && !JSON.stringify(frame).includes('origin'))).toBe(true);
    const frameChars = (index: number) => socket.replies.get(socket.sent[index]!.id)!.length;
    expect(historyReadSnapshot().rows.map(entry => [entry.origin, entry.method, entry.sent, entry.ok, entry.chars])).toEqual([
      ['latest', 'chat.history', 1, 1, frameChars(0)],
      ['discovery', 'chat.history', 1, 1, frameChars(2)],
      ['narration', 'vimicate.narration.page', 1, 1, frameChars(3)],
      ['olderPaging', 'chat.history', 1, 1, frameChars(1)],
      ['other', 'chat.history', 1, 1, frameChars(4)],
    ]);
    client.disconnect();
  });

  it('sends tool-result previews and delta cursors on discovery reads only, and counts delta probes separately', async () => {
    const { client, socket } = connectedClient();
    ScriptedSocket.reply = () => ({ payload: { sessionKey: 'k', messages: [] } });
    await client.discoveryHistory('k', { limit: 80, offset: 0, toolResultMaxChars: 256 });
    await client.discoveryHistory('k', { cursor: 'opaque' });
    for (const origin of ['latest', 'runCompletion', 'finalRecovery', 'olderPaging', 'newerPaging', 'manual', 'discovery'] as const) await client.history('k', 80, 0, origin);
    expect(socket.sent.map(frame => frame.params)).toEqual([
      { sessionKey: 'k', limit: 80, offset: 0, toolResultMaxChars: 256 }, { sessionKey: 'k', cursor: 'opaque' },
      ...Array.from({ length: 7 }, () => ({ sessionKey: 'k', limit: 80, offset: 0 })),
    ]);
    expect(counts(row('discovery'))).toEqual({ sent: 2, ok: 2, error: 0, timeout: 0, dropped: 0, late: 0 });
    expect(counts(row('discoveryDelta'))).toEqual({ sent: 1, ok: 1, error: 0, timeout: 0, dropped: 0, late: 0 });
    client.disconnect();
  });

  it('sizes a frame without reading its characters', () => {
    const unread = () => { throw new Error('read a character of a history frame'); };
    const frame = { length: 218_000, search: unread, charCodeAt: unread, codePointAt: unread, [Symbol.iterator]: unread } as unknown as string;
    const recorded: unknown[][] = [];
    const reads = new HistoryReadAccounting((...args) => { recorded.push(args); });
    reads.sent('one', 'chat.history', 'discovery'); reads.responded('one', frame, true);
    reads.sent('two', 'chat.history', 'latest'); reads.timedOut('two'); reads.responded('two', frame, true);
    expect(recorded.filter(args => args[2] === 'ok' || args[2] === 'late')).toEqual([['chat.history', 'discovery', 'ok', 218_000], ['chat.history', 'latest', 'late', 218_000]]);
  });

  it('labels every reply for the stall recorder by method and size, and forgets each id', () => {
    const noted: unknown[][] = []; const reads = new HistoryReadAccounting(() => undefined, () => undefined, (...args) => { noted.push(args); });
    reads.sent('a', 'sessions.list', 'other'); reads.sent('b', 'chat.history', 'discovery'); reads.sent('c', 'chat.send', 'other'); reads.sent('d', 'models.list', 'other');
    reads.responded('a', 'x'.repeat(640), true); reads.responded('b', 'xyz', true); reads.timedOut('c'); reads.responded('c', 'late', true); reads.dropAll(); reads.responded('d', 'gone', true); reads.responded('a', 'again', true);
    expect(noted).toEqual([['res sessions.list', 640], ['res chat.history', 3], ['res late', 4], ['res late', 4], ['res late', 5]]);
  });

  it('does not hand off a read to a closing socket that silently accepts sends', async () => {
    const { client, socket } = connectedClient();
    socket.readyState = 2;
    await expect(client.history('k', 80, 0, 'latest')).rejects.toThrow('not connected');
    expect(socket.sent).toHaveLength(0);
    expect(historyReadSnapshot().rows).toHaveLength(0);
    client.disconnect();
  });

  it('charges sends and replies to their respective event windows', async () => {
    const { client, socket } = connectedClient();
    ScriptedSocket.reply = () => 'hold';
    const pending = client.history('k', 80, 0, 'latest');
    expect(resetHistoryReads().total.sent).toBe(1);
    socket.answer(socket.held[0]!.id, { payload: {} });
    await pending;
    expect(row('latest')).toMatchObject({ sent: 0, ok: 1 });
    client.disconnect();
  });

  it('separates Gateway errors, timeouts, late replies, unwritten frames and reconnect drops', async () => {
    vi.useFakeTimers();
    const { client, socket } = connectedClient();
    ScriptedSocket.reply = request => request.params?.offset === 1 ? { error: { code: 'UNAVAILABLE', message: 'busy' } } : 'hold';
    await expect(client.history('k', 80, 1, 'olderPaging')).rejects.toThrow();
    // Shorter than the unanswered handshake's own 10-second challenge deadline.
    const timedOut = client.request('chat.history', { sessionKey: 'k', limit: 80, offset: 80 }, 5_000, 'olderPaging').catch(error => error);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await timedOut).toMatchObject({ message: 'chat.history timed out' });
    socket.answer(socket.held[0]!.id, { payload: { messages: [{ content: 'arrived late ✓' }] } });
    expect(counts(row('olderPaging'))).toEqual({ sent: 2, ok: 0, error: 1, timeout: 1, dropped: 0, late: 1 });
    expect(row('olderPaging')!.lateChars).toBe(socket.replies.get(socket.held[0]!.id)!.length);
    expect(row('olderPaging')!.chars).toBe(socket.replies.get(socket.sent[0]!.id)!.length);

    socket.throwOnSend = true;
    await expect(client.history('k', 80, 0, 'queue')).rejects.toThrow();
    await expect(new OpenClawClient().history('k', 80, 0, 'queue')).rejects.toThrow('Gateway is not connected');
    // A frame the socket refused, or a request with no socket, never became a read.
    expect(row('queue')).toBeUndefined();

    socket.throwOnSend = false;
    const beforeReconnect = client.history('k', 80, 0, 'finalRecovery').catch(() => 'dropped');
    const { socket: replacement } = connectedClient(client);
    expect(await beforeReconnect).toBe('dropped');
    socket.answer(socket.held.at(-1)!.id, { payload: { stale: true } });
    ScriptedSocket.reply = () => ({ payload: { fresh: true } });
    await client.history('k', 80, 0, 'finalRecovery');
    expect(replacement.sent).toHaveLength(1);
    expect(counts(row('finalRecovery'))).toEqual({ sent: 2, ok: 1, error: 0, timeout: 0, dropped: 1, late: 0 });

    ScriptedSocket.reply = () => 'hold';
    const failing = client.history('k', 80, 0, 'runCompletion').catch(() => 'failed');
    replacement.onerror?.();
    expect(await failing).toBe('failed');
    expect(counts(row('runCompletion'))).toEqual({ sent: 1, ok: 0, error: 0, timeout: 0, dropped: 1, late: 0 });
    client.disconnect();
  });

  it('counts a coalesced batch of queue receipts once and its real limit-64 fallback separately', async () => {
    const { client, socket } = connectedClient();
    const sessionId = '00000000-0000-4000-8000-000000001118';
    const scopes: GatewayQueuedInputScope[] = Array.from({ length: 8 }, (_, index) => ({ sessionKey: 'k', sessionId, runId: `run-${index}` }));
    ScriptedSocket.reply = () => ({ payload: { sessionKey: 'k', sessionId, inputReceipts: [], messages: [] } });
    const results = await readRemoteQueueBatch(client, scopes, [], () => true);
    expect(results).toHaveLength(8);
    expect(socket.sent.map(frame => frame.params?.limit)).toEqual([1, 64]);
    expect(counts(row('queue'))).toEqual({ sent: 2, ok: 2, error: 0, timeout: 0, dropped: 0, late: 0 });
    expect(historyReadSnapshot().rows).toHaveLength(1);
    client.disconnect();
  });

  it('counts every narration page, once for a joined hydration and again for a real trailing read', async () => {
    const { client, socket } = connectedClient();
    const sessionKey = 'agent:main:direct:vimicate-ios:project:reads';
    const state = { sessionKey, sessionId: '00000000-0000-4000-b000-000000001118' };
    const record = (itemId: string, at: number) => ({ runId: 'run-1', itemId, text: `preamble ${itemId} ✓`, firstSequence: at, lastSequence: at + 1, firstTimestampMs: at, lastTimestampMs: at + 10, revision: 2 });
    let hold = false;
    ScriptedSocket.reply = request => {
      if (hold) { hold = false; return 'hold'; }
      const first = request.params?.cursor === 0;
      return { payload: { contract: 'shared-narration-v1', stableSessionKey: sessionKey, sessionId: state.sessionId, snapshotToken: 'A'.repeat(43),
        cursor: request.params?.cursor, totalRecords: 2, records: [record(first ? 'one' : 'two', first ? 100 : 300)], ...(first ? { hasMore: true, nextCursor: 1 } : { hasMore: false }) } };
    };
    const transport = (origin: 'latest' | 'narration') => ({ sharedNarrationRequest: (params: Record<string, unknown>) => client.sharedNarrationRequest(params, origin) });
    const hydration = new SharedNarrationHydration(); hydration.configure(state);
    const joined = await Promise.all([hydration.hydrate(transport('latest'), state, () => true, vi.fn()), hydration.hydrate(transport('narration'), state, () => true, vi.fn())]);
    expect(joined.map(rows => rows?.length)).toEqual([2, 2]);
    expect(counts(row('latest', 'vimicate.narration.page'))).toMatchObject({ sent: 2, ok: 2 });
    expect(row('narration', 'vimicate.narration.page')).toBeUndefined();

    hold = true;
    const admitted = hydration.hydrate(transport('latest'), state, () => true, vi.fn());
    await settled();
    const trailing = hydration.hydrate(transport('narration'), state, () => true, vi.fn());
    socket.answer(socket.held[0]!.id, ScriptedSocket.reply(socket.held[0]!) as Exclude<Reply, 'hold'>);
    await Promise.all([admitted, trailing]);
    expect(counts(row('latest', 'vimicate.narration.page'))).toMatchObject({ sent: 4, ok: 4 });
    expect(counts(row('narration', 'vimicate.narration.page'))).toMatchObject({ sent: 2, ok: 2 });
    client.disconnect();
  });
});

import { describe, expect, it, vi } from 'vitest';

let nextId = 0;
vi.mock('expo-crypto', () => ({ randomUUID: () => `request-${(nextId += 1)}` }));
vi.mock('expo-device', () => ({ isDevice: false, deviceType: 2, DeviceType: { PHONE: 1, TABLET: 2 } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordGatewayDiagnostic: () => undefined }));
vi.mock('../gateway/deviceIdentity', () => ({ buildDeviceAuth: async () => ({}), loadOrCreateIdentity: async () => ({}) }));
vi.mock('../gateway/mobileBootstrap', () => ({ bootstrapMobileOperator: async () => ({ deviceToken: '', scopes: [] }) }));
import { OpenClawClient } from '../gateway/OpenClawClient';
import { LATE_RESPONSE_LIFETIME_MS, MAX_LATE_RESPONSES } from '../gateway/gatewayTalkChannel';
import type { GatewayProfile } from '../gateway/setupCode';
import { clientTalkTransport } from './clientTalkTransport';

const profile = { endpoint: 'ws://gateway.test', credentialKind: 'deviceToken', credential: 'token' } as unknown as GatewayProfile;

class StubSocket {
  static instances: StubSocket[] = [];
  sent: string[] = [];
  onmessage: unknown; onerror: unknown; onclose: unknown;
  constructor() { StubSocket.instances.push(this); }
  send(frame: string) { this.sent.push(frame); }
  close() { /* not needed */ }
}

/** A real client on a stub socket, mid-handshake, so requests run on the live socket (as in gatewayRequestTransport.test). Fake timers start after connecting so the handshake timer stays real. */
function connectedClient() {
  StubSocket.instances = [];
  const previous = globalThis.WebSocket;
  (globalThis as { WebSocket?: unknown }).WebSocket = StubSocket;
  const client = new OpenClawClient();
  void client.connect(profile).catch(() => undefined);
  (globalThis as { WebSocket?: unknown }).WebSocket = previous;
  const socket = StubSocket.instances[0]!;
  const deliver = async (frame: Record<string, unknown>) => {
    (socket.onmessage as (event: { data: string }) => void)({ data: JSON.stringify(frame) });
    await vi.advanceTimersByTimeAsync(0);
  };
  const respond = (id: string, payload: unknown) => deliver({ type: 'res', id, ok: true, payload });
  const refuse = (id: string) => deliver({ type: 'res', id, ok: false, error: { code: 'UNAVAILABLE', message: 'talk unavailable' } });
  return { client, socket, respond, refuse, deliver, transport: clientTalkTransport(client) };
}
const sent = (socket: StubSocket, index: number) => JSON.parse(socket.sent[index]!) as { id: string; method: string };
const relay = { relaySessionId: 'relay-late', audio: {} };

describe('talk.session.create ownership past its RPC deadline', () => {
  it('times out at the transport deadline, then still delivers a late answer to its owner once', async () => {
    const { client, socket, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const failed = vi.fn();
      const create = transport.requestOwned('talk.session.create', { sessionKey: 'agent:main:x' }, 120_000, late).catch(failed);
      const { id, method } = sent(socket, 0);
      expect([method, id.startsWith('talk-')]).toEqual(['talk.session.create', true]);
      await vi.advanceTimersByTimeAsync(119_999);
      expect(failed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await create;
      expect(failed).toHaveBeenCalledWith(expect.objectContaining({ message: 'talk.session.create timed out' }));
      await respond(id, relay);
      expect(late.mock.calls).toEqual([[{ ok: true, payload: relay }]]);
      await respond(id, relay);
      expect(late).toHaveBeenCalledTimes(1);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('a late refusal settles the slot as a definitive failure', async () => {
    const { client, socket, refuse, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const create = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1_000);
      await create;
      await refuse(sent(socket, 0).id);
      await respond(sent(socket, 0).id, relay);
      // The refusal keeps its code and message, so a late close refusal is classified like a timely one.
      expect(late.mock.calls).toEqual([[{ ok: false, code: 'UNAVAILABLE', message: 'talk unavailable' }]]);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('answers within the deadline, positive or negative, never take a slot, so they cannot exhaust them', async () => {
    const { client, socket, refuse, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      for (let index = 0; index < MAX_LATE_RESPONSES; index += 1) {
        const create = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
        await refuse(sent(socket, index).id);
        await create;
      }
      const ok = transport.requestOwned('talk.session.create', {}, 1_000, late);
      await respond(sent(socket, MAX_LATE_RESPONSES).id, relay);
      expect(await ok).toEqual(relay);
      // With every slot free, a ninth unknown outcome is still owned.
      const unknown = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1_000);
      await unknown;
      await respond(sent(socket, MAX_LATE_RESPONSES + 1).id, relay);
      expect(late.mock.calls).toEqual([[{ ok: true, payload: relay }]]);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('a request that never left the app takes no slot', async () => {
    const { client, transport } = connectedClient();
    client.disconnect();
    const late = vi.fn();
    await expect(transport.requestOwned('talk.session.create', {}, 1_000, late)).rejects.toThrow(/not connected/u);
    expect(client.talk.take({ type: 'res', id: 'talk-1', ok: true })).toBe(false);
  });

  it('starts the slot lifetime at the RPC deadline, not when the request was sent', async () => {
    const { client, socket, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const create = transport.requestOwned('talk.session.create', {}, 60_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(60_000);
      await create;
      // Past the lifetime counted from sending, within it counted from the deadline.
      await vi.advanceTimersByTimeAsync(LATE_RESPONSE_LIFETIME_MS - 30_000);
      await respond(sent(socket, 0).id, relay);
      expect(late).toHaveBeenCalledTimes(1);
      const expiring = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1_000 + LATE_RESPONSE_LIFETIME_MS);
      await expiring;
      await respond(sent(socket, 1).id, relay);
      expect(late).toHaveBeenCalledTimes(1);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('retiring the socket disposes every slot inside the client', async () => {
    const { client, socket, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const create = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1_000);
      await create;
      const id = sent(socket, 0).id;
      client.disconnect();
      expect(client.talk.take({ type: 'res', id, ok: true, payload: relay })).toBe(false);
      expect(late).not.toHaveBeenCalled();
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('only the talk channel mints create ids: every request gets its own, and an armed id serves one request of its method', async () => {
    const { client, socket, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const one = transport.requestOwned('talk.session.create', {}, 1_000, vi.fn()).catch(() => undefined);
      const two = transport.requestOwned('talk.session.create', {}, 1_000, vi.fn()).catch(() => undefined);
      const other = client.request('health', {}, 1_000).catch(() => undefined);
      const ids = socket.sent.map(frame => (JSON.parse(frame) as { id: string }).id);
      expect(new Set(ids).size).toBe(3);
      expect(ids.slice(0, 2).every(id => id.startsWith('talk-'))).toBe(true);
      expect(ids[2]!.startsWith('talk-')).toBe(false);
      client.talk.arm('talk.session.create');
      const unrelated = client.request('health', {}, 1_000).catch(() => undefined);
      expect((JSON.parse(socket.sent[3]!) as { id: string }).id.startsWith('talk-')).toBe(false);
      client.talk.disarm();
      await vi.advanceTimersByTimeAsync(1_000);
      await Promise.all([one, two, other, unrelated]);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it('a relay close keeps its late answer the same way, so its own success can still confirm it', async () => {
    const { client, socket, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const close = transport.requestOwned('talk.session.close', { sessionId: 'relay-1', disposition: 'detach' }, 30_000, late).catch(() => undefined);
      const { id, method } = sent(socket, 0);
      expect([method, id.startsWith('talk-')]).toEqual(['talk.session.close', true]);
      await vi.advanceTimersByTimeAsync(30_000);
      await close;
      await respond(id, { ok: true });
      expect(late.mock.calls).toEqual([[{ ok: true, payload: { ok: true } }]]);
    } finally { client.disconnect(); vi.useRealTimers(); }
  });

  it.each([['error', 'onerror', 'error'], ['close', 'onclose', 'disconnected']] as const)('a socket %s retires the socket: not live, slots disposed, same revision', async (_label, handler, status) => {
    const { client, socket, respond, transport } = connectedClient();
    vi.useFakeTimers();
    try {
      const late = vi.fn();
      const create = transport.requestOwned('talk.session.create', {}, 1_000, late).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(1_000);
      await create;
      const revision = client.connectionRevision;
      (socket[handler] as (event?: unknown) => void)({ code: 1006, wasClean: false });
      expect(client.status).toBe(status);
      expect(transport.connected()).toBe(false);
      expect(client.connectionRevision).toBe(revision);
      expect(client.talk.take({ type: 'res', id: sent(socket, 0).id, ok: true, payload: relay })).toBe(false);
      await respond(sent(socket, 0).id, relay);
      expect(late).not.toHaveBeenCalled();
    } finally { client.disconnect(); vi.useRealTimers(); }
  });
});

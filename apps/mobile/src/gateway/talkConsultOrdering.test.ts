import { afterEach, expect, it, vi } from 'vitest';
vi.mock('expo-crypto', () => { let id = 0; return { randomUUID: () => `ordering-${++id}` }; });
vi.mock('expo-device', () => ({ isDevice: false, deviceType: 2, DeviceType: { PHONE: 1 } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordGatewayDiagnostic: () => {} }));
vi.mock('./deviceIdentity', () => ({ buildDeviceAuth: async () => ({}), loadOrCreateIdentity: async () => ({}) }));
vi.mock('./mobileBootstrap', () => ({ bootstrapMobileOperator: async () => ({}) }));
import { OpenClawClient } from './OpenClawClient';

class Socket {
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: unknown; onclose: unknown;
  constructor() { sockets.push(this); queueMicrotask(() => this.emit({ type: 'event', event: 'connect.challenge', payload: { nonce: 'fixture' } })); }
  emit(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  send(raw: string) {
    const request = JSON.parse(raw) as { id: string; method: string };
    queueMicrotask(() => this.emit({ type: 'res', id: request.id, ok: true, payload: request.method === 'connect' ? { type: 'hello-ok' } : {} }));
  }
  close() {}
}
const sockets: Socket[] = [];
const clients: OpenClawClient[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.disconnect(); sockets.length = 0; vi.unstubAllGlobals(); });

it('hands a consult run hint to Live Voice synchronously after the ordinary dispatch of its frame, before any later frame', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const client = new OpenClawClient(); clients.push(client);
  await client.connect({ endpoint: 'ws://fixture.invalid', sessionKey: 'a', credentialKind: 'token', credential: 'fixture' });
  const order: string[] = [];
  client.onEvent = frame => { if (frame.type === 'event') order.push(`dispatch:${String(frame.event)}`); };
  client.talk.subscribeConsultRuns(signal => order.push(`hint:${signal.kind}`));
  client.talk.subscribe(payload => order.push(`talk:${String((payload as { type?: unknown }).type)}`));
  const run = { runId: 'talk-realtime-relay-consult-x', sessionKey: 'agent:main:call' };
  const socket = sockets.at(-1)!;
  socket.emit({ type: 'event', event: 'agent', payload: { ...run, stream: 'lifecycle', data: { phase: 'start' } } });
  socket.emit({ type: 'event', event: 'talk.event', payload: { relaySessionId: 'relay', type: 'audio', audioBase64: 'AAAA' } });
  socket.emit({ type: 'event', event: 'chat', payload: { ...run, state: 'final' } });
  expect(order).toEqual(['dispatch:agent', 'hint:start', 'talk:audio', 'dispatch:chat', 'hint:end']);
});

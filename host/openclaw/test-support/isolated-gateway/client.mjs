import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';

/** A protocol 4 operator client written against the published wire format, not the Gateway's own client code. */
export const identity = () => crypto.generateKeyPairSync('ed25519');

export function connect({ tree, port, user, scopes, password, keys = identity() }) {
  const WebSocket = createRequire(path.join(tree, 'package.json'))('ws');
  const raw = keys.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
  const deviceId = crypto.createHash('sha256').update(raw).digest('hex');
  const headers = user ? { 'x-forwarded-user': user, 'x-forwarded-for': '203.0.113.7', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'fixture.test' } : {};
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  const pending = new Map(), events = [];
  let serial = 0, failure;
  const fail = error => { failure = error; for (const { reject } of pending.values()) reject(error); pending.clear(); };
  const call = (method, params, { timeoutMs = 30_000, raw: whole = false } = {}) => new Promise((resolve, reject) => {
    if (failure) { reject(failure); return; }
    const id = `c${++serial}`, timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
    pending.set(id, {
      resolve(frame) {
        clearTimeout(timer);
        if (whole) resolve(frame);
        else if (frame.ok) resolve(frame.payload);
        else reject(new Error(`${method}: ${frame.error?.code} ${frame.error?.message}`));
      },
      reject(error) { clearTimeout(timer); reject(error); },
    });
    socket.send(JSON.stringify({ type: 'req', id, method, ...(params === undefined ? {} : { params }) }));
  });
  const ready = new Promise((resolve, reject) => {
    const ended = error => { reject(error); fail(error); };
    socket.on('error', ended);
    socket.on('close', (code, reason) => ended(new Error(`closed ${code} ${reason}`)));
    socket.on('message', data => {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'res') { const entry = pending.get(frame.id); pending.delete(frame.id); entry?.resolve(frame); return; }
      if (frame.type !== 'event') return;
      if (frame.event !== 'connect.challenge') { events.push(frame); return; }
      const { nonce, ts } = frame.payload, role = 'operator', clientId = 'cli', mode = 'cli', platform = 'macos';
      const signed = ['v3', deviceId, clientId, mode, role, scopes.join(','), String(ts), '', nonce, platform, ''].join('|');
      const device = { id: deviceId, publicKey: raw.toString('base64url'), signedAt: ts, nonce,
        signature: crypto.sign(null, Buffer.from(signed), keys.privateKey).toString('base64url') };
      call('connect', { minProtocol: 4, maxProtocol: 4, client: { id: clientId, version: '0.0.1', platform, mode }, role, scopes, caps: [], device,
        ...(password ? { auth: { password } } : {}) }).then(resolve, reject);
    });
  });
  return { ready, deviceId, call, events, close: () => socket.close() };
}

import { expect, it, vi } from 'vitest';
import { HeldCallReconnect } from './heldCallReconnect';

function harness(held = true) {
  const timers = new Map<number, { run: () => void; ms: number }>(); let next = 0;
  const state = { held, reconnects: 0, adopted: 0, connected: 0, released: 0, delay: 500 };
  const owner = new HeldCallReconnect({
    held: () => state.held,
    reconnect: vi.fn(async () => { state.reconnects += 1; }),
    delayMs: () => state.delay,
    adopt: () => { state.adopted += 1; },
    connected: () => { state.connected += 1; },
    release: () => { state.released += 1; },
  }, { setTimeout: (run, ms) => { next += 1; timers.set(next, { run, ms }); return next; }, clearTimeout: handle => { timers.delete(handle as number); } });
  const fire = async () => { for (const [id, timer] of [...timers]) { timers.delete(id); timer.run(); } await Promise.resolve(); };
  return { owner, state, timers, fire };
}

it('reconnects a held call socket that drops while away, once per drop, on the ladder delay', async () => {
  const { owner, state, timers, fire } = harness();
  owner.observe('disconnected');
  owner.observe('error');
  expect([...timers.values()].map(timer => timer.ms)).toEqual([500]);
  await fire();
  expect(state.reconnects).toBe(1);
  owner.observe('connected');
  expect(state.adopted).toBe(1);
});

it('stops retrying once the call no longer holds the connection, and on cancel', async () => {
  const { owner, state, timers, fire } = harness();
  owner.observe('disconnected');
  state.held = false;
  await fire();
  expect(state.reconnects).toBe(0);
  owner.observe('error');
  expect(timers.size).toBe(0);
  state.held = true;
  owner.observe('disconnected');
  owner.cancel();
  expect(timers.size).toBe(0);
  owner.observe('connected');
  expect(state.adopted).toBe(1);
  state.held = false;
  owner.observe('connected');
  expect(state.adopted).toBe(1);
});

it('adopts the socket it is opening as soon as it connects, before the handshake ends', async () => {
  const { owner, state, fire } = harness();
  owner.observe('connecting');
  expect(state.adopted).toBe(0);
  owner.observe('disconnected');
  await fire();
  owner.observe('connecting');
  expect([state.adopted, state.connected]).toEqual([1, 0]);
  owner.observe('connected');
  expect([state.adopted, state.connected, state.released]).toEqual([2, 1, 0]);
});

it('releases a socket it opened once the call no longer holds it, and stops when the call ends', async () => {
  const { owner, state, timers, fire } = harness();
  owner.observe('disconnected');
  await fire();
  state.held = false;
  owner.observe('connected');
  expect(state.released).toBe(1);
  // Someone else's socket is never released.
  owner.observe('connected');
  expect(state.released).toBe(1);
  state.held = true;
  owner.observe('error');
  expect(timers.size).toBe(1);
  state.held = false;
  owner.callReleased();
  expect(timers.size).toBe(0);
});

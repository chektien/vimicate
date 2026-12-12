import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resumeAfterFailedProbe, SceneSocketGrace } from './sceneSocketGrace';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const client = () => ({ status: 'connected', connectionRevision: 3 });

it('keeps the socket through a short inactive interruption', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); const live = client();
  grace.suspend('inactive', live, disconnect);
  vi.advanceTimersByTime(29_000);
  expect(disconnect).not.toHaveBeenCalled();
  expect(grace.resume(live)).toBe(true);
  vi.advanceTimersByTime(60_000); expect(disconnect).not.toHaveBeenCalled();
});

it('disconnects at grace expiry, on background, and immediately for non-inactive or unconnected suspension', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn();
  grace.suspend('inactive', client(), disconnect);
  vi.advanceTimersByTime(30_000); expect(disconnect).toHaveBeenCalledOnce();
  expect(grace.resume(client())).toEqual(false);
  grace.suspend('inactive', client(), disconnect); grace.release(); expect(disconnect).toHaveBeenCalledTimes(2);
  grace.suspend('background', client(), disconnect); expect(disconnect).toHaveBeenCalledTimes(3);
  grace.suspend('inactive', { ...client(), status: 'disconnected' }, disconnect); expect(disconnect).toHaveBeenCalledTimes(4);
  grace.release(); expect(disconnect).toHaveBeenCalledTimes(4);
});

it('requires a fresh connection when the socket was replaced or dropped during the grace period', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); const live = client();
  grace.suspend('inactive', live, disconnect); live.connectionRevision = 4;
  expect(grace.resume(live)).toEqual(false);
  grace.suspend('inactive', client(), disconnect);
  expect(grace.resume({ ...client(), status: 'disconnected' })).toEqual(false);
  expect(disconnect).not.toHaveBeenCalled();
});

it('holds the socket through background with no grace timer while a call needs it, and lets go once the hold ends', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); const live = client(); let call = true;
  grace.suspend('background', live, disconnect, 30_000, () => call);
  grace.releaseUnlessHeld();
  vi.advanceTimersByTime(10 * 60_000);
  expect(disconnect).not.toHaveBeenCalled();
  // Coming back mid-call resumes the very same socket.
  expect(grace.resume(live)).toBe(true);
  grace.suspend('inactive', live, disconnect, 30_000, () => call);
  vi.advanceTimersByTime(60_000); expect(disconnect).not.toHaveBeenCalled();
  grace.releaseIfUnheld(); expect(disconnect).not.toHaveBeenCalled();
  call = false;
  grace.releaseIfUnheld(); expect(disconnect).toHaveBeenCalledOnce();
  // Without a call, background behaves as before.
  grace.suspend('background', live, disconnect, 30_000, () => call); expect(disconnect).toHaveBeenCalledTimes(2);
  grace.suspend('inactive', live, disconnect, 30_000, () => call); grace.releaseUnlessHeld(); expect(disconnect).toHaveBeenCalledTimes(3);
});

it('never disconnects a replacement socket when releasing a kept one', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); const live = client(); let call = true;
  grace.suspend('background', live, disconnect, 30_000, () => call);
  live.connectionRevision = 9; // the client replaced the socket meanwhile
  call = false; grace.releaseIfUnheld();
  expect(disconnect).not.toHaveBeenCalled();
  grace.suspend('inactive', live, disconnect); live.connectionRevision = 10;
  vi.advanceTimersByTime(30_000);
  expect(disconnect).not.toHaveBeenCalled();
});

it('after a failed resume probe keeps a socket carrying a live call, reconnects a quiet one, and leaves a replaced one alone', () => {
  const carrying = (carries: boolean) => ({ ...client(), talk: { live: true, carriesLiveCall: () => carries } });
  expect(resumeAfterFailedProbe(carrying(true), 3)).toBe('keep');
  expect(resumeAfterFailedProbe(carrying(false), 3)).toBe('reconnect');
  expect(resumeAfterFailedProbe(client(), 3)).toBe('reconnect');
  expect(resumeAfterFailedProbe(carrying(true), 2)).toBe('stale');
});

it('holds through background by default while the client says a call is live, and lets go when the call ends', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn();
  const talk = { live: true, listeners: new Set<() => void>(), onLiveChange(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; } };
  const live = { ...client(), talk };
  const stop = grace.watchCalls(talk);
  grace.suspend('background', live, disconnect);
  expect(disconnect).not.toHaveBeenCalled();
  talk.live = false; talk.listeners.forEach(listener => listener());
  expect(disconnect).toHaveBeenCalledOnce();
  stop(); expect(talk.listeners.size).toBe(0);
});

it('keeps a held call claim when its socket is down, and adopts the socket the call reconnects while away', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); let call = true;
  const live = { status: 'disconnected', connectionRevision: 3 };
  grace.suspend('background', live, disconnect, 30_000, () => call);
  expect(disconnect).not.toHaveBeenCalled();
  expect(grace.holdsCall()).toBe(true);
  // The call reconnects in the background; that socket is now the one held and resumed.
  Object.assign(live, { status: 'connected', connectionRevision: 5 });
  grace.adopt(live);
  expect(grace.resume(live)).toBe(true);
  // Away again: the call ends, and the adopted socket is the one released.
  grace.suspend('background', live, disconnect, 30_000, () => call);
  call = false;
  expect(grace.holdsCall()).toBe(false);
  grace.releaseIfUnheld();
  expect(disconnect).toHaveBeenCalledOnce();
});

it('adopts nothing without a held call', () => {
  const grace = new SceneSocketGrace(); const disconnect = vi.fn(); const live = client();
  grace.suspend('inactive', live, disconnect);
  live.connectionRevision = 4;
  grace.adopt(live);
  expect(grace.resume(live)).toBe(false);
});

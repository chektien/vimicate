// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import { gatewayResponseFailure } from './gatewayRequestDelivery';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));

import { useHostHealth, type HostHealthView } from './useHostHealth';

const health = (load5: number) => ({ schemaVersion: 1, sampledAt: 1, hostName: 'studiomac', load: [load5, load5, 10], cores: 14, memoryPressure: 'normal',
  gatewayStallMaxMs5m: 100, historyP90Ms5m: null, historySamples5m: 0, top: [], topStale: false });

describe('host health polling', () => {
  let root: Root; let container: HTMLDivElement;
  let view: HostHealthView; let renders: number;
  let status: GatewayStatus;
  let client: { status: GatewayStatus; connectionRevision: number; request: ReturnType<typeof vi.fn> };
  let replies: (() => unknown)[];
  let scene: HistoryPublicationAuthority;

  let rendered: HostHealthView[] = [];
  function Probe() { renders += 1; view = useHostHealth(client as unknown as OpenClawClient, status, { current: scene }); rendered.push(view); return null; }
  const render = () => act(async () => root.render(<Probe />));
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    renders = 0; view = null; status = 'connected'; replies = []; scene = new HistoryPublicationAuthority();
    client = { status: 'connected', connectionRevision: 1, request: vi.fn(async () => { const reply = replies.shift(); return reply ? reply() : health(5); }) };
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reads on activation and every 30 s, and a healthy host never re-renders the owner', async () => {
    await render(); await advance(0);
    expect(client.request).toHaveBeenCalledWith('vimicate.host.health', {}, 5000);
    const settled = renders;
    await advance(90_000);
    expect(client.request).toHaveBeenCalledTimes(4);
    expect(view).toBeNull();
    expect(renders).toBe(settled);
  });

  it('shows the segment when the host is loaded and clears it with hysteresis', async () => {
    replies.push(() => health(50), () => health(30));
    await render(); await advance(0);
    expect(view?.segment).toMatchObject({ text: 'load 50', tone: 'warning' });
    expect(view?.rows[0]).toEqual({ label: 'studiomac', value: 'load 50 / 50 / 10 (14 cores)   memory: normal' });
    await advance(30_000);
    expect(view?.segment.text).toBe('load 30');
    await advance(30_000);
    expect(view).toBeNull();
  });

  it('stops polling a plugin without the method until the next connection', async () => {
    replies.push(() => { throw gatewayResponseFailure({ code: 'INVALID_REQUEST', message: 'unknown method: vimicate.host.health' }); });
    await render(); await advance(0);
    await advance(120_000);
    expect(client.request).toHaveBeenCalledTimes(1);
    client.connectionRevision = 2; status = 'connecting'; client.status = 'connecting'; await render();
    status = 'connected'; client.status = 'connected'; await render(); await advance(0);
    expect(client.request).toHaveBeenCalledTimes(2);
  });

  it('holds one failed read, then clears; a disconnect clears at once', async () => {
    replies.push(() => health(60), () => { throw new Error('timed out'); }, () => { throw new Error('timed out'); }, () => health(60));
    await render(); await advance(0);
    expect(view?.segment.tone).toBe('warning');
    await advance(30_000); expect(view?.segment.tone).toBe('warning');
    await advance(30_000); expect(view).toBeNull();
    await advance(30_000); expect(view?.segment.tone).toBe('warning');
    status = 'disconnected'; client.status = 'disconnected'; await render();
    expect(view).toBeNull();
  });

  it('drops a reply that lands after the scene was suspended, and sends nothing while suspended', async () => {
    let release!: (value: unknown) => void;
    replies.push(() => new Promise((resolve) => { release = resolve; }));
    await render(); await advance(0);
    scene.suspend();
    await act(async () => { release(health(70)); });
    expect(view).toBeNull();
    const sent = client.request.mock.calls.length;
    await advance(60_000);
    expect(client.request).toHaveBeenCalledTimes(sent);
  });

  it('reads afresh on a quick resume even while the suspended read is still pending', async () => {
    let releaseFirst!: (value: unknown) => void;
    replies.push(() => new Promise((resolve) => { releaseFirst = resolve; }), () => health(60));
    await render(); await advance(0);
    expect(client.request).toHaveBeenCalledTimes(1);
    scene.suspend(); scene.resume();
    await advance(30_000);
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(view?.segment.text).toBe('load 60');
    await act(async () => { releaseFirst(health(5)); });
    expect(view?.segment.text, 'the retired reply is dropped').toBe('load 60');
  });

  it('treats a new socket as a new Gateway: hides the old reading on the very first render and reads at once', async () => {
    replies.push(() => health(60), () => health(5));
    await render(); await advance(0);
    expect(view?.segment.tone).toBe('warning');
    client.connectionRevision = 2;
    rendered = [];
    await render();
    expect(rendered[0], 'the very first render after the socket change').toBeNull();
    await advance(0);
    expect(client.request).toHaveBeenCalledTimes(2);
    expect(view).toBeNull();
  });

  it('names slow Gateway history reads, even with a quiet host', async () => {
    replies.push(() => ({ ...health(5), historyP90Ms5m: 6200, historySamples5m: 12 }));
    await render(); await advance(0);
    expect(view?.segment).toMatchObject({ text: 'gw slow', tone: 'critical' });
    expect(view?.rows[1]?.value).toContain('history p90 6.2 s');
  });
});

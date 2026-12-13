// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountKey } from './billingAccount';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import type { ProviderUsageRead } from './providerUsagePolicy';
import type { GatewayProfile } from './setupCode';

vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { billingAccountLabels: [{ gatewayOrigin: 'wss://gateway.example', profileId: 'anthropic:beta', label: 'secondary' }] } } } }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));

import { useProviderUsage } from './useProviderUsage';

const start = Date.UTC(2026, 10, 20, 11, 0, 0);
const profile: GatewayProfile = { endpoint: 'wss://gateway.example', credentialKind: 'deviceToken', credential: 'one', sessionKey: 'agent:main:direct:usage' };
const selection = [{ provider: 'anthropic', agentId: 'main', labels: ['primary'], keys: ['acct-primary'], explicitSingle: true }];

describe('provider usage follow-up reads', () => {
  let root: Root; let container: HTMLDivElement;
  let owner: ReturnType<typeof useProviderUsage> | null;
  let replies: (() => ProviderUsageRead)[];
  let client: { status: GatewayStatus; connectionRevision: number; providerUsage: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn> };
  let selectedKey = 'agent:main:direct:usage';
  let currentProfile: GatewayProfile;
  const scene = new HistoryPublicationAuthority();

  function Probe() { owner = useProviderUsage(client as unknown as OpenClawClient, currentProfile, 'connected', { current: scene }, selectedKey); return null; }
  const render = () => act(async () => root.render(<Probe />));
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const read = (updatedAt: number, extra: Partial<ProviderUsageRead> = {}): ProviderUsageRead => ({ payload: { updatedAt, providers: [] }, billing: selection, clockOffsetMs: 0, ...extra });

  // Load the label config module with real timers: a first dynamic import cannot settle under fake timers.
  beforeAll(async () => { await import('expo-constants'); });
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(start);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    replies = []; owner = null; currentProfile = profile;
    selectedKey = 'agent:main:direct:usage';
    client = { status: 'connected', connectionRevision: 1, providerUsage: vi.fn(async () => (replies.shift() ?? (() => read(Date.now())))()),
      request: vi.fn(async (_method: string, params: { routes: string[] }) => ({ sessions: params.routes.map((sessionKey) => sessionKey.endsWith('example-admin')
        ? { sessionKey, found: true, sessionId: 'admin-1', authProfileId: 'anthropic:beta', authProfileSource: 'user' } : { sessionKey, found: true, sessionId: 'usage-1' }) })) };
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('re-reads once the Gateway answers with an expired summary it is revalidating', async () => {
    replies.push(() => read(Date.now() - 61_000));
    await render(); await advance(0);
    expect(client.providerUsage).toHaveBeenCalledTimes(1);
    expect(owner!.state.snapshot?.billing).toEqual(selection);
    // The summary lapses 70 s after its refresh began, 9 s from now.
    await advance(8_999); expect(client.providerUsage).toHaveBeenCalledTimes(1);
    await advance(1); expect(client.providerUsage).toHaveBeenCalledTimes(2);
    // The revalidated summary is current, so nothing waits on the next poll.
    await advance(30_000); expect(client.providerUsage).toHaveBeenCalledTimes(2);
  });

  it('bounds follow-ups when the Gateway keeps answering with expired summaries', async () => {
    for (let index = 0; index < 5; index += 1) replies.push(() => read(Date.now() - 120_000));
    await render(); await advance(0);
    await advance(20_000);
    expect(client.providerUsage).toHaveBeenCalledTimes(4);
  });

  it('after a turn, re-reads once when the host Antigravity reading predates it, and not when it does not', async () => {
    // usage.status is current throughout, so only the Antigravity reading can ask for a follow-up.
    replies.push(() => read(Date.now()));
    await render(); await advance(0);
    await advance(10_000);
    // The host answers from a run that started 10 s ago, before the turn ended now.
    const preTurn = Date.now() - 10_000;
    replies.push(() => read(Date.now(), { antigravityObservedAt: preTurn }));
    owner!.noteTurnEnded({ sessionKey: 'agent:main:direct:usage', runId: 'agy-1' }); await advance(0);
    expect(client.providerUsage).toHaveBeenCalledTimes(2);
    // The host reuses that run for 30 s from its start; ask 3 s after that, 23 s from now.
    replies.push(() => read(Date.now(), { antigravityObservedAt: Date.now() }));
    await advance(22_999); expect(client.providerUsage).toHaveBeenCalledTimes(2);
    await advance(1); expect(client.providerUsage).toHaveBeenCalledTimes(3);
    // That reading started after the turn ended, so nothing further waits on it before the next 60 s poll.
    await advance(26_999); expect(client.providerUsage).toHaveBeenCalledTimes(3);
  });

  it('after a turn, waits out a cached pre-turn summary instead of showing it as current', async () => {
    // The Gateway summary was already 30 s old, still inside its cache lifetime.
    const cachedAt = Date.now() - 30_000;
    replies.push(() => read(cachedAt));
    await render(); await advance(0);
    expect(client.providerUsage).toHaveBeenCalledTimes(1);
    await advance(10_000);
    replies.push(() => read(cachedAt));
    owner!.noteTurnEnded({ sessionKey: 'agent:main:direct:usage', runId: 'run-1' }); await advance(0);
    expect(client.providerUsage).toHaveBeenCalledTimes(2);
    // A replayed terminal frame for the same run does not read again.
    owner!.noteTurnEnded({ sessionKey: 'agent:main:direct:usage', runId: 'run-1' }); await advance(0);
    expect(client.providerUsage).toHaveBeenCalledTimes(2);
    // That summary has certainly lapsed by cachedAt + 70 s, 30 s from now: ask then, not at the next poll.
    await advance(29_999); expect(client.providerUsage).toHaveBeenCalledTimes(2);
    await advance(1); expect(client.providerUsage).toHaveBeenCalledTimes(3);
  });

  it('cancels a pending follow-up when the paired account changes', async () => {
    replies.push(() => read(Date.now() - 61_000));
    await render(); await advance(0);
    currentProfile = { ...profile, credential: 'two' };
    await render(); await advance(0);
    const calls = client.providerUsage.mock.calls.length;
    await advance(5_000);
    expect(client.providerUsage).toHaveBeenCalledTimes(calls);
  });

  it('does not let a scheduled follow-up send on a replacement socket', async () => {
    replies.push(() => read(Date.now() - 61_000));
    await render(); await advance(0);
    client.connectionRevision = 2;
    await advance(10_000);
    expect(client.providerUsage).toHaveBeenCalledTimes(1);
  });

  it("reads the selected thread's own pin on selection and keeps earlier threads' pins", async () => {
    await render(); await advance(1_000);
    expect(owner!.state.pins).toEqual({ 'agent:main:direct:usage': { sessionId: 'usage-1', pin: null, readAt: expect.any(Number) } });
    selectedKey = 'agent:main:direct:usage:project:example-admin';
    await render(); await advance(1_000);
    expect(owner!.state.pins).toEqual({
      'agent:main:direct:usage': { sessionId: 'usage-1', pin: null, readAt: expect.any(Number) },
      'agent:main:direct:usage:project:example-admin': { sessionId: 'admin-1', pin: { provider: 'anthropic', label: 'secondary', key: accountKey('anthropic:beta', 'main') }, readAt: expect.any(Number) },
    });
    // A pin read never starts a provider refresh.
    expect(client.request.mock.calls.every(([method]) => method === 'vimicate.billing.read')).toBe(true);
  });

  it('clears a pin when its refresh fails and coalesces A to B to A into one read per thread', async () => {
    await render(); await advance(1_000);
    expect(owner!.state.pins?.['agent:main:direct:usage']).toBeDefined();
    client.request.mockRejectedValueOnce(new Error('plugin unavailable'));
    await act(async () => { await owner!.refresh(); }); await advance(1_000);
    expect(owner!.state.pins?.['agent:main:direct:usage']).toBeUndefined();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    client.request.mockImplementation(async (_method: string, params: { routes: string[] }) => { await held; return { sessions: params.routes.map((sessionKey) => ({ sessionKey, found: true, sessionId: 'usage-1' })) }; });
    const before = client.request.mock.calls.length;
    selectedKey = 'agent:main:direct:other'; await render(); await advance(0);
    selectedKey = 'agent:main:direct:usage'; await render(); await advance(0);
    selectedKey = 'agent:main:direct:other'; await render(); await advance(0);
    // One read per thread is in flight; reselecting does not start another.
    expect(client.request.mock.calls.length - before).toBeLessThanOrEqual(2);
    release(); await advance(1_000);
  });

  it('polls every minute so a switch made elsewhere shows without a manual refresh', async () => {
    await render(); await advance(0);
    await advance(60_000);
    expect(client.providerUsage).toHaveBeenCalledTimes(2);
  });
});

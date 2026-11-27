// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { OpenClawClient } from './OpenClawClient';
import { billingForProject } from './billingAccount';
import { providerQuotaForProject } from './providerQuota';
import { readUsage } from './providerUsagePolicy';
import type { GatewayProfile } from './setupCode';

vi.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } }));
import { useProviderUsage } from './useProviderUsage';

/**
 * Behavioral model of the installed Gateway usage cache
 * (models-auth-status-usage-cache): one slot per agent, keyed by credentials
 * and caller; `updatedAt` stamped when a provider refresh starts; the slot
 * expires 60 s after the refresh completes; a newer refresh replaces the
 * in-flight one, which then does not publish; `usage.status` serves an expired
 * slot while revalidating; `models.authStatus` refreshes under its own key.
 * The provider reports quota as of the request (refresh start), and every
 * Gateway timestamp is on its own, possibly skewed, clock.
 */
class GatewayUsageModel {
  account: 'fixture-home' | 'work' = 'fixture-home';
  usedPercent = { 'fixture-home': 93, work: 8 };
  fetches = 0;
  /** Device time the last published refresh completed. */
  publishedAt = 0;
  private slot: { key: string; summary: Record<string, unknown>; refreshedAt: number } | null = null;
  private active: { key: string; promise: Promise<Record<string, unknown>> } | null = null;
  /** `sharedKey`: both RPCs report the same provider set, so they share one cache key. */
  constructor(private refreshMs: number, private skewMs = 0, private sharedKey = false) {}
  private key(caller: string) { return `${this.sharedKey ? 'shared' : caller}:${this.account}`; }
  private now() { return Date.now() + this.skewMs; }
  request = async (method: string) => method === 'usage.status' ? this.usageStatus() : this.authStatus();
  private matching(key: string) { return this.slot?.key === key ? this.slot : null; }
  private expired(slot: { refreshedAt: number } | null) { return !slot || this.now() - slot.refreshedAt >= 60_000; }
  private refresh(key: string) {
    if (this.active?.key === key) return this.active.promise;
    const startedAt = this.now(); const usedPercent = this.usedPercent[this.account]; this.fetches += 1;
    const entry = { key, promise: new Promise<Record<string, unknown>>((resolve) => setTimeout(() => {
      const summary = { updatedAt: startedAt, providers: [{ provider: 'anthropic', windows: [{ label: 'Week', usedPercent }] }] };
      if (this.active === entry) { this.slot = { key, summary, refreshedAt: this.now() }; this.active = null; this.publishedAt = Date.now(); }
      resolve(summary);
    }, this.refreshMs)) };
    this.active = entry;
    return entry.promise;
  }
  private async usageStatus() {
    const key = this.key('usage'); const slot = this.matching(key);
    if (slot && !this.expired(slot)) return slot.summary;
    const pending = this.refresh(key);
    return slot ? slot.summary : await pending;
  }
  private async authStatus() {
    const key = this.key('auth');
    if (this.expired(this.matching(key))) void this.refresh(key);
    return { ts: this.now(), providers: [{ provider: 'anthropic', profileOrder: [`anthropic:${this.account}`], profiles: [{ profileId: 'anthropic:fixture-home', type: 'token', status: 'static' }, { profileId: 'anthropic:work', type: 'token', status: 'static' }] }] };
  }
}

const endpoint = 'wss://gateway.example';
const labels = [{ gatewayOrigin: endpoint, profileId: 'anthropic:fixture-home', label: 'home' }, { gatewayOrigin: endpoint, profileId: 'anthropic:work', label: 'work' }];
const profile: GatewayProfile = { endpoint, credentialKind: 'deviceToken', credential: 'one', sessionKey: 'agent:main:direct:usage' };
/** The shipping policy, so every scenario exercises the weekly-only read path. */
const policies = [{ gatewayOrigin: endpoint, provider: 'anthropic', profileId: 'anthropic:fixture-home' }];
const project = { agentRuntime: 'claude-cli', model: 'claude-opus-5-5', sessionKey: 'agent:main:direct:usage' } as never;

describe.each([[1_000, 0, false], [8_000, 0, false], [4_000, 30_000, false], [4_000, -30_000, false], [4_000, 0, true], [4_000, 30_000, true]] as const)('displayed quota against the Gateway cache model (refresh %i ms, Gateway clock %i ms off, shared key %s)', (refreshMs, skewMs, sharedKey) => {
  let root: Root; let container: HTMLDivElement; let gateway: GatewayUsageModel;
  let owner: ReturnType<typeof useProviderUsage> | null = null;
  const scene = new HistoryPublicationAuthority();
  const client = { status: 'connected', connectionRevision: 1, providerUsage: (owns?: () => boolean, agentId?: string) => readUsage(gateway.request, endpoint, policies, Date.now(), labels, owns, agentId) };
  function Probe() { owner = useProviderUsage(client as unknown as OpenClawClient, profile, 'connected', { current: scene }); return null; }
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const shown = () => ({ quota: providerQuotaForProject(owner!.state, project, Date.now(), 'connected')?.text.replace(/^last known [^·]+· /, ''), account: billingForProject(owner!.state.snapshot, project, 'connected', Date.now(), null)?.text });

  beforeEach(async () => {
    vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 20, 11, 0)); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    gateway = new GatewayUsageModel(refreshMs, skewMs, sharedKey);
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<Probe />));
    await advance(3 * 60_000);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('shows the new account and its quota within about a minute of a switch', async () => {
    expect(shown()).toEqual({ quota: 'Week 7%', account: 'home' });
    gateway.account = 'work';
    let elapsed = 0;
    while (shown().account !== 'work' || shown().quota !== 'Week 92%') { await advance(1_000); elapsed += 1_000; if (elapsed > 90_000) break; }
    expect(shown()).toEqual({ quota: 'Week 92%', account: 'work' });
    expect(elapsed).toBeLessThanOrEqual(60_000 + refreshMs + 1_000);
  });

  it('shows quota a finished turn consumed without waiting a whole extra poll', async () => {
    gateway.usedPercent['fixture-home'] = 95;
    owner!.noteTurnEnded({ sessionKey: profile.sessionKey, runId: 'run-1' });
    let elapsed = 0;
    while (shown().quota !== 'Week 5%') { await advance(1_000); elapsed += 1_000; if (elapsed > 150_000) break; }
    expect(shown().quota).toBe('Week 5%');
    expect(elapsed).toBeLessThanOrEqual(80_000);
  });

  it('coalesces a burst of finished turns instead of restarting Gateway refreshes', async () => {
    const before = gateway.fetches;
    gateway.usedPercent['fixture-home'] = 97;
    for (let index = 0; index < 10; index += 1) {
      owner!.noteTurnEnded({ sessionKey: profile.sessionKey, runId: `burst-${index}` });
      await advance(1_000);
    }
    expect(gateway.fetches - before).toBeLessThanOrEqual(4);
    let elapsed = 0;
    while (shown().quota !== 'Week 3%') { await advance(1_000); elapsed += 1_000; if (elapsed > 150_000) break; }
    expect(shown().quota).toBe('Week 3%');
    expect(elapsed).toBeLessThanOrEqual(80_000);
  });

  it('keeps upstream provider refreshes to about two a minute while idle', async () => {
    const before = gateway.fetches;
    await advance(10 * 60_000);
    expect(gateway.fetches - before).toBeLessThanOrEqual(22);
  });
});

describe('displayed quota with a Gateway clock ahead of the device', () => {
  it.each([false, true])('still re-reads a summary taken just before a turn, judged on one clock (shared key %s)', async (sharedKey) => {
    vi.useFakeTimers(); vi.setSystemTime(Date.UTC(2026, 10, 20, 11, 0)); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const gateway = new GatewayUsageModel(2_000, 30_000, sharedKey);
    let owner: ReturnType<typeof useProviderUsage> | null = null;
    const scene = new HistoryPublicationAuthority();
    const client = { status: 'connected', connectionRevision: 1, providerUsage: (owns?: () => boolean, agentId?: string) => readUsage(gateway.request, endpoint, policies, Date.now(), labels, owns, agentId) };
    function Probe() { owner = useProviderUsage(client as unknown as OpenClawClient, profile, 'connected', { current: scene }); return null; }
    const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const quota = () => providerQuotaForProject(owner!.state, project, Date.now(), 'connected')?.text.replace(/^last known [^·]+· /, '');
    try {
      await act(async () => root.render(<Probe />));
      await advance(3 * 60_000);
      // Align to a usage summary that has just been published, then end a turn 10 s later.
      const published = gateway.publishedAt;
      while (gateway.publishedAt === published) await advance(500);
      await advance(10_000);
      gateway.usedPercent['fixture-home'] = 96;
      owner!.noteTurnEnded({ sessionKey: profile.sessionKey, runId: 'skewed' });
      let elapsed = 0;
      while (quota() !== 'Week 4%') { await advance(1_000); elapsed += 1_000; if (elapsed > 180_000) break; }
      expect(quota()).toBe('Week 4%');
      expect(elapsed).toBeLessThanOrEqual(80_000);
    } finally {
      await act(async () => root.unmount()); container.remove(); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
    }
  });
});

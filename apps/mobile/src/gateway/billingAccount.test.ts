import { describe, expect, it, vi } from 'vitest';
import { billingForProject, billingLabelsFor, billingSelections } from './billingAccount';
import { readUsage } from './providerUsagePolicy';
import { providerChrome } from './providerChrome';

const now = Date.UTC(2026, 10, 20, 11, 20);
const endpoint = 'wss://home.example/socket';
const labels = [
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:fixture-home', label: 'home' },
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:work', label: 'work' },
  { gatewayOrigin: 'wss://other.example', profileId: 'openai:me@example.com', label: 'elsewhere' },
];
const anthropic = (profileOrder?: unknown) => ({
  provider: 'anthropic', ...(profileOrder === undefined ? {} : { profileOrder }),
  profiles: [{ profileId: 'anthropic:fixture-home', type: 'token', status: 'static' }, { profileId: 'anthropic:work', type: 'token', status: 'static' }],
});
const openai = { provider: 'openai', profiles: [{ profileId: 'openai:me@example.com', type: 'oauth', status: 'ok' }] };
const auth = (...providers: unknown[]) => ({ ts: now, providers });
const claude = { agentRuntime: 'claude-cli', model: 'claude-opus-5-5', sessionKey: 'agent:main:direct:vimicate-ios', sessionId: 'app-1' } as never;
const codex = { agentRuntime: 'codex', model: 'gpt-6.2-sol', sessionKey: 'agent:main:direct:vimicate-ios:project:x' } as never;
const snapshot = (identity: unknown, receivedAt = now, configured: unknown = labels) => ({ billing: billingSelections(identity, billingLabelsFor(endpoint, configured), now, 'main'), receivedAt });

describe('configured billing account', () => {
  it('names the single account a fail-closed Claude order bills to', () => {
    expect(billingForProject(snapshot(auth(anthropic(['anthropic:fixture-home']))), claude, 'connected', now, null)).toEqual({
      text: 'home', pinned: false, tone: 'normal', accessibilityLabel: 'Billing account home',
    });
  });

  it("shows no chip for another agent's conversation, whose order may differ", () => {
    expect(billingForProject(snapshot(auth(anthropic(['anthropic:fixture-home']))), { agentRuntime: 'claude-cli', sessionKey: 'agent:other:direct:x' } as never, 'connected', now, null)).toBeNull();
  });

  it('names no account for a thread without a pin when the order lists several, as managed Claude CLI refuses that run', () => {
    expect(billingForProject(snapshot(auth(anthropic(['anthropic:work', 'anthropic:fixture-home']))), claude, 'connected', now, null)).toBeNull();
  });

  it("prefers the thread's own pin over the configured order", () => {
    const order = snapshot(auth(anthropic(['anthropic:fixture-home'])));
    expect(billingForProject(order, claude, 'connected', now, { provider: 'anthropic', label: 'homework' })).toEqual({
      text: 'homework', pinned: true, tone: 'normal', accessibilityLabel: 'Billing account homework, pinned to this thread',
    });
    // A pin for another provider says nothing about this runtime's account.
    expect(billingForProject(order, claude, 'connected', now, { provider: 'openai', label: 'account' })).toBeNull();
  });

  it("shows no account while the thread's pin is unknown, rather than guessing from the order", () => {
    expect(billingForProject(snapshot(auth(anthropic(['anthropic:fixture-home']))), claude, 'connected', now)).toBeNull();
  });

  it('is generic across runtimes and never shows an email from any label source', () => {
    // The label configured for another Gateway does not apply here.
    // An email-shaped id becomes the generic label, which names no account and is hidden.
    expect(billingForProject(snapshot(auth(anthropic(['anthropic:fixture-home']), openai)), codex, 'connected', now, null)).toBeNull();
    const copied = [{ gatewayOrigin: 'wss://home.example', profileId: 'openai:me@example.com', label: 'me@example.com' }];
    expect(billingForProject(snapshot(auth(openai), now, copied), codex, 'connected', now, null)).toBeNull();
    expect(billingSelections(auth({ provider: 'openai', profiles: [{ profileId: 'openai:pro' }] }), new Map(), now, 'main')![0]!.labels).toEqual(['pro']);
    // An id not qualified by the row's own provider is not a label.
    expect(billingSelections(auth({ provider: 'openai', profiles: [{ profileId: 'billing-key' }] }), new Map(), now, 'main')![0]!.labels).toEqual(['account']);
    expect(billingSelections(auth({ provider: 'anthropic', profiles: [{ profileId: 'opaque:billing-key' }] }), new Map(), now, 'main')![0]!.labels).toEqual(['account']);
    expect(billingSelections(auth({ provider: 'openai-codex', profiles: [{ profileId: 'codex:pro' }] }), new Map(), now, 'main')![0]!.labels).toEqual(['pro']);
  });

  it('prefers a configured label, then the Gateway display name, then the profile name', () => {
    const named = auth({ provider: 'anthropic', profileOrder: ['anthropic:fixture-home', 'anthropic:other', 'anthropic:third'], profiles: [
      { profileId: 'anthropic:fixture-home', displayName: 'Personal' }, { profileId: 'anthropic:other', displayName: 'Lab Max subscription' }, { profileId: 'anthropic:third', displayName: 'x@y.z' },
    ] });
    expect(billingSelections(named, billingLabelsFor(endpoint, labels), now, 'main')![0]!.labels).toEqual(['home', 'Lab Max subs', 'third']);
  });

  it('keeps raw profile ids out of the selection it hands to the UI', () => {
    expect(JSON.stringify(snapshot(auth(anthropic(['anthropic:fixture-home']), openai)).billing)).not.toMatch(/anthropic:|@/);
  });

  it.each([['anthropic:fixture-home', 7], 'anthropic:fixture-home', ['anthropic:fixture-home', ''], null])('names no account for a malformed order %j', (order) => {
    expect(billingForProject(snapshot(auth(anthropic(order))), claude, 'connected', now, null)).toBeNull();
  });

  it.each([
    ['no order with a single saved credential', { provider: 'anthropic', profiles: [{ profileId: 'anthropic:fixture-home' }] }],
    ['an order repeating one profile', anthropic(['anthropic:fixture-home', 'anthropic:fixture-home'])],
    ['an order of the native CLI profile', { provider: 'anthropic', profileOrder: ['anthropic:claude-cli'], profiles: [{ profileId: 'anthropic:claude-cli' }] }],
  ])('names no Claude CLI account for %s, which managed Claude CLI refuses', (_, row) => {
    expect(billingForProject(snapshot(auth(row)), claude, 'connected', now, null)).toBeNull();
  });

  it('accepts a lone saved credential for a runtime without the managed Claude CLI rule', () => {
    const single = auth({ provider: 'openai', profiles: [{ profileId: 'openai:pro' }] });
    expect(billingForProject(snapshot(single), codex, 'connected', now, null)).toMatchObject({ text: 'pro' });
  });

  it('names no account when several credentials have no configured order', () => {
    // Some runtimes (managed Claude CLI) refuse to run then, so "auto" would overstate it.
    expect(billingForProject(snapshot(auth(anthropic())), claude, 'connected', now, null)).toBeNull();
  });

  it('never matches an unscoped read to an unscoped conversation', () => {
    const unscoped = { billing: billingSelections(auth(anthropic(['anthropic:fixture-home'])), new Map(), now, ''), receivedAt: now };
    expect(billingForProject(unscoped, { agentRuntime: 'claude-cli', sessionKey: 'local-session' } as never, 'connected', now, null)).toBeNull();
  });

  it('honours an explicit empty order instead of inferring the only saved account', () => {
    const single = auth({ provider: 'anthropic', profileOrder: [], profiles: [{ profileId: 'anthropic:fixture-home' }] });
    expect(billingForProject(snapshot(single), claude, 'connected', now, null)).toBeNull();
  });

  it('dims the last known account while offline and drops it with the quota horizon', () => {
    const known = snapshot(auth(anthropic(['anthropic:fixture-home'])));
    expect(billingForProject(known, claude, 'disconnected', now, null)).toMatchObject({ text: 'home', tone: 'offline' });
    expect(billingForProject({ ...known, receivedAt: now - 10 * 60 * 1000 - 1 }, claude, 'connected', now, null)).toBeNull();
  });

  it.each([null, {}, { ts: now - 61_000, providers: [] }, { ts: now, providers: null }])('shows nothing it cannot read %#', (identity) => {
    expect(billingForProject(snapshot(identity), claude, 'connected', now, null)).toBeNull();
  });

  it('reads the labelled selection once, just before usage', async () => {
    const request = vi.fn(async (method: string) => method === 'usage.status' ? { updatedAt: now, providers: [] } : auth(anthropic(['anthropic:fixture-home'])));
    const read = await readUsage(request, endpoint, [], now, labels);
    expect(read.billing).toEqual([{ provider: 'anthropic', agentId: '', labels: ['home'], explicitSingle: true }]);
    expect(request.mock.calls.map((call) => call[0])).toEqual(['models.authStatus', 'usage.status']);
  });

  it('keeps usage but names no account when an older Gateway lacks auth status', async () => {
    const request = vi.fn(async (method: string) => { if (method === 'usage.status') return { providers: [] }; throw new Error('unknown method'); });
    expect(await readUsage(request, endpoint, [], now, labels)).toEqual({ payload: { providers: [] }, billing: null, clockOffsetMs: 0 });
  });

  it('pairs the chip with the quota from one snapshot, and names no account for a fixture quota', () => {
    const usage = { phase: 'ready' as const, pins: { 'agent:main:direct:vimicate-ios': { sessionId: 'app-1', pin: null, readAt: now } }, snapshot: { payload: { updatedAt: now, providers: [{ provider: 'anthropic', windows: [{ label: 'Week', usedPercent: 93 }] }] }, ...snapshot(auth(anthropic(['anthropic:fixture-home']))) } };
    expect(providerChrome(usage, claude, 'connected', undefined, now)).toEqual({
      quota: { provider: 'anthropic', text: 'Week 7%', tone: 'warning' },
      billing: { text: 'home', pinned: false, tone: 'normal', accessibilityLabel: 'Billing account home' },
    });
    // A pin read for an earlier generation of the same route is unknown for the current one.
    const replaced = { ...usage, pins: { 'agent:main:direct:vimicate-ios': { sessionId: 'app-0', pin: { provider: 'anthropic', label: 'homework' }, readAt: now } } };
    expect(providerChrome(replaced, claude, 'connected', undefined, now).billing).toBeNull();
    const fixture = { provider: 'openai', text: '5h 75%', tone: 'normal' as const };
    expect(providerChrome(usage, claude, 'connected', fixture, now)).toEqual({ quota: fixture, billing: null });
  });
});

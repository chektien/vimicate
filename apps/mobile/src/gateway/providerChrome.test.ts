import { describe, expect, it, vi } from 'vitest';
import { accountKey } from './billingAccount';
import { providerChrome } from './providerChrome';
import { readUsage } from './providerUsagePolicy';
import { mergeSessionPins, readSessionBilling } from './sessionBilling';
import type { ProviderUsageState } from './providerQuota';

const now = Date.UTC(2026, 11, 6, 0, 30);
const endpoint = 'wss://home.example/socket';
const labels = [
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:alpha', label: 'alpha' },
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:beta', label: 'beta' },
];
const reading = (extra: Record<string, unknown>) => ({
  provider: 'anthropic', observedAt: now - 30000, source: 'cli-rate-limit-event', ...extra,
  windows: [{ label: '5h', usedPercent: 17, resetAt: now + 7200000 }, { label: 'Week', usedPercent: 19 }],
});
const PLAIN = '5h 83% 2h · Week 81%';
/** What the Gateway says about whose quota a reading is. */
const named = (profileId: string, observedFromOtherProfile = false) => ({ quotaAuthProfileId: profileId, observedFromOtherProfile });

const anthropicAuth = (order: string[], profiles: Record<string, unknown>[] = order.map((profileId) => ({ profileId }))) => ({
  ts: now, providers: [{ provider: 'anthropic', profileOrder: order, profiles: profiles.map((profile) => ({ type: 'token', status: 'static', ...profile })) }],
});

type Footer = {
  configured?: unknown;
  auth?: unknown;
  /** Ownership fields on the Anthropic reading. Omitted: an older Gateway that names no account. */
  identity?: Record<string, unknown>;
  /** The agent usage.status read. null: omitted. Default `main`, the only agent it reads. */
  usageAgent?: string | null;
  /** The selected thread's agent. Default `main`. */
  thread?: string;
  /** The thread's user pin. Omitted: the thread has no user pin. */
  pin?: string;
  policies?: unknown[];
};

/** The real read path: auth and usage through `readUsage`, the thread's pin through
 * `readSessionBilling`, then the footer. */
async function footer(options: Footer = {}) {
  const configured = options.configured ?? labels;
  const agent = options.thread ?? 'main';
  const sessionKey = `agent:${agent}:direct:vimicate-ios`;
  const project = { agentRuntime: 'claude-cli', model: 'claude-opus-5-5', sessionKey, sessionId: 'app-1' } as never;
  const usageAgent = options.usageAgent === undefined ? 'main' : options.usageAgent;
  const status = { updatedAt: now, ...(usageAgent === null ? {} : { agentId: usageAgent }), providers: [reading(options.identity ?? {})] };
  const usageRequest = vi.fn(async (method: string) => method === 'usage.status' ? status : options.auth ?? null);
  const read = await readUsage(usageRequest, endpoint, options.policies ?? [], now, configured, () => true, agent);
  const row = options.pin === undefined
    ? { sessionKey, found: true, sessionId: 'app-1' }
    : { sessionKey, found: true, sessionId: 'app-1', authProfileId: options.pin, authProfileSource: 'user' };
  const pins = mergeSessionPins({}, (await readSessionBilling(async () => ({ sessions: [row] }), endpoint, [sessionKey], configured))!, now);
  const state: ProviderUsageState = { phase: 'ready', snapshot: { payload: read.payload, billing: read.billing, receivedAt: now }, pins };
  const chrome = providerChrome(state, project, 'connected', undefined, now);
  return { read, state, chrome, quota: chrome.quota?.text, provider: (read.payload.providers as Record<string, unknown>[])[0]! };
}

describe('every Claude reading names its account', () => {
  it("withholds the resolved account's own reading beside a pin on another account", async () => {
    const { chrome, quota } = await footer({ identity: named('anthropic:gamma'), pin: 'anthropic:delta' });
    expect(chrome.billing?.text).toBe('delta');
    expect(quota).toBe('quota unavailable');
    expect(chrome.quota?.tone).toBe('unavailable');
  });

  it("labels a resolved reading when the thread's account is unknown and shows it plainly on that account (born red against round 4)", async () => {
    expect((await footer({ identity: named('anthropic:gamma') })).quota).toBe(`gamma · ${PLAIN}`);
    expect((await footer({ identity: named('anthropic:gamma'), pin: 'anthropic:gamma' })).quota).toBe(PLAIN);
    // An unpinned thread whose order bills that one account.
    expect((await footer({ identity: named('anthropic:beta'), auth: anthropicAuth(['anthropic:beta']) })).quota).toBe(PLAIN);
    expect((await footer({ identity: named('anthropic:beta'), auth: anthropicAuth(['anthropic:alpha']) })).quota).toBe('quota unavailable');
  });

  it('never shows an identified reading whose id was withheld beside a known account, nor unlabelled', async () => {
    for (const identity of [{ observedFromOtherProfile: false }, { observedFromOtherProfile: true }]) {
      expect((await footer({ identity, pin: 'anthropic:beta' })).quota).toBe('quota unavailable');
      expect((await footer({ identity })).quota).toBe('quota unavailable');
    }
  });

  it("keeps today's display when an older Gateway names no account", async () => {
    expect((await footer({ pin: 'anthropic:beta' })).quota).toBe(PLAIN);
    expect((await footer({ usageAgent: null })).quota).toBe(PLAIN);
    expect((await footer({ thread: 'second', pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
  });

  it('keeps a reader label and a private key, never the raw profile id', async () => {
    const { provider, read } = await footer({ identity: named('anthropic:alpha', true) });
    expect(provider.quotaAccount).toBe('alpha');
    expect(provider.quotaAccountKey).toBe(accountKey('anthropic:alpha', 'main'));
    for (const raw of ['quotaAuthProfileId', 'observedFromOtherProfile', 'observedAuthProfileId']) expect(provider).not.toHaveProperty(raw);
    expect(JSON.stringify(read.payload)).not.toContain('anthropic:alpha');
  });

  it('marks a withheld or email-bearing account as unnamed', async () => {
    for (const identity of [{ observedFromOtherProfile: true }, { quotaAuthProfileId: 'anthropic:me@example.com', observedFromOtherProfile: false }]) {
      const { provider } = await footer({ identity });
      expect(provider.quotaAccount).toBe('');
      expect(JSON.stringify(provider)).not.toContain('example.com');
    }
  });
});

describe("another profile's Claude quota", () => {
  it('withholds it on a thread whose account is known and different', async () => {
    expect((await footer({ identity: named('anthropic:alpha', true), pin: 'anthropic:beta' })).quota).toBe('quota unavailable');
  });

  it('shows it plainly on a thread that bills that account', async () => {
    expect((await footer({ identity: named('anthropic:alpha', true), pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
  });

  it("labels it when the thread's account is unknown", async () => {
    expect((await footer({ identity: named('anthropic:alpha', true) })).quota).toBe(`alpha · ${PLAIN}`);
  });

  it('fails closed for a raw field that never went through readUsage, and never matches on a label alone', () => {
    const sessionKey = 'agent:main:direct:vimicate-ios';
    const project = { agentRuntime: 'claude-cli', model: 'claude-opus-5-5', sessionKey, sessionId: 'app-1' } as never;
    const pin = { provider: 'anthropic', label: 'alpha', key: accountKey('anthropic:alpha', 'main') };
    const state = (extra: Record<string, unknown>, withPin: boolean): ProviderUsageState => ({
      phase: 'ready', snapshot: { payload: { updatedAt: now, agentId: 'main', providers: [reading(extra)] }, receivedAt: now, billing: null },
      ...(withPin ? { pins: { [sessionKey]: { sessionId: 'app-1', pin, readAt: now } } } : {}),
    });
    for (const extra of [{ quotaAccount: '' }, { observedFromOtherProfile: false }, { quotaAuthProfileId: 'anthropic:alpha' }, { quotaAccount: 'account' }, { observedAuthProfileId: 'anthropic:alpha' }]) {
      expect(providerChrome(state(extra, false), project, 'connected', undefined, now).quota?.text).toBe('quota unavailable');
      expect(providerChrome(state(extra, true), project, 'connected', undefined, now).quota?.text).toBe('quota unavailable');
    }
    expect(providerChrome(state({ quotaAccount: 'alpha' }, true), project, 'connected', undefined, now).quota?.text).toBe('quota unavailable');
  });
});

describe("a usage reading belongs to the agent whose auth store it read", () => {
  it("never matches a thread of another agent pinned to the same profile id (born red against round 4)", async () => {
    const other = await footer({ thread: 'second', usageAgent: 'main', identity: named('anthropic:alpha', true), pin: 'anthropic:alpha' });
    expect(other.chrome.billing?.text).toBe('alpha');
    expect(other.quota).toBe('quota unavailable');
    expect((await footer({ thread: 'second', usageAgent: 'main', identity: named('anthropic:alpha'), pin: 'anthropic:alpha' })).quota).toBe('quota unavailable');
    expect((await footer({ thread: 'main', usageAgent: 'main', identity: named('anthropic:alpha', true), pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
  });

  it("never matches an unpinned thread of another agent whose order bills the same profile id (born red against round 4)", async () => {
    const other = await footer({ thread: 'second', identity: named('anthropic:alpha', true), auth: anthropicAuth(['anthropic:alpha']) });
    expect(other.chrome.billing).toMatchObject({ text: 'alpha', pinned: false });
    expect(other.quota).toBe('quota unavailable');
  });

  it("labels the reading on a thread of another agent whose account is unknown", async () => {
    expect((await footer({ thread: 'second', identity: named('anthropic:alpha') })).quota).toBe(`alpha · ${PLAIN}`);
  });

  it('normalises the agent id as the runtime does, so a configured Main matches its main threads (born red against round 5)', async () => {
    expect((await footer({ usageAgent: 'Main', identity: named('anthropic:alpha', true), pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
    expect((await footer({ thread: 'Main', identity: named('anthropic:alpha', true), pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
    expect((await footer({ usageAgent: 'Main', identity: named('anthropic:beta'), auth: anthropicAuth(['anthropic:beta']) })).quota).toBe(PLAIN);
    expect((await footer({ thread: 'Main', identity: named('anthropic:beta'), auth: anthropicAuth(['anthropic:beta']) })).quota).toBe(PLAIN);
    expect((await footer({ usageAgent: 'Agent Two', thread: 'agent-two', identity: named('anthropic:alpha'), pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
    // Normalising never merges two agents.
    expect((await footer({ usageAgent: 'Main', thread: 'second', identity: named('anthropic:alpha'), pin: 'anthropic:alpha' })).quota).toBe('quota unavailable');
  });

  it('keeps the legacy display for a reading a current Gateway could not place, which carries an agent but no ownership field', async () => {
    expect((await footer({ usageAgent: 'main', pin: 'anthropic:beta' })).quota).toBe(PLAIN);
    expect((await footer({ usageAgent: 'main', thread: 'second', pin: 'anthropic:alpha' })).quota).toBe(PLAIN);
    expect((await footer({ usageAgent: 'main', auth: anthropicAuth(['anthropic:alpha']) })).quota).toBe(PLAIN);
  });

  it('never matches a known account when an identified reading names no agent', async () => {
    expect((await footer({ usageAgent: null, identity: named('anthropic:alpha'), pin: 'anthropic:alpha' })).quota).toBe('quota unavailable');
    expect((await footer({ usageAgent: null, identity: named('anthropic:alpha') })).quota).toBe(`alpha · ${PLAIN}`);
  });
});

describe('matching the account by identity, not label', () => {
  it('keeps two profile ids apart when their labels share a 12-character prefix', async () => {
    const pinned = await footer({ configured: [], pin: 'anthropic:sample-account-1', identity: named('anthropic:sample-account-2', true) });
    expect(pinned.chrome.billing?.text).toBe('sample-accou');
    expect(pinned.quota).toBe('quota unavailable');
    expect(JSON.stringify(pinned.state)).not.toContain('anthropic:sample-account');
    expect((await footer({ configured: [], pin: 'anthropic:sample-account-1', identity: named('anthropic:sample-account-1') })).quota).toBe(PLAIN);
  });

  it('keeps two profile ids apart when they are configured with the same label', async () => {
    const configured = [
      { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:shared-a', label: 'Shared' },
      { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:shared-b', label: 'Shared' },
    ];
    expect((await footer({ configured, pin: 'anthropic:shared-a', identity: named('anthropic:shared-b', true) })).quota).toBe('quota unavailable');
    expect((await footer({ configured, pin: 'anthropic:shared-a', identity: named('anthropic:shared-a') })).quota).toBe(PLAIN);
  });

  it("shows the thread's own reading when its Gateway display name differs from the id label", async () => {
    const auth = anthropicAuth(['anthropic:gamma'], [{ profileId: 'anthropic:gamma', displayName: 'Gamma Shown' }]);
    const { chrome, quota } = await footer({ configured: [], auth, identity: named('anthropic:gamma', true) });
    expect(chrome.billing?.text).toBe('Gamma Shown');
    expect(quota).toBe(PLAIN);
  });

  it('checks an unpinned thread against the single account its configured order bills', async () => {
    const auth = anthropicAuth(['anthropic:beta']);
    const other = await footer({ auth, identity: named('anthropic:alpha', true) });
    expect(other.chrome.billing).toMatchObject({ text: 'beta', pinned: false });
    expect(other.quota).toBe('quota unavailable');
    expect((await footer({ auth, identity: named('anthropic:beta') })).quota).toBe(PLAIN);
    // An order the Claude CLI refuses names no account, so the reading is labelled instead.
    const several = await footer({ auth: anthropicAuth(['anthropic:beta', 'anthropic:alpha']), identity: named('anthropic:alpha', true) });
    expect(several.chrome.billing).toBeNull();
    expect(several.quota).toBe(`alpha · ${PLAIN}`);
  });
});

describe('weekly-only policy follows the named account', () => {
  const policies = [{ gatewayOrigin: 'wss://home.example', provider: 'anthropic', profileId: 'anthropic:alpha' }];
  const windowsOf = (provider: Record<string, unknown>) => (provider.windows as { label: string }[]).map((window) => window.label);

  it('drops the 5h window from a reading observed on a weekly-only profile the order does not resolve', async () => {
    const auth = anthropicAuth(['anthropic:beta', 'anthropic:alpha']);
    const { provider, quota } = await footer({ auth, identity: named('anthropic:alpha', true), policies });
    expect(windowsOf(provider)).toEqual(['Week']);
    expect(quota).toBe('alpha · Week 81%');
    expect((await footer({ auth, identity: named('anthropic:alpha', true), pin: 'anthropic:alpha', policies })).quota).toBe('Week 81%');
  });

  it('follows a named resolved reading rather than the configured order (born red against round 4)', async () => {
    expect(windowsOf((await footer({ auth: anthropicAuth(['anthropic:beta', 'anthropic:alpha']), identity: named('anthropic:alpha'), policies })).provider)).toEqual(['Week']);
    expect(windowsOf((await footer({ auth: anthropicAuth(['anthropic:alpha']), identity: named('anthropic:beta'), policies })).provider)).toEqual(['5h', 'Week']);
  });

  it("keeps today's policy for an older Gateway, and ordinary windows for a withheld id", async () => {
    expect(windowsOf((await footer({ auth: anthropicAuth(['anthropic:alpha']), policies })).provider)).toEqual(['Week']);
    expect(windowsOf((await footer({ auth: anthropicAuth(['anthropic:alpha']), identity: { observedFromOtherProfile: false }, policies })).provider)).toEqual(['5h', 'Week']);
  });

  it('applies only a policy for this Gateway origin', async () => {
    const elsewhere = [{ gatewayOrigin: 'wss://other.example', provider: 'anthropic', profileId: 'anthropic:alpha' }];
    expect(windowsOf((await footer({ auth: anthropicAuth(['anthropic:beta', 'anthropic:alpha']), identity: named('anthropic:alpha', true), policies: elsewhere })).provider)).toEqual(['5h', 'Week']);
  });
});

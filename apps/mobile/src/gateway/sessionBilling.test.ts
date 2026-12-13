import { describe, expect, it, vi } from 'vitest';
import { accountKey } from './billingAccount';
import { mergeSessionPins, readSessionBilling } from './sessionBilling';

const endpoint = 'wss://home.example/socket';
const labels = [
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:alpha', label: 'primary' },
  { gatewayOrigin: 'wss://home.example', profileId: 'anthropic:beta', label: 'secondary' },
];
const admin = 'agent:main:direct:app:project:example-admin';
const app = 'agent:main:direct:app';
const review = 'agent:main:dashboard:review';

describe("threads' own billing pins", () => {
  it('labels user pins, follows the order for automatic bindings, and leaves hidden or malformed rows unknown', async () => {
    const request = vi.fn(async () => ({ sessions: [
      { sessionKey: admin, found: true, sessionId: 'd', authProfileId: 'anthropic:beta', authProfileSource: 'user' },
      { sessionKey: app, found: true, sessionId: 'a', authProfileId: 'anthropic:alpha', authProfileSource: 'auto' },
      { sessionKey: review, found: true, sessionId: 'c', authProfileId: 'anthropic:beta', authProfileSource: 'user' },
      { sessionKey: 'agent:main:direct:unpinned', found: true, sessionId: 'u' },
      { sessionKey: 'agent:main:direct:no-generation', found: true, authProfileId: 'anthropic:beta', authProfileSource: 'user' },
      { sessionKey: 'agent:main:direct:contradicted', found: true, sessionId: 'x', authProfileId: 'anthropic:beta', authProfileSource: 'user' },
      { sessionKey: 'agent:main:direct:contradicted', found: false },
      { sessionKey: 'agent:main:direct:hidden', found: false },
      { sessionKey: 'agent:main:direct:opaque', found: true, sessionId: 'o', authProfileId: 'billing-key', authProfileSource: 'user' },
      { sessionKey: 'agent:main:direct:odd-source', found: true, sessionId: 'z', authProfileId: 'anthropic:beta', authProfileSource: 'magic' },
      { sessionKey: 'agent:main:direct:no-id', found: true, sessionId: 'n', authProfileSource: 'user' },
      { sessionKey: 'agent:main:direct:unrequested', found: true, authProfileId: 'anthropic:beta', authProfileSource: 'user' },
    ] }));
    const keys = [admin, app, review, 'agent:main:direct:unpinned', 'agent:main:direct:no-generation', 'agent:main:direct:contradicted', 'agent:main:direct:hidden', 'agent:main:direct:opaque', 'agent:main:direct:odd-source', 'agent:main:direct:no-id', 'agent:main:direct:silent'];
    expect(await readSessionBilling(request, endpoint, keys, labels)).toEqual({
      [admin]: { sessionId: 'd', pin: { provider: 'anthropic', label: 'secondary', key: accountKey('anthropic:beta', 'main') } },
      [app]: { sessionId: 'a', pin: null },
      [review]: { sessionId: 'c', pin: { provider: 'anthropic', label: 'secondary', key: accountKey('anthropic:beta', 'main') } },
      'agent:main:direct:unpinned': { sessionId: 'u', pin: null },
      'agent:main:direct:no-generation': 'unknown',
      'agent:main:direct:contradicted': 'unknown',
      'agent:main:direct:hidden': 'unknown',
      'agent:main:direct:opaque': 'unknown',
      'agent:main:direct:odd-source': 'unknown',
      'agent:main:direct:no-id': 'unknown',
      'agent:main:direct:silent': 'unknown',
    });
    expect(request).toHaveBeenCalledWith('vimicate.billing.read', { routes: keys }, 5000);
  });

  it('reports nothing when the Gateway plugin predates the method or replies unreadably', async () => {
    expect(await readSessionBilling(async () => { throw new Error('unknown method vimicate.billing.read'); }, endpoint, [admin], labels)).toBeNull();
    expect(await readSessionBilling(async () => ({ sessions: 'no' }), endpoint, [admin], labels)).toBeNull();
  });

  it('sends nothing for non-canonical keys or once its owner has retired', async () => {
    const request = vi.fn();
    expect(await readSessionBilling(request, endpoint, ['', 'local-session'], labels)).toEqual({});
    expect(await readSessionBilling(request, endpoint, [admin], labels, () => false)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps a bounded, timestamped record per thread and clears a pin that becomes unknown', () => {
    let pins = mergeSessionPins({}, { [admin]: { sessionId: 'd', pin: { provider: 'anthropic', label: 'secondary', key: accountKey('anthropic:beta', 'main') } }, [app]: { sessionId: 'a', pin: null } }, 100);
    expect(pins).toEqual({ [admin]: { sessionId: 'd', pin: { provider: 'anthropic', label: 'secondary', key: accountKey('anthropic:beta', 'main') }, readAt: 100 }, [app]: { sessionId: 'a', pin: null, readAt: 100 } });
    pins = mergeSessionPins(pins, { [admin]: 'unknown' }, 200);
    expect(pins).toEqual({ [app]: { sessionId: 'a', pin: null, readAt: 100 } });
    const many = mergeSessionPins({}, Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`agent:main:${i}`, { sessionId: `s${i}`, pin: null }])), 300);
    expect(Object.keys(many)).toHaveLength(64);
    expect(many['agent:main:69']).toEqual({ sessionId: 's69', pin: null, readAt: 300 });
    expect(many['agent:main:0']).toBeUndefined();
  });
});

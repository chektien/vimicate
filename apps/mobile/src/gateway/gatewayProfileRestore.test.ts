import { describe, expect, it } from 'vitest';
import type { GatewayProfile } from './setupCode';
import { gatewayProfileRestorePlan, settledSharedGatewayProfile } from './gatewayProfileRestore';

const sharedProfile: GatewayProfile = {
  endpoint: 'wss://gateway.example.test',
  sessionKey: 'agent:main:direct:vimicate-ios',
  credentialKind: 'deviceToken',
  credential: 'shared-token',
};

describe('Gateway profile cold-start restoration', () => {
  it('establishes a connection from shared, private, or legacy pairing authority', () => {
    expect(gatewayProfileRestorePlan(sharedProfile, null, null)).toMatchObject({
      source: 'shared',
      shouldConnect: true,
      shouldPersistPrivate: true,
    });

    expect(gatewayProfileRestorePlan(null, JSON.stringify({ ...sharedProfile, credential: 'private-token' }), null)).toMatchObject({
      source: 'private',
      shouldConnect: true,
      shouldPersistPrivate: false,
    });

    expect(gatewayProfileRestorePlan(null, null, JSON.stringify({ ...sharedProfile, credential: 'legacy-token' }))).toMatchObject({
      source: 'legacy',
      shouldConnect: true,
      shouldPersistPrivate: true,
    });
  });

  it('has no startup connection plan only when every pairing source is absent', () => {
    expect(gatewayProfileRestorePlan(null, null, null)).toBeNull();
  });

  it('contains a rejected shared-Keychain read so private pairing restoration can continue', async () => {
    const result = await settledSharedGatewayProfile(async () => {
      throw new Error('Keychain status -34018');
    });

    expect(result.profile).toBeNull();
    expect(result.problem).toBe('Keychain status -34018');
    expect(gatewayProfileRestorePlan(result.profile, JSON.stringify(sharedProfile), null)?.source).toBe('private');
  });

  it('keeps a private record whose shared write is pending against a same-age or older shared record', () => {
    const pending = JSON.stringify({ ...sharedProfile, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true });
    const unstamped: GatewayProfile = { ...sharedProfile, credential: 'retired-token' };
    for (const shared of [{ ...unstamped, tokenIssuedAt: 1_000 }, { ...unstamped, tokenIssuedAt: 2_000 }, unstamped]) {
      expect(gatewayProfileRestorePlan(shared, pending, null)).toEqual({
        serialized: pending, source: 'private', shouldConnect: true, shouldPersistPrivate: false,
      });
    }
  });

  it('keeps a pending private record, with its scopes, against a shared record holding the same token', () => {
    // The shared write landed with the token's first scopes; a re-issue widened them before the marker cleared.
    const pending = JSON.stringify({ ...sharedProfile, credential: 'rotated-token', scopes: ['operator.read', 'operator.questions'], tokenIssuedAt: 2_001, sharedSyncPending: true });
    expect(gatewayProfileRestorePlan({ ...sharedProfile, credential: 'rotated-token', scopes: ['operator.read'], tokenIssuedAt: 2_000 }, pending, null))
      .toEqual({ serialized: pending, source: 'private', shouldConnect: true, shouldPersistPrivate: false });
  });

  it('keeps a pending private record against the same token stamped later with narrower scopes', () => {
    const pending = JSON.stringify({ ...sharedProfile, credential: 'rotated-token', scopes: ['operator.read', 'operator.questions'], tokenIssuedAt: 2_000, sharedSyncPending: true });
    expect(gatewayProfileRestorePlan({ ...sharedProfile, credential: 'rotated-token', scopes: ['operator.read'], tokenIssuedAt: 3_000 }, pending, null))
      .toEqual({ serialized: pending, source: 'private', shouldConnect: true, shouldPersistPrivate: false });
  });

  it('restores from a shared record stamped after the pending token', () => {
    const pending = JSON.stringify({ ...sharedProfile, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true });
    expect(gatewayProfileRestorePlan({ ...sharedProfile, credential: 'other-surface-token', tokenIssuedAt: 3_000 }, pending, null))
      .toMatchObject({ source: 'shared', shouldPersistPrivate: true });
  });

  it('prefers a differing shared record over an unmarked private record', () => {
    const settled = JSON.stringify({ ...sharedProfile, credential: 'private-token', tokenIssuedAt: 5_000 });
    expect(gatewayProfileRestorePlan({ ...sharedProfile, tokenIssuedAt: 1_000 }, settled, null))
      .toMatchObject({ source: 'shared', shouldPersistPrivate: true });
  });
});

import type { GatewayProfile } from './setupCode';

export type GatewayProfileRestorePlan = {
  serialized: string;
  source: 'shared' | 'private' | 'legacy';
  shouldConnect: true;
  shouldPersistPrivate: boolean;
};

export type SettledSharedGatewayProfile = {
  profile: GatewayProfile | null;
  problem: string;
};

export async function settledSharedGatewayProfile(
  load: () => Promise<GatewayProfile | null>,
): Promise<SettledSharedGatewayProfile> {
  try {
    return { profile: await load(), problem: '' };
  } catch (error) {
    return {
      profile: null,
      problem: error instanceof Error ? error.message : 'shared Keychain read failed',
    };
  }
}

/**
 * Whether a shared record replaces a private record still waiting for its shared write. Only a
 * different token another surface stamped after this one was issued does. The same token loses
 * too: the private record is this surface's latest write of it, and may carry wider scopes.
 * An unstamped record predates this marker scheme, so it cannot be newer than a marked one.
 */
export function sharedRecordIsNewer(shared: GatewayProfile, pending: GatewayProfile): boolean {
  return shared.credential !== pending.credential
    && typeof shared.tokenIssuedAt === 'number' && shared.tokenIssuedAt > (pending.tokenIssuedAt ?? 0);
}

/** The private record when it carries a pending shared write, else null. */
export function pendingPrivateProfile(serialized: string | null): GatewayProfile | null {
  if (!serialized) return null;
  try {
    const profile = JSON.parse(serialized) as GatewayProfile | null;
    return profile?.sharedSyncPending === true && typeof profile.credential === 'string' ? profile : null;
  } catch { return null; }
}

/**
 * Chooses the strongest available pairing record for a cold start.
 *
 * Every accepted record is connection authority. The shared Keychain is the
 * preferred cross-surface source, but a temporarily unavailable shared item
 * must not strand a still-valid RN SecureStore pairing in an offline startup
 * placeholder state.
 *
 * A private record still waiting for its shared write holds the newest token
 * this surface was issued, so it beats a shared record holding the same token
 * or one stamped no later, and is not overwritten from it; every later connect,
 * in any scene, retries its shared write until it lands. A different token
 * stamped later, from another surface, still wins.
 */
export function gatewayProfileRestorePlan(
  shared: GatewayProfile | null,
  current: string | null,
  legacy: string | null,
): GatewayProfileRestorePlan | null {
  const pending = pendingPrivateProfile(current);
  if (shared && pending && !sharedRecordIsNewer(shared, pending)) {
    return { serialized: current as string, source: 'private', shouldConnect: true, shouldPersistPrivate: false };
  }
  if (shared) {
    return {
      serialized: JSON.stringify(shared),
      source: 'shared',
      shouldConnect: true,
      shouldPersistPrivate: true,
    };
  }
  if (current) {
    return {
      serialized: current,
      source: 'private',
      shouldConnect: true,
      shouldPersistPrivate: false,
    };
  }
  if (legacy) {
    return {
      serialized: legacy,
      source: 'legacy',
      shouldConnect: true,
      shouldPersistPrivate: true,
    };
  }
  return null;
}

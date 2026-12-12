import type { GatewayProfile } from './setupCode';
import type { SharedPairingFailure, SharedPairingSync } from './sharedPairingSync';

/**
 * Stores a device token OpenClaw issued for the paired profile, in this app's Keychain item and
 * the shared pairing. OpenClaw retires the old token when it issues a new one, so this runs in
 * any scene, a background Live Voice call included; only publishing the profile waits for the
 * foreground. The private record is written first and stays authoritative until the shared
 * write lands (`sharedPairingSync.ts`). The stamp is later than the replaced token's.
 * Returns the stored profile, now the profile in use.
 */
export function storeIssuedDeviceToken(
  current: GatewayProfile,
  token: string,
  scopes: string[],
  sharedSync: SharedPairingSync,
  sharedFailed: SharedPairingFailure,
  now = Date.now(),
): GatewayProfile {
  // Never at or before the token it replaces, even after the device clock steps back, so a
  // pending record always outranks its own predecessor.
  const tokenIssuedAt = typeof current.tokenIssuedAt === 'number' ? Math.max(now, current.tokenIssuedAt + 1) : now;
  return sharedSync.issued({
    ...current, credentialKind: 'deviceToken', credential: token, scopes, authoritySource: 'sharedKeychain', tokenIssuedAt,
  }, sharedFailed);
}

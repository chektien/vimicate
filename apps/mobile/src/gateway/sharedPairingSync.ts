import * as SecureStore from 'expo-secure-store';
import { launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { PROFILE_KEY } from './gatewayWorkspaceStorageKeys';
import type { GatewayProfile } from './setupCode';
import { loadSharedGatewayProfile, saveSharedPairedProfile } from './sharedPairing';
import { sameGatewayEndpoint } from './sharedPairingRecords';

/**
 * Keeps an issued device token's private record authoritative until the
 * shared pairing holds it.
 *
 * OpenClaw retires the old token when it issues a new one. The private record
 * is written first, carrying `sharedSyncPending` in the same Keychain item as
 * the token, and the marker is cleared only after the shared write lands. A
 * shared write that fails, or a process ending between the two writes, leaves
 * the marker, so cold restore keeps the private token and every later connect,
 * in any scene, retries the shared write until it lands.
 *
 * Another surface can still rotate the token afterwards; the native app writes
 * unstamped shared records, which a marked private record outranks on restore.
 * When OpenClaw refuses the pending token, the shared record is read once for
 * that token and adopted, in memory, only if it is a later rotation of the same
 * pairing and no connect began while it was read. The adoption replaces the
 * marked private record only once a connect that used it succeeds; if it is
 * refused too, the pending token is put back in use.
 *
 * Neither record's token is logged; comparisons stay in memory.
 */

export function persistPrivateProfile(profile: GatewayProfile) {
  return SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(profile), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
}

export type SharedPairingAuthority = {
  /** The profile the workspace is using now. */
  current: () => GatewayProfile | null;
  /** Replaces the profile in use; called only while `current` is still the profile a write began with. */
  adopt: (profile: GatewayProfile) => void;
  /** The client: its revision changes when a connect begins, and the profile its latest connect used. */
  connection: { readonly connectionRevision: number; readonly profileForUpgrade: GatewayProfile | null };
};

const holds = (current: GatewayProfile | null, profile: GatewayProfile) =>
  current?.credential === profile.credential && current.endpoint === profile.endpoint;

/** Which Keychain record failed to update: the shared pairing or this app's own record. */
export type SharedPairingFailure = (record: 'shared' | 'private') => void;

function withoutMarker(profile: GatewayProfile): GatewayProfile {
  const { sharedSyncPending: _pending, ...synced } = profile;
  return synced;
}

/**
 * Whether a shared record read after OpenClaw refused `pending` is a later rotation of the same
 * pairing: another token for the same gateway, unstamped (the native app) or stamped after it.
 * A record stamped no later is this surface's own retired token, and another gateway's record
 * is a pairing the user forgot; OpenClaw's refusal cannot say which token is at fault.
 */
function rotatesPending(shared: GatewayProfile, pending: GatewayProfile) {
  return shared.credential !== pending.credential && sameGatewayEndpoint(shared.endpoint, pending.endpoint)
    && (typeof shared.tokenIssuedAt !== 'number' || shared.tokenIssuedAt > (pending.tokenIssuedAt ?? 0));
}

/**
 * Owns the shared write for the profile in use: at most one at a time, for the life of one
 * workspace client. `sync` is called when a token is issued, and through `connected` on each connect.
 *
 * A write confirms only the exact profile object it began with. Any issue, even of the same
 * token with other scopes, replaces that object, and the replacement is written next.
 */
export class SharedPairingSync {
  private running = false;
  private disposed = false;
  /** The pending token the shared record was last read for, in memory only; set once a read returns. */
  private rereadFor: string | null = null;
  private reading = false;
  /** A profile adopted after a refusal, held in memory until it connects, and the pending one it replaced. */
  private adopted: { profile: GatewayProfile; over: GatewayProfile } | null = null;
  private privateWrites: Promise<unknown> = Promise.resolve();

  constructor(private readonly authority: SharedPairingAuthority) {}

  sync(failed: SharedPairingFailure = () => undefined) {
    const pending = this.authority.current();
    if (this.disposed || this.running || !pending?.sharedSyncPending) return;
    this.running = true;
    const settled = () => {
      this.running = false;
      // A profile issued while this write ran is written next; each run is for a distinct profile.
      if (this.authority.current() !== pending) this.sync(failed);
    };
    void this.confirm(pending, failed).then(settled, settled);
  }

  /** Makes a newly issued token the profile in use, writes its marked private record, then syncs. */
  issued(profile: GatewayProfile, failed: SharedPairingFailure) {
    const pending: GatewayProfile = { ...profile, sharedSyncPending: true };
    this.authority.adopt(pending);
    launchGuardedBackgroundTask(() => this.persist(pending), () => this.report(failed, 'private'));
    this.sync(failed);
    return pending;
  }

  /** A connect succeeded: if it used the adoption still in use, that replaces the marked private record now. */
  connected(failed: SharedPairingFailure = () => undefined) {
    const adopted = this.adopted?.profile;
    if (!this.disposed && adopted && this.authority.current() === adopted && holds(this.authority.connection.profileForUpgrade, adopted)) {
      this.adopted = null;
      launchGuardedBackgroundTask(() => this.persist(adopted), () => this.report(failed, 'private'));
    }
    this.sync(failed);
  }

  /**
   * OpenClaw refused the token the latest connect used. If it is still pending, reads the shared
   * record once for that token and adopts it in memory when it is a later rotation of the same
   * pairing and the refusal still stands: a connect that began during the read used the pending
   * token, so nothing is adopted and the read does not count. A read that fails does not count.
   * The marked private record stays on disk until the adoption connects. If the adoption is
   * refused too, the pending token is put back in use; the read is not repeated for it.
   * Returns the profile now in use when this changed it, or null.
   */
  async rejected(load: () => Promise<GatewayProfile | null> = loadSharedGatewayProfile) {
    const pending = this.authority.current();
    const adopted = this.adopted;
    if (!this.disposed && adopted && pending === adopted.profile && holds(this.authority.connection.profileForUpgrade, pending)) {
      this.adopted = null;
      this.authority.adopt(adopted.over);
      return adopted.over;
    }
    if (this.disposed || this.reading || !pending?.sharedSyncPending || this.rereadFor === pending.credential) return null;
    const refusal = this.authority.connection.connectionRevision;
    this.reading = true;
    let shared: GatewayProfile | null;
    try { shared = await load(); } catch { return null; } finally { this.reading = false; }
    if (this.authority.connection.connectionRevision !== refusal) return null;
    this.rereadFor = pending.credential;
    if (this.disposed || this.authority.current() !== pending || !shared || !rotatesPending(shared, pending)) return null;
    this.authority.adopt(shared);
    this.adopted = { profile: shared, over: pending };
    return shared;
  }

  dispose() { this.disposed = true; }

  /**
   * Each private write waits for this owner's previous one, so they apply in issue order
   * without relying on the Keychain's queue. A write whose token the profile in use no longer
   * holds when its turn comes is dropped: Forget has begun, or a newer token's write follows.
   */
  private persist(profile: GatewayProfile) {
    const write = this.privateWrites.then(() => {
      if (holds(this.authority.current(), profile)) return persistPrivateProfile(profile);
    });
    this.privateWrites = write.catch(() => undefined);
    return write;
  }

  private report(failed: SharedPairingFailure, record: 'shared' | 'private') {
    if (!this.disposed) failed(record);
  }

  private async confirm(pending: GatewayProfile, failed: SharedPairingFailure) {
    try { await saveSharedPairedProfile(pending, pending.credential, pending.scopes ?? []); }
    catch { this.report(failed, 'shared'); return; }
    if (this.disposed || this.authority.current() !== pending) return;
    const synced = withoutMarker(pending);
    // Synchronous with the check, so a later issue's private write is queued after this one.
    this.authority.adopt(synced);
    try { await this.persist(synced); }
    catch { this.report(failed, 'private'); }
  }
}

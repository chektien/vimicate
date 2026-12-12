import { beforeEach, describe, expect, it, vi } from 'vitest';

// Fake Keychain: the app's private SecureStore items and the shared native
// items. Tokens here are fixture strings, never real credentials.
const keychain = vi.hoisted(() => ({
  secure: new Map<string, string>(),
  shared: new Map<string, string>(),
  failSharedWrites: false,
  failSharedReads: false,
  failSecureWrites: false,
  /** While set, shared writes wait here until the test applies them. */
  heldShared: null as null | Array<() => void>,
  /** While set, private writes wait here, so the test can apply them in any order. */
  heldSecure: null as null | Array<() => void>,
}));

vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-generation' }));
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItemAsync: async (key: string) => keychain.secure.get(key) ?? null,
  setItemAsync: (key: string, value: string) => new Promise<void>((resolve, reject) => {
    const apply = () => {
      if (keychain.failSecureWrites) reject(new Error('Keychain status -25308'));
      else { keychain.secure.set(key, value); resolve(); }
    };
    if (keychain.heldSecure) keychain.heldSecure.push(apply); else apply();
  }),
  // Forget's delete of the private record queues behind held writes, as the native queue orders it.
  deleteItemAsync: (key: string) => new Promise<void>((resolve) => {
    const apply = () => { keychain.secure.delete(key); resolve(); };
    if (keychain.heldSecure && key === PROFILE_KEY) keychain.heldSecure.push(apply); else apply();
  }),
}));
vi.mock('../../modules/vimicate-shared-keychain', () => ({
  getSharedKeychainItem: async (name: string) => {
    if (keychain.failSharedReads) throw new Error('Keychain status -25308');
    return keychain.shared.get(name) ?? null;
  },
  setSharedKeychainItem: (name: string, value: string) => new Promise<void>((resolve, reject) => {
    const apply = () => {
      if (keychain.failSharedWrites) reject(new Error('Keychain status -25308'));
      else { keychain.shared.set(name, value); resolve(); }
    };
    if (keychain.heldShared) keychain.heldShared.push(apply); else apply();
  }),
}));

import * as SecureStore from 'expo-secure-store';
import { gatewayProfileRestorePlan, settledSharedGatewayProfile } from './gatewayProfileRestore';
import { PROFILE_KEY } from './gatewayWorkspaceStorageKeys';
import { storeIssuedDeviceToken } from './issuedDeviceToken';
import type { GatewayProfile } from './setupCode';
import { detachSharedPairing, loadSharedGatewayProfile, reattachSharedPairing, saveSharedPairedProfile } from './sharedPairing';
import { sameGatewayEndpoint } from './sharedPairingRecords';
import { SharedPairingSync } from './sharedPairingSync';

const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

const paired: GatewayProfile = {
  endpoint: 'wss://gateway.example.test',
  sessionKey: 'agent:main:direct:vimicate-ios',
  credentialKind: 'deviceToken',
  credential: 'retired-token',
  scopes: ['operator.read'],
  authoritySource: 'sharedKeychain',
};

/** Reads both Keychains as a cold start does and applies the plan's private write. */
async function coldStart() {
  const shared = await settledSharedGatewayProfile(loadSharedGatewayProfile);
  const plan = gatewayProfileRestorePlan(shared.profile, keychain.secure.get(PROFILE_KEY) ?? null, null);
  if (plan?.shouldPersistPrivate) keychain.secure.set(PROFILE_KEY, plan.serialized);
  return { plan, restored: plan ? JSON.parse(plan.serialized) as GatewayProfile : null };
}

const privateRecord = () => JSON.parse(keychain.secure.get(PROFILE_KEY) ?? '{}') as GatewayProfile;
const privateCredential = () => privateRecord().credential;
const sharedRecord = () => JSON.parse(keychain.shared.get('credential') ?? '{}') as { token?: string; scopes?: string[] };
const sharedCredential = () => sharedRecord().token;
/** Applies held Keychain writes, oldest first unless `reversed`. */
function release(held: Array<() => void> | null, reversed = false) {
  for (const apply of reversed ? [...(held ?? [])].reverse() : held ?? []) apply();
}

/** The workspace's profile in use and its shared-write owner, as the lifecycle subscription holds them. */
function workspace(initial: GatewayProfile | null) {
  /** `revision` counts connects begun; `connectedWith` is the profile the latest one used, else the one in use. */
  const state = { profile: initial, revision: 0, connectedWith: undefined as GatewayProfile | null | undefined };
  const connection = {
    get connectionRevision() { return state.revision; },
    get profileForUpgrade() { return state.connectedWith === undefined ? state.profile : state.connectedWith; },
  };
  const sync = new SharedPairingSync({ current: () => state.profile, adopt: (profile) => { state.profile = profile; }, connection });
  return { state, sync };
}

const nativeRecord = (token: string) => JSON.stringify({ kind: 'pairedDeviceToken', token, scopes: ['operator.read'] });

/** A paired device whose private and shared records both hold `paired`'s token. */
async function pairedDevice(issuedAt = 1_000) {
  const profile = { ...paired, tokenIssuedAt: issuedAt };
  keychain.secure.set(PROFILE_KEY, JSON.stringify(profile));
  await saveSharedPairedProfile(profile, profile.credential, profile.scopes ?? []);
  return profile;
}

beforeEach(() => {
  keychain.secure.clear();
  keychain.shared.clear();
  keychain.failSharedWrites = false;
  keychain.failSharedReads = false;
  keychain.failSecureWrites = false;
  keychain.heldShared = null;
  keychain.heldSecure = null;
});

describe('issued device token across a failed shared-Keychain write', () => {
  it('keeps the rotated private token on cold start instead of restoring the retired shared one', async () => {
    // Both records hold the token in use before rotation.
    const before = await pairedDevice();
    const { sync } = workspace(before);

    // OpenClaw rotates the token (retiring the old one); the shared write fails.
    keychain.failSharedWrites = true;
    const sharedFailed = vi.fn();
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, sharedFailed, 2_000);
    await settle();
    expect(sharedFailed).toHaveBeenCalledTimes(1);
    expect(sharedFailed).toHaveBeenCalledWith('shared');
    expect(privateCredential()).toBe('rotated-token');

    // The app is terminated; the next launch must not reconnect with the retired token.
    keychain.failSharedWrites = false;
    const { restored } = await coldStart();
    expect(restored?.credential).toBe('rotated-token');
    expect(privateCredential()).toBe('rotated-token');
  });

  it('retries the shared write on the next foreground connect and clears the marker once it lands', async () => {
    const before = await pairedDevice();
    keychain.failSharedWrites = true;
    const first = workspace(before);
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], first.sync, () => undefined, 2_000);
    await settle();
    expect(privateRecord().sharedSyncPending).toBe(true);
    expect(sharedCredential()).toBe('retired-token');

    // Cold start: the private record wins, is left as written, and is the profile in use.
    keychain.failSharedWrites = false;
    const { plan, restored } = await coldStart();
    expect(plan).toMatchObject({ source: 'private', shouldPersistPrivate: false });
    const second = workspace(restored);
    second.sync.sync(); // the foreground connect
    await settle();
    expect(sharedCredential()).toBe('rotated-token');
    expect(privateRecord().sharedSyncPending).toBeUndefined();
    expect(second.state.profile?.sharedSyncPending).toBeUndefined();

    // With both records in step the shared record is the cold-start authority again.
    expect((await coldStart()).plan).toMatchObject({ source: 'shared', shouldPersistPrivate: true });
    expect(privateCredential()).toBe('rotated-token');
  });

  it('confirms a successful rotation in both records and leaves no marker', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    expect(sharedCredential()).toBe('rotated-token');
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', tokenIssuedAt: 2_000 });
    expect(privateRecord().sharedSyncPending).toBeUndefined();
    expect(state.profile?.sharedSyncPending).toBeUndefined();
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
  });

  it('keeps the private token when the process ends between the private and shared writes', async () => {
    await pairedDevice();
    // Only the marked private write happened.
    keychain.secure.set(PROFILE_KEY, JSON.stringify({ ...paired, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true }));
    const { plan, restored } = await coldStart();
    expect(plan?.source).toBe('private');
    expect(restored?.credential).toBe('rotated-token');
    expect(privateCredential()).toBe('rotated-token');
  });

  it('lets a shared record another surface stored after the pending token win cold start', async () => {
    await pairedDevice();
    keychain.secure.set(PROFILE_KEY, JSON.stringify({ ...paired, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true }));
    // Another surface was issued a token later and stored it.
    await saveSharedPairedProfile({ ...paired, tokenIssuedAt: 3_000 }, 'other-surface-token', ['operator.read']);
    const { plan, restored } = await coldStart();
    expect(plan).toMatchObject({ source: 'shared', shouldPersistPrivate: true });
    expect(restored?.credential).toBe('other-surface-token');
    expect(privateCredential()).toBe('other-surface-token');
    expect(privateRecord().sharedSyncPending).toBeUndefined();
  });

  it('keeps a rotation that succeeded in both records after the device clock stepped back', async () => {
    // The shared record was stamped while the clock read 5_000; it now reads 4_000.
    const before = await pairedDevice(5_000);
    const { sync } = workspace(before);
    const sharedFailed = vi.fn();
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, sharedFailed, 4_000);
    await settle();
    expect(sharedFailed).not.toHaveBeenCalled();
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
    expect(privateCredential()).toBe('rotated-token');
    expect(sharedCredential()).toBe('rotated-token');
  });

  it('recovers through Forget and a re-pair when the shared record carries a far-future stamp', async () => {
    await pairedDevice(9_000_000); // stamped while the clock was set ahead, then corrected
    keychain.secure.delete(PROFILE_KEY); await detachSharedPairing(); // Forget
    await reattachSharedPairing(); // pair()
    const bootstrap: GatewayProfile = { ...paired, credentialKind: 'bootstrapToken', credential: 'setup-code' };
    keychain.secure.set(PROFILE_KEY, JSON.stringify(bootstrap));
    const { state, sync } = workspace(bootstrap);
    storeIssuedDeviceToken(bootstrap, 'repaired-token', ['operator.read'], sync, () => undefined, 6_000);
    await settle();
    // The same token is issued again on a later connect.
    storeIssuedDeviceToken(state.profile!, 'repaired-token', ['operator.read'], sync, () => undefined, 7_000);
    await settle();
    expect((await coldStart()).restored?.credential).toBe('repaired-token');
    expect(sharedCredential()).toBe('repaired-token');
  });

  it('still restores a pending private record when the shared item cannot be read', async () => {
    await pairedDevice();
    keychain.secure.set(PROFILE_KEY, JSON.stringify({ ...paired, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true }));
    keychain.failSharedReads = true;
    const { plan, restored } = await coldStart();
    expect(plan).toMatchObject({ source: 'private', shouldConnect: true, shouldPersistPrivate: false });
    expect(restored?.credential).toBe('rotated-token');
  });

  it('confirms a token issued while an earlier shared write is still running', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    storeIssuedDeviceToken(state.profile!, 'second-token', ['operator.read'], sync, () => undefined, 3_000);
    await settle(); await settle();
    expect(sharedCredential()).toBe('second-token');
    expect(privateRecord()).toMatchObject({ credential: 'second-token' });
    expect(privateRecord().sharedSyncPending).toBeUndefined();
    expect(state.profile?.credential).toBe('second-token');
  });

  it('never lets a late shared confirmation rewrite the private record after the pairing changed', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    state.profile = null; // forgotten before the shared write landed
    keychain.secure.delete(PROFILE_KEY);
    await settle();
    expect(keychain.secure.has(PROFILE_KEY)).toBe(false);
  });

  it('keeps the wider scopes of a same-token re-issue that lands while the earlier shared write runs', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    // The same token again, as hello reports it after the bootstrap handoff, with wider scopes.
    storeIssuedDeviceToken(state.profile!, 'rotated-token', ['operator.read', 'operator.questions'], sync, () => undefined, 2_001);
    await settle(); await settle();
    const wider = ['operator.read', 'operator.questions'];
    expect(state.profile?.scopes).toEqual(wider);
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', scopes: wider });
    expect(privateRecord().sharedSyncPending).toBeUndefined();
    expect(sharedRecord()).toMatchObject({ token: 'rotated-token', scopes: wider });
  });

  it('neither adopts, rewrites nor writes again once disposed while a shared write is in flight', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    keychain.heldShared = [];
    const failed = vi.fn();
    const pending = storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, failed, 2_000);
    await settle();
    const held = keychain.heldShared; keychain.heldShared = null;
    expect(held.length).toBeGreaterThan(0);
    sync.dispose(); // the workspace client is torn down
    release(held); await settle();
    expect(state.profile).toBe(pending);
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    expect(failed).not.toHaveBeenCalled();
    keychain.shared.clear();
    sync.sync(failed); await settle();
    expect(keychain.shared.size).toBe(0);
  });

  it('does not report a shared write that fails after dispose', async () => {
    const before = await pairedDevice();
    const { sync } = workspace(before);
    keychain.heldShared = [];
    const failed = vi.fn();
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, failed, 2_000);
    await settle();
    const held = keychain.heldShared; keychain.heldShared = null;
    sync.dispose();
    keychain.failSharedWrites = true;
    release(held); await settle();
    expect(failed).not.toHaveBeenCalled();
  });

  it('reports a failed private write apart from a failed shared write', async () => {
    const before = await pairedDevice();
    const { sync } = workspace(before);
    keychain.heldShared = [];
    const failed = vi.fn();
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, failed, 2_000);
    await settle();
    // The shared write lands; the private write that clears the marker does not.
    const held = keychain.heldShared; keychain.heldShared = null;
    keychain.failSecureWrites = true;
    release(held); await settle();
    expect(sharedCredential()).toBe('rotated-token');
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith('private');
    // Both records still hold the issued token, so cold start restores it.
    keychain.failSecureWrites = false;
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
  });

  it('applies its private writes in issue order even if the Keychain would apply them out of order', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    storeIssuedDeviceToken(before, 'token-a', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    // Token A is issued again; its confirmation's unmarked private write is held.
    storeIssuedDeviceToken(state.profile!, 'token-a', ['operator.read'], sync, () => undefined, 2_500);
    keychain.heldSecure = [];
    await settle();
    // Token B is issued and its shared write fails, so only its marked private record guards it.
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(state.profile!, 'token-b', ['operator.read'], sync, () => undefined, 3_000);
    const held = keychain.heldSecure; keychain.heldSecure = null;
    release(held, true); // newest first, the older unmarked write last
    await settle(); await settle();
    keychain.failSharedWrites = false;
    expect(privateRecord()).toMatchObject({ credential: 'token-b', sharedSyncPending: true });
    expect((await coldStart()).restored?.credential).toBe('token-b');
  });

  it('never writes a queued private record back after Forget deletes it', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    keychain.heldSecure = [];
    storeIssuedDeviceToken(before, 'token-a', ['operator.read'], sync, () => undefined, 2_000);
    storeIssuedDeviceToken(state.profile!, 'token-b', ['operator.read'], sync, () => undefined, 3_000);
    await settle();
    // Forget: the profile in use is cleared, then the private record is deleted.
    state.profile = null;
    void SecureStore.deleteItemAsync(PROFILE_KEY);
    const held = keychain.heldSecure; keychain.heldSecure = null;
    release(held); await settle(); await settle();
    expect(keychain.secure.has(PROFILE_KEY)).toBe(false);
  });

  it('adopts a token the native app stored later, once, when OpenClaw refuses the pending one, and keeps it once it connects', async () => {
    const before = await pairedDevice();
    keychain.failSharedWrites = true;
    const { state, sync } = workspace(before);
    const pending = storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    keychain.failSharedWrites = false;
    // The native app, which never stamps, rotates afterwards; OpenClaw retires this surface's token.
    keychain.shared.set('credential', nativeRecord('native-token'));
    const load = vi.fn(loadSharedGatewayProfile);
    const adopted = await sync.rejected(load);
    await settle();
    expect(adopted?.credential).toBe('native-token');
    expect(state.profile).toBe(adopted);
    // Held in memory until it connects: the marked record stays on disk.
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    // A refusal of a connect that used the pending token reads nothing more and keeps the adoption.
    state.connectedWith = pending;
    expect(await sync.rejected(load)).toBeNull();
    expect(state.profile).toBe(adopted);
    expect(load).toHaveBeenCalledTimes(1);
    state.connectedWith = undefined;
    sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'native-token' });
    expect(privateRecord().sharedSyncPending).toBeUndefined();
    expect((await coldStart()).restored?.credential).toBe('native-token');
  });

  it('reads the shared record once per pending token and keeps that token when nothing different is stored', async () => {
    const before = await pairedDevice();
    const { state, sync } = workspace(before);
    keychain.heldShared = []; // the shared write has not landed, so the token is still pending
    const pending = storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    keychain.shared.set('credential', JSON.stringify({ kind: 'pairedDeviceToken', token: 'rotated-token', scopes: ['operator.read'] }));
    const load = vi.fn(loadSharedGatewayProfile);
    expect(await sync.rejected(load)).toBeNull();
    expect(await sync.rejected(load)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    expect(state.profile).toBe(pending);
  });

  it('adopts nothing when the pairing changed or the owner was disposed during the read', async () => {
    for (const change of ['forget', 'dispose'] as const) {
      keychain.secure.clear(); keychain.shared.clear(); keychain.heldShared = null;
      const before = await pairedDevice();
      const { state, sync } = workspace(before);
      keychain.heldShared = [];
      storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
      await settle();
      keychain.shared.set('credential', JSON.stringify({ kind: 'pairedDeviceToken', token: 'native-token', scopes: [] }));
      const read = sync.rejected(async () => {
        if (change === 'forget') state.profile = null; else sync.dispose();
        return loadSharedGatewayProfile();
      });
      expect(await read).toBeNull();
      expect(state.profile?.credential ?? null).toBe(change === 'forget' ? null : 'rotated-token');
    }
  });
});

describe('the refusal re-read adopts only a rotation of the same pairing', () => {
  /** A pending rotation of `paired` whose shared write failed, as the refusal finds it. */
  async function pendingRotation(issuedAt = 2_000) {
    const before = await pairedDevice(1_000);
    const owner = workspace(before);
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], owner.sync, () => undefined, issuedAt);
    await settle();
    keychain.failSharedWrites = false;
    return owner;
  }

  it('never moves the app to the pairing of another gateway the user forgot', async () => {
    // Gateway A's record is stamped by this app, or unstamped from the native app or an older build.
    for (const stamped of [true, false]) {
      keychain.secure.clear(); keychain.shared.clear();
      await pairedDevice(1_000); // gateway A: both records hold its token
      if (!stamped) keychain.shared.set('credential', nativeRecord(paired.credential));
      keychain.secure.delete(PROFILE_KEY); await detachSharedPairing(); // Forget
      await reattachSharedPairing(); // pair() with gateway B's setup code
      const bootstrap: GatewayProfile = { endpoint: 'wss://other-gateway.example.test', sessionKey: paired.sessionKey, credentialKind: 'bootstrapToken', credential: 'setup-code' };
      keychain.secure.set(PROFILE_KEY, JSON.stringify(bootstrap));
      const { state, sync } = workspace(bootstrap);
      keychain.failSharedWrites = true; // B's token never reaches the shared pairing
      storeIssuedDeviceToken(bootstrap, 'gateway-b-token', ['operator.read'], sync, () => undefined, 2_000);
      await settle();
      keychain.failSharedWrites = false;
      expect(await sync.rejected()).toBeNull(); // gateway B later refuses its token
      await settle();
      expect(state.profile).toMatchObject({ endpoint: 'wss://other-gateway.example.test', credential: 'gateway-b-token' });
      expect(privateRecord()).toMatchObject({ endpoint: 'wss://other-gateway.example.test', credential: 'gateway-b-token', sharedSyncPending: true });
    }
  });

  it("does not replace a pending token with this surface's own older stamped one", async () => {
    const { state, sync } = await pendingRotation();
    // A gateway that does not know this device answers on the same address: OpenClaw reports
    // device-not-paired with the same AUTH_DEVICE_TOKEN_MISMATCH detail code.
    expect(await sync.rejected()).toBeNull();
    await settle();
    expect(state.profile?.credential).toBe('rotated-token');
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
  });

  it('skips a shared record stamped at the same time as the pending token and adopts one stamped later', async () => {
    for (const [stamp, adopts] of [[2_000, false], [2_001, true]] as const) {
      keychain.secure.clear(); keychain.shared.clear();
      const { state, sync } = await pendingRotation(2_000);
      keychain.shared.set('credential', JSON.stringify({ kind: 'pairedDeviceToken', token: 'other-surface-token', scopes: ['operator.read'], issuedAt: stamp }));
      const adopted = await sync.rejected();
      expect(adopted?.credential ?? null).toBe(adopts ? 'other-surface-token' : null);
      expect(state.profile?.credential).toBe(adopts ? 'other-surface-token' : 'rotated-token');
    }
  });

  it('keeps the pending token on disk when an unstamped shared record from an older build holds the retired one', async () => {
    // Builds from before the stamp wrote unstamped records, so this looks like a native rotation.
    keychain.secure.set(PROFILE_KEY, JSON.stringify(paired));
    keychain.shared.set('credential', nativeRecord('retired-token'));
    keychain.shared.set('endpoint', JSON.stringify({ host: 'gateway.example.test', port: 443, useTLS: true, path: '', sessionKey: paired.sessionKey }));
    const { state, sync } = workspace(paired);
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(paired, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    const pending = state.profile;
    const load = vi.fn(loadSharedGatewayProfile);
    expect((await sync.rejected(load))?.credential).toBe('retired-token');
    await settle();
    expect(state.profile?.credential).toBe('retired-token');
    // The adopted token is refused as well, so it never connects and is never written, and the
    // pending token is back in use at once, without reading again.
    expect(await sync.rejected(load)).toBe(pending);
    expect(state.profile).toBe(pending);
    expect(await sync.rejected(load)).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
    sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
  });

  it('adopts a native rotation whose endpoint is written differently for the same gateway', async () => {
    const before = await pairedDevice(1_000);
    const written = { ...before, endpoint: 'wss://Gateway.Example.test:443/' }; // as a setup code may give it
    keychain.secure.set(PROFILE_KEY, JSON.stringify(written));
    const { sync } = workspace(written);
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(written, 'rotated-token', ['operator.read'], sync, () => undefined, 2_000);
    await settle();
    keychain.shared.set('credential', nativeRecord('native-token'));
    expect((await sync.rejected())?.credential).toBe('native-token');
  });

  it('compares gateways by scheme, host, port and path', () => {
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'wss://GATEWAY.example.test:443/')).toBe(true);
    expect(sameGatewayEndpoint('ws://127.0.0.1:18789/gw', 'ws://127.0.0.1:18789/gw/')).toBe(true);
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'ws://gateway.example.test')).toBe(false);
    // The scheme alone, and a default port filled for the scheme, not for every endpoint.
    expect(sameGatewayEndpoint('wss://gateway.example.test:8443', 'ws://gateway.example.test:8443')).toBe(false);
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'wss://gateway.example.test:80')).toBe(false);
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'wss://gateway.example.test:8443')).toBe(false);
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'wss://gateway.example.test/other')).toBe(false);
    expect(sameGatewayEndpoint('wss://gateway.example.test', 'wss://other.example.test')).toBe(false);
    expect(sameGatewayEndpoint('not a url', 'not a url')).toBe(false);
  });

  it('does not use up the one re-read on a shared read that failed, and still reads once for refusals in the same tick', async () => {
    const { sync } = await pendingRotation();
    keychain.shared.set('credential', nativeRecord('native-token'));
    keychain.failSharedReads = true;
    expect(await sync.rejected()).toBeNull();
    keychain.failSharedReads = false;
    const load = vi.fn(loadSharedGatewayProfile);
    const both = await Promise.all([sync.rejected(load), sync.rejected(load)]);
    expect(both.map((adopted) => adopted?.credential ?? null)).toEqual(['native-token', null]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('adopts nothing when a connect began after the refusal, and reads again when that connect is refused', async () => {
    const { state, sync } = await pendingRotation();
    const pending = state.profile;
    keychain.shared.set('credential', nativeRecord('native-token'));
    // The read outlasts the reconnect delay: the next connect begins with the pending token.
    expect(await sync.rejected(async () => { state.revision += 1; return loadSharedGatewayProfile(); })).toBeNull();
    expect(state.profile).toBe(pending);
    keychain.failSharedWrites = true; // so the connect's retry of the shared write leaves the token pending
    sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    // That connect is refused as well: the refusal now stands, so the read counts.
    expect((await sync.rejected())?.credential).toBe('native-token');
  });

  it('writes an adoption only after a connect that used it succeeds', async () => {
    const { state, sync } = await pendingRotation();
    const pending = state.profile;
    keychain.shared.set('credential', nativeRecord('native-token'));
    expect((await sync.rejected())?.credential).toBe('native-token');
    // A connect that authenticated with the pending token reports connected first.
    state.connectedWith = pending;
    sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
    // The adopted token's own connect writes it.
    state.connectedWith = undefined;
    sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'native-token' });
    expect(privateRecord().sharedSyncPending).toBeUndefined();
  });

  it('writes an adoption only for the profile still in use when it connects', async () => {
    const { state, sync } = await pendingRotation();
    keychain.shared.set('credential', nativeRecord('native-token'));
    await sync.rejected();
    // OpenClaw issues a token on the adopted connection before it reports connected.
    storeIssuedDeviceToken(state.profile!, 'issued-token', ['operator.read'], sync, () => undefined, 3_000);
    await settle();
    sync.connected(); await settle();
    expect(privateCredential()).toBe('issued-token');
    // The same token re-issued there with wider scopes, its shared write failing, keeps its marked record.
    keychain.secure.clear(); keychain.shared.clear();
    const reissue = await pendingRotation();
    keychain.shared.set('credential', nativeRecord('native-token'));
    await reissue.sync.rejected();
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(reissue.state.profile!, 'native-token', ['operator.read', 'operator.questions'], reissue.sync, () => undefined, 3_000);
    await settle();
    reissue.sync.connected(); await settle();
    expect(privateRecord()).toMatchObject({ credential: 'native-token', scopes: ['operator.read', 'operator.questions'], sharedSyncPending: true });
    keychain.failSharedWrites = false;
    // Forget after an adoption: a later connect writes nothing back.
    keychain.secure.clear(); keychain.shared.clear();
    const second = await pendingRotation();
    keychain.shared.set('credential', nativeRecord('native-token'));
    await second.sync.rejected();
    second.state.profile = null; keychain.secure.delete(PROFILE_KEY);
    second.sync.connected(); await settle();
    expect(keychain.secure.has(PROFILE_KEY)).toBe(false);
  });
});

describe('issued device token stamps', () => {
  it('stamps a rotation after its predecessor even when the device clock stepped back', async () => {
    const before = await pairedDevice(5_000);
    const { state, sync } = workspace(before);
    expect(storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 4_000).tokenIssuedAt).toBe(5_001);
    expect(storeIssuedDeviceToken(state.profile!, 'next-token', ['operator.read'], sync, () => undefined, 9_000).tokenIssuedAt).toBe(9_000);
    const bootstrap: GatewayProfile = { ...paired, credentialKind: 'bootstrapToken', credential: 'setup-code' };
    expect(storeIssuedDeviceToken(bootstrap, 'repaired-token', ['operator.read'], workspace(bootstrap).sync, () => undefined, 3_000).tokenIssuedAt).toBe(3_000);
  });

  it('keeps a pending rotation over its retired predecessor after the clock stepped back and the shared write failed', async () => {
    const before = await pairedDevice(5_000);
    const { sync } = workspace(before);
    keychain.failSharedWrites = true;
    storeIssuedDeviceToken(before, 'rotated-token', ['operator.read'], sync, () => undefined, 4_000);
    await settle();
    keychain.failSharedWrites = false;
    expect((await coldStart()).restored?.credential).toBe('rotated-token');
    // The refusal re-read does not adopt the retired token either.
    expect(await sync.rejected()).toBeNull();
  });
});

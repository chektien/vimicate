// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Fake Keychain: the app's private SecureStore items and the shared native
// items. Tokens here are fixture strings, never real credentials.
const keychain = vi.hoisted(() => ({ secure: new Map<string, string>(), shared: new Map<string, string>() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-generation' }));
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItemAsync: async (key: string) => keychain.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { keychain.secure.set(key, value); },
  deleteItemAsync: async (key: string) => { keychain.secure.delete(key); },
}));
vi.mock('../../modules/vimicate-shared-keychain', () => ({
  getSharedKeychainItem: async (name: string) => keychain.shared.get(name) ?? null,
  setSharedKeychainItem: async (name: string, value: string) => { keychain.shared.set(name, value); },
}));
vi.mock('../storage/workspaceStore', () => ({ loadValue: async () => null }));

import { PROFILE_KEY } from './gatewayWorkspaceStorageKeys';
import type { GatewayProfile } from './setupCode';
import { saveSharedPairedProfile } from './sharedPairing';
import { useGatewayPersistedStartup } from './useGatewayPersistedStartup';

const paired: GatewayProfile = {
  endpoint: 'wss://gateway.example.test', sessionKey: 'agent:main:direct:vimicate-ios', credentialKind: 'deviceToken',
  credential: 'retired-token', scopes: ['operator.read'], authoritySource: 'sharedKeychain',
};
const restoring = { restore: () => undefined, reconcile: <T,>(projects: T) => projects, isUnread: () => false };
let root: Root;
let profileRef: { current: GatewayProfile | null };
let establishConnection: ReturnType<typeof vi.fn<(profile: GatewayProfile) => Promise<void>>>;
let detail: string;
const drain = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const privateRecord = () => JSON.parse(keychain.secure.get(PROFILE_KEY) ?? '{}') as GatewayProfile;

function Startup() {
  useGatewayPersistedStartup({
    canPublish: () => true,
    runRegistry: { current: restoring } as never, starOverrides: { current: {} } as never,
    activityLedger: { current: restoring } as never, attentionLedger: { current: restoring } as never,
    pendingFinalAnswers: { current: restoring } as never,
    setProjects: () => undefined, selectedRef: { current: '' }, selectedProjectIDRef: { current: '' }, setSelectedKey: () => undefined,
    profileRef, reconnectEnabled: { current: false }, setProfile: () => undefined, setDetail: (next) => { detail = String(next); },
    establishConnection,
  });
  return null;
}

async function coldStart() {
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Startup />); await drain(); });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  keychain.secure.clear(); keychain.shared.clear();
  profileRef = { current: null }; detail = '';
  establishConnection = vi.fn(async () => undefined);
  // Both records held the retired token, stamped when it was issued.
  await saveSharedPairedProfile({ ...paired, tokenIssuedAt: 1_000 }, paired.credential, ['operator.read']);
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it('connects a cold start with a private token whose shared write is still pending, and leaves its record as written', async () => {
  const pending = JSON.stringify({ ...paired, credential: 'rotated-token', tokenIssuedAt: 2_000, sharedSyncPending: true });
  keychain.secure.set(PROFILE_KEY, pending);
  await coldStart();
  expect(establishConnection).toHaveBeenCalledTimes(1);
  expect(establishConnection.mock.calls[0]?.[0]).toMatchObject({ credential: 'rotated-token', sharedSyncPending: true });
  expect(profileRef.current?.credential).toBe('rotated-token');
  expect(keychain.secure.get(PROFILE_KEY)).toBe(pending);
  expect(detail).toBe('paired profile restored');
});

it('still connects from the shared pairing, and copies it to the private record, when nothing is pending', async () => {
  keychain.secure.set(PROFILE_KEY, JSON.stringify({ ...paired, credential: 'private-token', tokenIssuedAt: 2_000 }));
  await coldStart();
  expect(establishConnection.mock.calls[0]?.[0]).toMatchObject({ credential: 'retired-token' });
  expect(privateRecord().credential).toBe('retired-token');
  expect(detail).toBe('shared native device pairing restored');
});

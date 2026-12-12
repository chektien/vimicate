// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
const probe = vi.hoisted(() => ({
  listeners: new Set<(state: string) => void>(), currentState: 'active', claimAppState: false, internalRelease: 0,
  counts: { appStateAdded: 0, appStateRemoved: 0, watchStarted: 0, watchStopped: 0, released: 0, onEventAssigned: 0, mountActions: 0, disconnects: 0 },
  clients: [] as { status: string; connectionRevision: number; onStatus: (status: string) => void; onEvent: (event: unknown) => void; talk: { live: boolean; listeners: Set<() => void> } }[],
  latestRecovery: null as null | (() => void), recoveryCalls: [] as boolean[],
  /** While set, a connect reports `connecting` and waits for it, so a test can act mid-handshake. */
  connectGate: null as null | Promise<void>,
  saveShared: vi.fn<(profile: unknown, token: string, scopes: string[]) => Promise<void>>(),
  loadShared: vi.fn<() => Promise<unknown>>(),
  /** Credentials each connect used, and those OpenClaw refuses as a mismatched device token (space-separated). */
  connects: [] as string[], refusedToken: '',
  /** SecureStore writes, as [key, value]. */
  secureWrites: [] as [string, string][],
  rows: [] as Record<string, unknown>[], census: vi.fn<() => Promise<Record<string, unknown>>>(), history: vi.fn<(key: string) => Promise<Record<string, unknown>>>(), requests: [] as string[],
}));
vi.mock('react-native', () => ({ AppState: {
  get currentState() { return probe.currentState; },
  addEventListener: (_: string, listener: (state: string) => void) => {
    // The lifecycle owner subscribes first after its mount action; other hooks' listeners are not counted.
    const owned = probe.claimAppState; probe.claimAppState = false;
    if (owned) probe.counts.appStateAdded++;
    probe.listeners.add(listener);
    return { remove: () => { if (owned) probe.counts.appStateRemoved++; probe.listeners.delete(listener); } };
  },
} }));
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly', getItemAsync: async () => null, setItemAsync: async (key: string, value: string) => { probe.secureWrites.push([key, value]); }, deleteItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture' }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ latestFatalDiagnostic: () => null, recentViewportDiagnostics: () => [], recordViewportDiagnostic: vi.fn() }));
vi.mock('./deviceIdentity', () => ({ resetLocalDeviceIdentityIfSimulator: async () => {} }));
vi.mock('./sharedPairing', () => ({ loadSharedGatewayProfile: () => probe.loadShared(), saveSharedPairedProfile: (...args: [unknown, string, string[]]) => probe.saveShared(...args), reattachSharedPairing: async () => {}, detachSharedPairing: async () => {} }));
vi.mock('../storage/workspaceStore', () => ({
  loadValue: async () => null, saveValue: async () => {}, setWorkspacePersistenceActive: () => {},
  saveTranscriptCache: async () => {}, loadTranscriptCache: async () => null,
  saveHistoryReviewCache: async () => {}, loadHistoryReviewCache: async () => null,
}));
vi.mock('./gatewayAppLifecycle', async importOriginal => {
  const actual = await importOriginal<typeof import('./gatewayAppLifecycle')>();
  return { ...actual, gatewayAppMountLifecycleAction: (state: string) => { probe.counts.mountActions++; probe.claimAppState = true; return actual.gatewayAppMountLifecycleAction(state); } };
});
vi.mock('./sceneSocketGrace', async importOriginal => {
  const actual = await importOriginal<typeof import('./sceneSocketGrace')>();
  // Counts only owner-initiated release(), not the release() that suspend() and background run internally.
  class CountedSceneSocketGrace extends actual.SceneSocketGrace {
    override release() { if (!probe.internalRelease) probe.counts.released++; super.release(); }
    override suspend(...args: Parameters<InstanceType<typeof actual.SceneSocketGrace>['suspend']>) { probe.internalRelease++; try { super.suspend(...args); } finally { probe.internalRelease--; } }
    override releaseUnlessHeld() { probe.internalRelease++; try { super.releaseUnlessHeld(); } finally { probe.internalRelease--; } }
    override releaseIfUnheld() { probe.internalRelease++; try { super.releaseIfUnheld(); } finally { probe.internalRelease--; } }
    override watchCalls(...args: Parameters<InstanceType<typeof actual.SceneSocketGrace>['watchCalls']>) {
      probe.counts.watchStarted++; const stop = super.watchCalls(...args);
      return () => { probe.counts.watchStopped++; stop(); };
    }
  }
  return { ...actual, SceneSocketGrace: CountedSceneSocketGrace };
});
// Records whether each pending-final recovery a resume starts is the latest
// render's action. Its identity changes with the selected thread.
vi.mock('./useGatewayFinalAnswerRecovery', async importOriginal => {
  const actual = await importOriginal<typeof import('./useGatewayFinalAnswerRecovery')>();
  const wrappers = new WeakMap<() => void, () => void>();
  return { useGatewayFinalAnswerRecovery: (...args: Parameters<typeof actual.useGatewayFinalAnswerRecovery>) => {
    const owner = actual.useGatewayFinalAnswerRecovery(...args); const recover = owner.recoverPendingFinalAnswers; probe.latestRecovery = recover;
    if (!wrappers.has(recover)) wrappers.set(recover, () => { probe.recoveryCalls.push(recover === probe.latestRecovery); recover(); });
    return { ...owner, recoverPendingFinalAnswers: wrappers.get(recover)! };
  } };
});
vi.mock('./OpenClawClient', () => ({ OpenClawClient: class {
  status = 'idle'; connectionRevision = 0; onStatus = (_status: string, _detail?: string, _cause?: unknown) => {};
  /** The profile the latest connect used, as the real client keeps it. */
  profileForUpgrade: unknown = null;
  private eventHandler: (event: unknown) => void = () => {};
  get onEvent() { return this.eventHandler; }
  set onEvent(handler: (event: unknown) => void) { probe.counts.onEventAssigned++; this.eventHandler = handler; }
  talk = { live: false, listeners: new Set<() => void>(), onLiveChange(listener: () => void) {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  } };
  constructor() { probe.clients.push(this); }
  async connect(target: { credential: string }) {
    const revision = ++this.connectionRevision;
    this.profileForUpgrade = target;
    probe.connects.push(target.credential);
    if (probe.refusedToken.split(' ').includes(target.credential)) {
      const refusal = Object.assign(new Error('unauthorized: device token mismatch'), { gatewayDetailCode: 'AUTH_DEVICE_TOKEN_MISMATCH' });
      this.status = 'error'; this.onStatus('error', refusal.message, refusal);
      throw refusal;
    }
    if (probe.connectGate) {
      this.status = 'connecting'; this.onStatus('connecting');
      await probe.connectGate;
      if (this.connectionRevision !== revision) throw new Error('Gateway connection was replaced.');
    }
    this.status = 'connected'; this.onStatus('connected');
  }
  disconnect() { probe.counts.disconnects++; this.connectionRevision++; this.status = 'idle'; this.onStatus('idle'); }
  hasOperatorScope() { return false; }
  listSessions() { return probe.census(); }
  readRegistry() { return Promise.resolve({ projects: { markdown: ['a', 'b'].map(key => `## ${key}\n- id: ${key}\n- backend: openclaw\n- session: ${key}`).join('\n') }, threads: { json: '{"threads":[]}' } }); }
  readSessionRunTruth(key: string) { return Promise.resolve({ session: probe.rows.find(row => row.key === key) }); }
  async request(method: string) { probe.requests.push(method); return method === 'sessions.patch' ? { applied: true } : {}; }
  async listCommands() { return { commands: [] }; } async listModels() { return { models: [] }; }
  async listApprovals() { return { approvals: [] }; } async providerUsage() { return { payload: {}, billing: null }; }
  sessionEventRevision() { return '0:0'; } async followSession() {} history(key: string) { return probe.history(key); }
  decorateMessages(messages: WorkspaceMessage[]) { return messages; }
} }));
import { useGatewayWorkspace } from './useGatewayWorkspace';
import { PROFILE_KEY } from './gatewayWorkspaceStorageKeys';
const now = 1_800_000_000_000;
const generations: Record<string, string> = { a: '00000000-0000-4000-8000-000000000001', b: '00000000-0000-4000-8000-000000000002' };
let root: Root;
let gateway: ReturnType<typeof useGatewayWorkspace>;
const drain = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const client = () => probe.clients.at(-1)!;
const emit = async (frame: Record<string, unknown>) => act(async () => { client().onEvent(frame); await drain(); });
const settle = async (ms = 5001) => act(async () => { await vi.advanceTimersByTimeAsync(ms); await drain(); });
const scene = async (state: string) => act(async () => { probe.currentState = state; for (const listener of [...probe.listeners]) listener(state); await drain(); });
const select = async (key: string) => act(async () => { gateway.selectProject(key); await drain(); });
const subscriptionCounts = () => {
  const { appStateAdded, appStateRemoved, watchStarted, watchStopped, released, onEventAssigned, mountActions } = probe.counts;
  return { appStateAdded, appStateRemoved, watchStarted, watchStopped, released, onEventAssigned, mountActions };
};
const once = { appStateAdded: 1, appStateRemoved: 0, watchStarted: 1, watchStopped: 0, released: 0, onEventAssigned: 1, mountActions: 1 };
function Component() { gateway = useGatewayWorkspace({ restorePersisted: false }); return null; }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers(); vi.setSystemTime(now);
  probe.listeners.clear(); probe.clients = []; probe.connectGate = null; probe.claimAppState = false; probe.internalRelease = 0; probe.recoveryCalls = []; probe.latestRecovery = null; probe.requests = []; probe.currentState = 'active';
  for (const key of Object.keys(probe.counts) as (keyof typeof probe.counts)[]) probe.counts[key] = 0;
  probe.saveShared.mockReset().mockResolvedValue(undefined);
  probe.loadShared.mockReset().mockResolvedValue(null); probe.connects = []; probe.refusedToken = ''; probe.secureWrites = [];
  probe.rows = ['a', 'b'].map(key => ({ key, sessionId: generations[key], unread: false, hasActiveRun: false, lastActivityAt: now - 100 }));
  probe.census.mockReset().mockImplementation(async () => ({ sessions: probe.rows.map(row => ({ ...row })) }));
  probe.history.mockReset().mockImplementation(async key => ({ sessionKey: key, sessionId: generations[key], messages: [{ id: `${key}-prompt`, role: 'user', content: `Prompt in ${key}`, timestamp: now - 100 }] }));
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Component />); await drain(); });
  await act(async () => { await gateway.connect({ endpoint: 'ws://fixture.invalid', sessionKey: 'a', credentialKind: 'token', credential: 'fixture' }); await drain(); });
  await settle();
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps one lifecycle subscription across thread switches and ordinary event traffic', async () => {
  expect(gateway.projects.map(project => project.sessionKey)).toEqual(expect.arrayContaining(['a', 'b']));
  expect(subscriptionCounts()).toEqual(once);
  await select('b'); await settle();
  expect(gateway.messageSessionKey).toBe('b');
  await emit({ type: 'event', event: 'chat', payload: { sessionKey: 'a', sessionId: generations.a, runId: 'offscreen', state: 'final', timestamp: now + 20, message: { role: 'assistant', content: 'Offscreen reply' } } });
  await emit({ type: 'event', event: 'chat', payload: { sessionKey: 'b', sessionId: generations.b, runId: 'visible', state: 'final', timestamp: now + 30, message: { role: 'assistant', content: 'Visible reply' } } });
  await emit({ type: 'event', event: 'sessions.changed', payload: { sessionKey: 'a', phase: 'message' } }); await settle();
  await select('a'); await settle(); await select('b'); await settle();
  expect(gateway.messages.some(message => message.text === 'Visible reply')).toBe(true);
  expect(subscriptionCounts()).toEqual(once);
});

it('suspends and resumes with the latest handlers after a thread switch', async () => {
  await select('b'); await settle();
  await emit({ type: 'event', event: 'chat', payload: { sessionKey: 'b', sessionId: generations.b, runId: 'before', state: 'final', timestamp: now + 30, message: { role: 'assistant', content: 'Before away' } } });
  const disconnects = probe.counts.disconnects; probe.recoveryCalls = [];
  // A transient interruption keeps the socket and resumes it with a health probe.
  await scene('inactive');
  expect(probe.counts.disconnects).toBe(disconnects);
  await scene('active'); await settle();
  expect(probe.counts.disconnects).toBe(disconnects);
  expect(probe.requests).toContain('health');
  expect(probe.recoveryCalls).toEqual([true]);
  // Background releases it and the next foreground reconnects.
  await scene('inactive'); await scene('background');
  expect(probe.counts.disconnects).toBe(disconnects + 1);
  await scene('active'); await settle();
  expect(client().status).toBe('connected');
  expect(probe.recoveryCalls).toEqual([true, true]);
  await emit({ type: 'event', event: 'chat', payload: { sessionKey: 'b', sessionId: generations.b, runId: 'after', state: 'final', timestamp: now + 40, message: { role: 'assistant', content: 'After resume' } } }); await settle();
  expect(gateway.messageSessionKey).toBe('b');
  expect(gateway.messages.some(message => message.text === 'After resume')).toBe(true);
  expect(subscriptionCounts()).toEqual(once);
});

it('holds a Live Voice socket through background after a thread switch and releases it when the call ends', async () => {
  await select('b'); await settle();
  const disconnects = probe.counts.disconnects;
  client().talk.live = true;
  await scene('inactive'); await scene('background');
  expect(probe.counts.disconnects).toBe(disconnects);
  await act(async () => { client().talk.live = false; for (const listener of [...client().talk.listeners]) listener(); await drain(); });
  expect(probe.counts.disconnects).toBe(disconnects + 1);
});

it('reconnects a Live Voice socket that drops in the background, for the call alone, and resumes that socket on return', async () => {
  await select('b'); await settle();
  const disconnects = probe.counts.disconnects;
  client().talk.live = true;
  await scene('inactive'); await scene('background');
  const revision = client().connectionRevision;
  probe.requests = [];
  // The socket drops while the screen is locked and the call is rejoining.
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  await settle(1_000);
  expect(client().status).toBe('connected');
  expect(client().connectionRevision).toBe(revision + 1);
  // Only the socket: registry and history wait for the foreground.
  expect(probe.requests).toEqual([]);
  // Back in the foreground the reconnected socket is resumed, not replaced.
  await scene('active'); await settle();
  expect(probe.counts.disconnects).toBe(disconnects);
  expect(probe.requests).toContain('health');
  // Away again, the call ends: the adopted socket is the one released.
  await scene('inactive'); await scene('background');
  await act(async () => { client().talk.live = false; for (const listener of [...client().talk.listeners]) listener(); await drain(); });
  expect(probe.counts.disconnects).toBe(disconnects + 1);
});

it('drops a background reconnect whose call ended mid-handshake, and stops retrying', async () => {
  await select('b'); await settle();
  client().talk.live = true;
  await scene('inactive'); await scene('background');
  const disconnects = probe.counts.disconnects;
  let open!: () => void;
  probe.connectGate = new Promise(resolve => { open = resolve; });
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  await settle(1_000);
  expect(client().status).toBe('connecting');
  // The call ends while the socket is still being opened: that socket is disconnected, not left behind.
  await act(async () => { client().talk.live = false; for (const listener of [...client().talk.listeners]) listener(); await drain(); });
  expect(probe.counts.disconnects).toBe(disconnects + 1);
  probe.connectGate = null;
  await act(async () => { open(); await drain(); });
  expect(client().status).not.toBe('connected');
  const revision = client().connectionRevision;
  await settle(60_000);
  expect(client().connectionRevision).toBe(revision);
});

it('shows the socket a call reconnected in the background as connected on return', async () => {
  await select('b'); await settle();
  client().talk.live = true;
  // The socket drops in the foreground, and the app leaves before the workspace reconnects it.
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  expect(gateway.status).toBe('disconnected');
  await scene('inactive'); await scene('background');
  await settle(1_000);
  expect(client().status).toBe('connected');
  const disconnects = probe.counts.disconnects;
  await scene('active'); await settle();
  expect(gateway.status).toBe('connected');
  expect(probe.counts.disconnects).toBe(disconnects);
});

it('retries a failed shared pairing write for a token issued during a background call on the next foreground connect', async () => {
  client().talk.live = true;
  await scene('inactive'); await scene('background');
  probe.saveShared.mockRejectedValueOnce(new Error('Keychain status -25308'));
  const issue = (client() as unknown as { onIssuedDeviceToken: (token: string, scopes: string[]) => void }).onIssuedDeviceToken;
  await act(async () => { issue('rotated-token', ['operator.read']); await drain(); });
  expect(probe.saveShared).toHaveBeenCalledTimes(1);
  // The call ends and the app returns: the foreground connect writes the shared pairing again.
  await act(async () => { client().talk.live = false; for (const listener of [...client().talk.listeners]) listener(); await drain(); });
  await scene('active'); await settle();
  expect(client().status).toBe('connected');
  expect(probe.saveShared).toHaveBeenCalledTimes(2);
  expect(probe.saveShared.mock.calls[1]?.[1]).toBe('rotated-token');
  // Once it lands, later connects have nothing to retry.
  await scene('inactive'); await scene('background'); await scene('active'); await settle();
  expect(client().status).toBe('connected');
  expect(probe.saveShared).toHaveBeenCalledTimes(2);
});

it('adopts the token another surface stored once OpenClaw refuses a token still waiting for its shared write', async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  const issue = (client() as unknown as { onIssuedDeviceToken: (token: string, scopes: string[]) => void }).onIssuedDeviceToken;
  await act(async () => { issue('rotated-token', ['operator.read']); await drain(); });
  // The native app rotated afterwards: OpenClaw retired this surface's token and the shared record holds the native one.
  probe.loadShared.mockResolvedValue({ endpoint: 'ws://fixture.invalid', sessionKey: 'a', credentialKind: 'deviceToken', credential: 'native-token', authoritySource: 'sharedKeychain' });
  probe.refusedToken = 'rotated-token'; probe.connects = [];
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  await settle(1_000);
  expect(probe.connects).toEqual(['rotated-token', 'native-token']);
  expect(client().status).toBe('connected');
  expect(gateway.profile?.credential).toBe('native-token');
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
  // The adopted token is not pending, so a later refusal reads nothing more.
  probe.refusedToken = 'native-token';
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  await settle(60_000);
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
});

const issueToken = async (token: string) => {
  const issue = (client() as unknown as { onIssuedDeviceToken: (token: string, scopes: string[]) => void }).onIssuedDeviceToken;
  await act(async () => { issue(token, ['operator.read']); await drain(); });
};
const native = { endpoint: 'ws://fixture.invalid', sessionKey: 'a', credentialKind: 'deviceToken', credential: 'native-token', authoritySource: 'sharedKeychain' };
const drop = async () => act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
/** The private profile records written, oldest first. */
const privateWrites = () => probe.secureWrites.filter(([key]) => key === PROFILE_KEY).map(([, value]) => JSON.parse(value) as { credential: string; sharedSyncPending?: boolean });

it('writes an adopted token to the private record only once it connects', async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  await issueToken('rotated-token');
  probe.loadShared.mockResolvedValue(native);
  probe.refusedToken = 'rotated-token'; probe.connects = []; probe.secureWrites = [];
  await drop(); await settle(1_000);
  expect(probe.connects).toEqual(['rotated-token', 'native-token']);
  expect(privateWrites().map(({ credential, sharedSyncPending }) => [credential, Boolean(sharedSyncPending)])).toEqual([['native-token', false]]);
});

it('never writes an adopted token OpenClaw refuses as well', async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  await issueToken('rotated-token');
  probe.loadShared.mockResolvedValue(native);
  probe.refusedToken = 'rotated-token native-token'; probe.connects = []; probe.secureWrites = [];
  await drop(); await settle(60_000);
  expect(probe.connects.slice(0, 2)).toEqual(['rotated-token', 'native-token']);
  expect(privateWrites()).toEqual([]);
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
});

it('puts the pending token back once the adopted token is refused too, and recovers on it without reading again', async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  await issueToken('rotated-token');
  probe.loadShared.mockResolvedValue(native);
  probe.refusedToken = 'rotated-token native-token'; probe.connects = []; probe.secureWrites = [];
  await drop(); await settle(1_000);
  expect(probe.connects).toEqual(['rotated-token', 'native-token', 'rotated-token']);
  expect(gateway.profile?.credential).toBe('rotated-token');
  // The refusal was transient (another instance answered on the address): the pending token connects again.
  probe.refusedToken = '';
  await settle(60_000);
  expect(client().status).toBe('connected');
  expect(new Set(probe.connects.slice(2))).toEqual(new Set(['rotated-token']));
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
  expect(privateWrites().map(({ credential }) => credential)).not.toContain('native-token');
});

/** A pending token is refused and the shared read stays in flight past the next reconnect; returns its release. */
const pendingWithSlowRead = async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  await issueToken('rotated-token');
  let release!: (value: unknown) => void;
  probe.loadShared.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  probe.refusedToken = 'rotated-token'; probe.connects = []; probe.secureWrites = [];
  await drop(); await settle(600);
  expect(probe.connects).toEqual(['rotated-token']);
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
  // The refusal was not a revocation (another instance answered on the address), so the next attempt is accepted.
  probe.refusedToken = '';
  return (value: unknown) => act(async () => { release(value); await drain(); });
};

it('does not write a shared record the read returned while a connect with the pending token was succeeding', async () => {
  const release = await pendingWithSlowRead();
  let open!: () => void; probe.connectGate = new Promise<void>(resolve => { open = resolve; });
  await settle(5_000);
  expect(probe.connects).toEqual(['rotated-token', 'rotated-token']);
  expect(client().status).toBe('connecting');
  await release(native);
  await act(async () => { open(); await drain(); });
  probe.connectGate = null;
  await settle(1_000);
  expect(client().status).toBe('connected');
  expect(probe.connects).toEqual(['rotated-token', 'rotated-token']);
  expect(privateWrites().map(({ credential }) => credential)).not.toContain('native-token');
  expect(gateway.profile?.credential).toBe('rotated-token');
});

it('keeps the pending token in use when it connected again before the shared read returned', async () => {
  const release = await pendingWithSlowRead();
  await settle(5_000);
  expect(probe.connects).toEqual(['rotated-token', 'rotated-token']);
  expect(client().status).toBe('connected');
  await release(native);
  await settle(1_000);
  expect(privateWrites().map(({ credential }) => credential)).not.toContain('native-token');
  expect(gateway.profile?.credential).toBe('rotated-token');
});

it('reads nothing when a token that is not pending is refused, and keeps retrying on the ladder', async () => {
  probe.loadShared.mockResolvedValue(native);
  probe.refusedToken = 'fixture'; probe.connects = [];
  await drop(); await settle(60_000);
  expect(probe.loadShared).not.toHaveBeenCalled();
  expect(new Set(probe.connects)).toEqual(new Set(['fixture']));
});

it('adopts for a background call, writes the adoption once it connects there, and publishes it on return', async () => {
  probe.saveShared.mockRejectedValue(new Error('Keychain status -25308'));
  await issueToken('rotated-token');
  client().talk.live = true;
  await scene('inactive'); await scene('background');
  probe.loadShared.mockResolvedValue(native);
  probe.refusedToken = 'rotated-token'; probe.connects = []; probe.secureWrites = [];
  await drop(); await settle(120_000);
  expect(probe.connects.at(-1)).toBe('native-token');
  expect(client().status).toBe('connected');
  expect(probe.loadShared).toHaveBeenCalledTimes(1);
  expect(gateway.profile?.credential).toBe('rotated-token');
  expect(privateWrites().map(({ credential }) => credential)).toEqual(['native-token']);
  await scene('active'); await settle();
  expect(gateway.profile?.credential).toBe('native-token');
});

it('never reconnects in the background without a live call', async () => {
  await scene('inactive'); await scene('background');
  const revision = client().connectionRevision;
  await act(async () => { client().status = 'disconnected'; client().onStatus('disconnected'); await drain(); });
  await settle(60_000);
  expect(client().connectionRevision).toBe(revision);
});

it('cleans the subscription up exactly once on unmount and subscribes a remounted client once', async () => {
  await select('b'); await settle();
  await act(async () => root.unmount());
  expect(subscriptionCounts()).toEqual({ ...once, appStateRemoved: 1, watchStopped: 1, released: 1 });
  expect(probe.listeners.size).toBe(0);
  // The client is created once per mount, so a new client arrives only with a remount.
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Component />); await drain(); });
  expect(probe.clients).toHaveLength(2);
  expect(subscriptionCounts()).toEqual({ appStateAdded: 2, appStateRemoved: 1, watchStarted: 2, watchStopped: 1, released: 1, onEventAssigned: 2, mountActions: 2 });
});

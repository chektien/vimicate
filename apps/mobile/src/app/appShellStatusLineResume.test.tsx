// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// The real AppShell, workspace hooks, quota owner, lifecycle subscription and
// StatusLine across a long background and fresh reconnect. Only the transport,
// native hosts and unrelated panes are stubbed.
type Usage = {
  payload: Record<string, unknown>;
  billing: null;
  clockOffsetMs?: number;
  antigravityObservedAt?: number | null;
};
type FakeClient = {
  status: string;
  onStatus?: (status: string, detail?: string) => void;
  onEvent?: (event: unknown) => void;
};
const IPAD = { isPad: true, width: 1200, height: 900 };
const IPHONE = { isPad: false, width: 393, height: 852 };
const probe = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  startupSeen: [] as string[],
  gateway: {} as Record<string, unknown>,
  device: { isPad: true, width: 1200, height: 900 },
  appStateListeners: new Set<(state: string) => void>(),
  appState: 'active',
  storage: new Map<string, string>(),
  sessions: [] as Record<string, unknown>[],
  registry: null as Record<string, unknown> | null,
  registryReads: [] as (() => Promise<Record<string, unknown>>)[],
  usage: [] as (() => Promise<Usage>)[],
  usageReads: 0,
  // Holds the socket open in `connecting` until the test releases it.
  connectGate: null as Promise<void> | null,
  // The Gateway cannot be reached, so every socket attempt fails.
  offline: false,
  client: null as null | FakeClient,
}));
vi.mock('../../modules/vimicate-voice', () => ({
  nativeVoiceAudio: {
    available: false,
    permission: async () => 'undetermined',
    requestPermission: async () => 'denied',
    start: async () => ({ route: '' }),
    enqueuePlayback: () => undefined,
    flushPlayback: () => undefined,
    stop: async () => undefined,
    subscribe: () => () => undefined,
  },
}));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  type HostProps = { children?: React.ReactNode; accessibilityLabel?: string };
  type TextProps = HostProps & { accessibilityRole?: string };
  type PressableProps = HostProps & { onPress?: () => void };
  const Host = ({ children, accessibilityLabel }: HostProps) =>
    createElement('div', { 'aria-label': accessibilityLabel }, children);
  const Text = ({ children, accessibilityLabel, accessibilityRole }: TextProps) =>
    createElement('span', { 'aria-label': accessibilityLabel, 'data-role': accessibilityRole }, children);
  const Pressable = ({ children, onPress, accessibilityLabel }: PressableProps) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children);
  const AppState = {
    get currentState() {
      return probe.appState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      probe.appStateListeners.add(listener);
      return {
        remove() {
          probe.appStateListeners.delete(listener);
        },
      };
    },
  };
  return {
    View: Host,
    ScrollView: Host,
    Text,
    Pressable,
    Platform: {
      OS: 'ios',
      get isPad() {
        return probe.device.isPad;
      },
    },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {}, hairlineWidth: 1 },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: probe.device.width, height: probe.device.height, scale: 2, fontScale: 1 }),
    AppState,
  };
});
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaView: (await import('react-native')).View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('../../modules/vimicate-editor', async () => ({
  PromptDropSurface: (await import('react-native')).View,
  default: { setClipboardText: vi.fn() },
  VimicateEditorView: () => null,
}));
vi.mock('expo-symbols', async () => ({ SymbolView: (await import('react-native')).View }));
vi.mock('../../modules/vimicate-diagnostics', () => ({
  recordViewportDiagnostic: vi.fn(),
  latestFatalDiagnostic: () => null,
  recentViewportDiagnostics: () => [],
}));
vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'fixture',
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../gateway/deviceIdentity', () => ({ resetLocalDeviceIdentityIfSimulator: async () => {} }));
vi.mock('../gateway/sharedPairing', () => ({
  loadSharedGatewayProfile: async () => ({
    url: 'ws://fixture.invalid',
    endpoint: 'ws://fixture.invalid',
    sessionKey: 'agent:main:main',
    credentialKind: 'token',
    credential: 'fixture',
  }),
  saveSharedPairedProfile: async () => {},
  reattachSharedPairing: async () => {},
  detachSharedPairing: async () => {},
}));
vi.mock('../gateway/useGatewayWorkspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../gateway/useGatewayWorkspace')>();
  return {
    useGatewayWorkspace: (...args: Parameters<typeof actual.useGatewayWorkspace>) => {
      const gateway = actual.useGatewayWorkspace(...args);
      probe.gateway = gateway;
      return gateway;
    },
  };
});
vi.mock('../gateway/OpenClawClient', () => ({
  OpenClawClient: class {
    status = 'idle';
    connectionRevision = 0;
    onStatus?: (status: string, detail?: string) => void;
    onEvent?: (event: unknown) => void;

    constructor() {
      probe.client = this;
    }

    // Like the real client, a connect publishes `connecting` first and the
    // socket opens (or fails) on a later task, so React paints the transition.
    async connect() {
      this.connectionRevision += 1;
      this.status = 'connecting';
      this.onStatus?.('connecting', 'ws://fixture.invalid');
      await (probe.connectGate ?? new Promise(resolve => setTimeout(resolve, 0)));
      if (probe.offline) {
        this.status = 'error';
        this.onStatus?.('error', 'Gateway WebSocket failed');
        throw new Error('Gateway WebSocket failed');
      }
      this.status = 'connected';
      this.onStatus?.('connected', 'protocol hello-ok + health');
    }

    disconnect() {
      this.connectionRevision += 1;
      this.status = 'idle';
      this.onStatus?.('idle', 'socket closed');
    }

    hasOperatorScope() {
      return false;
    }

    async listSessions() {
      return { sessions: probe.sessions.map(row => ({ ...row })) };
    }

    async request(method: string) {
      if (method === 'health') return {};
      if (method === 'question.list') return { questions: [] };
      throw Object.assign(new Error(`unknown method: ${method}`), { gatewayCode: 'INVALID_REQUEST' });
    }

    async readRegistry() {
      const next = probe.registryReads.shift();
      return next ? next() : probe.registry ?? { version: 1, projects: [] };
    }

    async listCommands() {
      return { commands: [] };
    }

    async listModels() {
      return { models: [] };
    }

    async listApprovals() {
      return { approvals: [] };
    }

    // The real request refuses while the socket is not open.
    async providerUsage() {
      if (this.status !== 'connected') throw new Error('Gateway is not connected');
      probe.usageReads += 1;
      const next = probe.usage.shift();
      return next ? next() : healthyUsage();
    }

    sessionEventRevision() {
      return '0:0';
    }

    async followSession() {}

    async send() {
      return { runId: 'sent' };
    }

    async history(key: string) {
      return { sessionKey: key, messages: [{ id: `ready-${key}`, role: 'assistant', content: 'Ready.' }] };
    }

    decorateMessages(messages: WorkspaceMessage[]) {
      return messages;
    }
  },
}));
vi.mock('../storage/workspaceStore', () => ({
  loadValue: async (key: string) => probe.storage.get(key) ?? null,
  saveValue: async (key: string, value: string) => {
    probe.storage.set(key, value);
  },
  loadDraft: async () => '',
  saveDraft: async () => {},
  loadPromptHistory: async () => [],
  appendPromptHistory: async () => {},
  loadCommandHistory: async () => [],
  appendCommandHistory: async () => {},
  setWorkspacePersistenceActive: () => {},
  saveTranscriptCache: async () => {},
  loadTranscriptCache: async () => null,
  saveHistoryReviewCache: async () => {},
  loadHistoryReviewCache: async () => null,
}));
vi.mock('../prompt/usePromptAttachmentController', () => ({
  usePromptAttachmentController: () => ({
    attachments: [],
    pendingDrafts: false,
    importing: false,
    snapshot: () => [],
    isImporting: () => false,
    payloads: async () => [],
    clear: () => {},
  }),
}));
vi.mock('../updates/useAppUpdateNotice', () => ({
  useAppUpdateNotice: () => ({
    showNotes: () => '',
    check: async () => '',
    presentation: { visible: false },
    expanded: false,
    updateKey: '',
  }),
}));
vi.mock('@shopify/flash-list', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  const handle = () => ({
    getLayout: () => undefined,
    getAbsoluteLastScrollOffset: () => 0,
    getWindowSize: () => ({ width: 900, height: 500 }),
    getChildContainerDimensions: () => ({ height: 2000 }),
    getFirstItemOffset: () => 0,
    scrollToIndex: async () => {},
    scrollToOffset: async () => {},
  });
  return {
    FlashList: forwardRef((_props: Record<string, unknown>, ref) => {
      useImperativeHandle(ref, handle, []);
      return createElement('div', { 'data-testid': 'transcript' });
    }),
  };
});
vi.mock('../transcript/openTranscriptLink', () => ({
  openTranscriptLink: vi.fn(),
  transcriptLinkAccessibilityHint: () => '',
  transcriptLinkAccessibilityLabel: () => 'Open link',
}));
vi.mock('../transcript/TranscriptSourceRow', () => ({ TranscriptSourceRow: () => null }));
vi.mock('../transcript/TranscriptMediaViewer', () => ({ TranscriptMediaViewer: () => null }));
vi.mock('../gateway/PairingBar', () => ({ PairingBar: () => null }));
vi.mock('../prompt/PromptPane', () => ({ PromptPane: () => null }));
// The project list is never rendered, as on an iPhone with the drawer closed.
vi.mock('../workspace/ProjectRail', () => ({ ProjectRail: () => null }));
vi.mock('../ui/StatusLine', async (importOriginal) => {
  const { createElement } = await import('react');
  const actual = await importOriginal<typeof import('../ui/StatusLine')>();
  return {
    StatusLine: (props: Parameters<typeof actual.StatusLine>[0]) => {
      probe.status = props;
      probe.startupSeen.push(props.startup ?? '');
      return createElement('div', { 'data-testid': 'status-line' }, createElement(actual.StatusLine, props));
    },
  };
});
vi.mock('../ui/WorkspaceHeader', () => ({ WorkspaceHeader: () => null }));
vi.mock('../ui/WorkspacePaneControls', () => ({ WorkspacePaneControls: () => null }));
vi.mock('../projectFiles/ProjectFilesPane', () => ({ ProjectFilesPane: () => null }));
vi.mock('../ui/WorkspaceCommandBar', () => ({ WorkspaceCommandBar: () => null }));
vi.mock('../updates/AppUpdateNotice', () => ({ AppUpdateNotice: () => null }));
vi.mock('../layout/WorkspaceDivider', () => ({ WorkspaceDivider: () => null }));
vi.mock('../layout/CompactProjectDrawer', () => ({ CompactProjectDrawer: () => null }));
vi.mock('../layout/SoftwareKeyboardViewport', async () => ({
  SoftwareKeyboardViewport: (await import('react-native')).View,
}));
vi.mock('../ui/PaneFontPinchSurface', async () => ({
  PaneFontPinchSurface: (await import('react-native')).View,
}));
vi.mock('./BottomSafeAreaChrome', async () => ({ BottomSafeAreaChrome: (await import('react-native')).View }));

import { AppShell } from './AppShell';

const ROOT = 'agent:main:direct:vimicate-ios:project:demo';
const CODEX = `${ROOT}:thread:codex`;
const AGY = `${ROOT}:thread:agy`;
const HOUR = 60 * 60 * 1000;
// Keeps reset countdowns on whole minutes despite real elapsed test time.
const SLACK = 30_000;
const realNow = Date.now.bind(Date);
let skew = 0;

function healthyUsage(): Promise<Usage> {
  const now = Date.now();
  const openai = { provider: 'openai', windows: [{ label: '5h', usedPercent: 20, resetAt: now + 2 * HOUR + SLACK }] };
  const antigravity = {
    provider: 'acp-antigravity',
    antigravityGroup: 'gemini',
    observedAt: now,
    windows: [{ label: '5h', percentLeft: 70, resetAt: now + HOUR + SLACK }],
  };
  return Promise.resolve({ billing: null, antigravityObservedAt: now, payload: { updatedAt: now, providers: [openai, antigravity] } });
}

function deferredUsage() {
  let settleRead!: (value: Usage | Error) => void;
  const promise = new Promise<Usage>((resolve, reject) => {
    settleRead = value => (value instanceof Error ? reject(value) : resolve(value));
  });
  probe.usage.push(() => promise);
  return {
    resolve: async () => settleRead(await healthyUsage()),
    reject: () => settleRead(new Error('usage.status timed out')),
  };
}

/** Holds the next socket in `connecting`. The returned function opens it. */
function holdConnect() {
  let release!: () => void;
  probe.connectGate = new Promise<void>(resolve => {
    release = resolve;
  });
  return async () => {
    probe.connectGate = null;
    await act(async () => release());
  };
}

let root: Root;
let container: HTMLDivElement;

const settle = async (ms = 20) => {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
};

const dispatchAppState = async (state: string) => {
  await act(async () => {
    probe.appState = state;
    for (const listener of [...probe.appStateListeners]) listener(state);
  });
};

const select = async (key: string) => {
  await act(async () => (probe.gateway.selectProject as (key: string) => void)(key));
  await settle();
};

/** Backgrounds the scene and advances the clock by `ms` while it is away. */
const background = async (ms: number) => {
  await dispatchAppState('inactive');
  await dispatchAppState('background');
  skew += ms;
  await settle();
};

/** A background beyond the scene socket grace and the quota reading's age limit. */
const longBackground = async (hours = 3) => background(hours * HOUR);

const statusText = () => container.querySelector('[data-testid="status-line"]')?.textContent ?? '';
const quotaText = () => (probe.status.quota as { text?: string } | null | undefined)?.text ?? null;
const quotaButton = () => container.querySelector('button[aria-label^="Provider quota"]');
const startupSegment = () => container.querySelector('[aria-label^="Workspace status"]') as HTMLElement | null;

/** Mode and path are local. Usage and quota are painted or truthfully unavailable, never absent. */
function expectPainted(path: string, usage: string) {
  const compact = Boolean(probe.status.compact);
  expect(probe.status.mode).toBe('normal');
  expect(probe.status.path).toBe(path);
  expect(probe.status.usage).toBe(usage);
  expect(probe.status.startup ?? '').toBe('');
  expect(quotaText()).toBeTruthy();
  const text = statusText();
  // A compact footer drops the path by design; quota and usage stay.
  const fields = compact ? ['normal', usage, quotaText()!] : ['normal', path, usage, quotaText()!];
  for (const field of fields) expect(text).toContain(field);
}

/** The footer names why no conversation fields are shown, as text rather than the quota control. */
function expectStartup(label: string) {
  expect(statusText()).toContain(label);
  // Tapping it must not refresh provider quota, and VoiceOver must not call it quota.
  expect(quotaButton()).toBeNull();
  expect(quotaText()).toBeNull();
  const segment = startupSegment();
  expect(segment?.tagName).toBe('SPAN');
  expect(segment?.dataset.role).toBe('text');
  expect(segment?.getAttribute('aria-label')).toBe(`Workspace status ${label}`);
  expect(probe.status.startup).toBe(label);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  skew = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  probe.status = {};
  probe.startupSeen = [];
  probe.gateway = {};
  probe.device = { ...IPAD };
  probe.appStateListeners.clear();
  probe.appState = 'active';
  probe.storage.clear();
  probe.usage = [];
  probe.usageReads = 0;
  probe.registryReads = [];
  probe.connectGate = null;
  probe.offline = false;
  probe.client = null;
  probe.storage.set('workspace.selectedSessionKey', JSON.stringify({ sessionKey: CODEX, projectID: 'codex' }));
  probe.sessions = [
    { key: ROOT, label: 'demo', modelProvider: 'openai', model: 'gpt-6', totalTokens: 1000, contextTokens: 200000 },
    {
      key: CODEX,
      label: 'codex',
      parentSessionKey: ROOT,
      modelProvider: 'openai',
      model: 'gpt-6',
      totalTokens: 42000,
      contextTokens: 272000,
      estimatedCostUsd: 1.5,
    },
    {
      key: AGY,
      label: 'agy',
      parentSessionKey: ROOT,
      modelProvider: 'acp-antigravity',
      model: 'gemini-3-pro',
      totalTokens: 12000,
      contextTokens: 1000000,
    },
  ];
  const threads = [
    { threadID: 'codex', label: 'codex', parentProjectID: 'demo', order: 1, currentBinding: { stableSessionKey: CODEX } },
    { threadID: 'agy', label: 'agy', parentProjectID: 'demo', order: 2, currentBinding: { stableSessionKey: AGY } },
  ];
  probe.registry = {
    projects: { markdown: `## Demo\n- id: demo\n- backend: openclaw\n- repo: ~/repos/demo\n- session: ${ROOT}` },
    threads: { json: JSON.stringify({ threads }) },
  };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<AppShell />));
  await settle(50);
}

async function mountConnected() {
  await mount();
  expect(probe.client?.status).toBe('connected');
  expect(probe.gateway.selectedKey).toBe(CODEX);
  expectPainted('~/repos/demo', '42k/272k · $1.50');
  expect(quotaText()).toBe('5h 80% 2h');
}

describe('AppShell status line across background, reconnect and late usage', () => {
  it('repaints mode, path, usage and quota after a long background and fresh reconnect', async () => {
    await mountConnected();
    await longBackground();
    expect(probe.client?.status).toBe('idle');
    await dispatchAppState('active');
    await settle(50);
    expect(probe.client?.status).toBe('connected');
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
  });

  it('says loading while a resumed usage read is late, then paints the fresh reading', async () => {
    await mountConnected();
    await longBackground();
    const late = deferredUsage();
    await dispatchAppState('active');
    await settle(50);
    // The pre-background reading is hours old, so it is not shown as current.
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('loading quota…');
    await act(async () => {
      await late.resolve();
    });
    await settle();
    expect(quotaText()).toBe('5h 80% 2h');
  });

  it('says unavailable when the resumed usage read fails, keeping local fields', async () => {
    await mountConnected();
    await longBackground();
    const failing = deferredUsage();
    await dispatchAppState('active');
    await settle(50);
    await act(async () => {
      failing.reject();
    });
    await settle();
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('quota unavailable');
  });

  it('passes through reconnecting, then keeps a valid reading labelled last known when the refresh fails', async () => {
    await mountConnected();
    await background(3 * 60 * 1000);
    const failing = deferredUsage();
    const openSocket = holdConnect();
    await dispatchAppState('active');
    await settle();
    // The real reconnect transition, which the quota owner observes.
    expect(probe.client?.status).toBe('connecting');
    expect(probe.gateway.status).toBe('connecting');
    expect(quotaText()).toBe('reconnecting…');
    expect(statusText()).toContain('reconnecting…');
    expect(probe.status.path).toBe('~/repos/demo');
    await openSocket();
    await settle(50);
    expect(probe.client?.status).toBe('connected');
    await act(async () => {
      failing.reject();
    });
    await settle();
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('last known 3m · 5h 80% 1h57m');
  });

  it('paints the thread selected around backgrounding, including an Antigravity thread', async () => {
    await mountConnected();
    await select(AGY);
    expectPainted('~/repos/demo', '12k/1000k');
    expect(quotaText()).toBe('5h 70% 1h');
    await longBackground();
    // A selection attempted while the scene is suspended is refused, not half-applied.
    await act(async () => (probe.gateway.selectProject as (key: string) => void)(CODEX));
    await dispatchAppState('active');
    await settle(50);
    expect(probe.gateway.selectedKey).toBe(AGY);
    expectPainted('~/repos/demo', '12k/1000k');
    expect(quotaText()).toBe('5h 70% 1h');
    await select(CODEX);
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
  });

  it('says unavailable for an Antigravity thread whose resumed reading failed', async () => {
    await mountConnected();
    await select(AGY);
    await longBackground();
    const providers = [
      { provider: 'openai', windows: [{ label: '5h', usedPercent: 20 }] },
      { provider: 'acp-antigravity', error: 'agy usage failed' },
    ];
    probe.usage.push(async () => ({ billing: null, antigravityObservedAt: null, payload: { updatedAt: Date.now(), providers } }));
    await dispatchAppState('active');
    await settle(50);
    expectPainted('~/repos/demo', '12k/1000k');
    expect(quotaText()).toBe('quota unavailable');
  });

  it('keeps the selected conversation painted when a later project list read fails', async () => {
    await mountConnected();
    probe.registryReads.push(async () => {
      throw new Error('registry read timed out');
    });
    let failure: unknown = null;
    await act(async () => {
      await (probe.gateway.refresh as () => Promise<void>)().catch((error: unknown) => {
        failure = error;
      });
    });
    await settle();
    expect(String(failure)).toContain('project registry unchanged');
    expect(probe.gateway.projectsReady).toBe(true);
    expect(probe.gateway.selectedKey).toBe(CODEX);
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
    expect(startupSegment()).toBeNull();
  });
});

describe('AppShell status line before a conversation is selected', () => {
  it('says projects are loading on a cold relaunch instead of dropping usage and quota', async () => {
    // iOS often ends a long-backgrounded app, so returning is a cold start whose registry read is slow.
    let release!: () => void;
    probe.registryReads.push(() => new Promise(resolve => {
      release = () => resolve(probe.registry!);
    }));
    await mount();
    expect(probe.client?.status).toBe('connected');
    expect(probe.status.mode).toBe('normal');
    expectStartup('loading projects…');
    // An online start never claims the Gateway is unreachable on the way.
    expect(probe.startupSeen).not.toContain("can't reach Gateway");
    expect(probe.startupSeen).not.toContain('Gateway disconnected');
    await act(async () => {
      release();
    });
    await settle(50);
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
    expect(startupSegment()).toBeNull();
  });

  it('keeps saying projects are loading, without a quota control, while a failed first registry read waits to retry', async () => {
    probe.registryReads.push(async () => {
      throw new Error('registry read timed out');
    });
    await mount();
    expect(probe.gateway.detail).toBe('project registry unavailable; refresh to retry');
    expect(probe.status.mode).toBe('normal');
    expectStartup('loading projects…');
  });

  it('says the Gateway cannot be reached on an offline iPhone cold start with the project list closed', async () => {
    probe.device = { ...IPHONE };
    probe.offline = true;
    await mount();
    expect(probe.status.compact).toBe(true);
    expect(probe.client?.status).toBe('error');
    expect(probe.gateway.projectsReady).toBe(false);
    expectStartup("can't reach Gateway");
    expect(probe.startupSeen).not.toContain('loading projects…');
    // Once the Gateway answers, the conversation's fields replace the startup state.
    probe.offline = false;
    await act(async () => {
      await (probe.gateway.connect as () => Promise<void>)();
    });
    await settle(50);
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
    expect(startupSegment()).toBeNull();
  });

  it('says connecting while an iPhone cold start opens its socket', async () => {
    probe.device = { ...IPHONE };
    const openSocket = holdConnect();
    await mount();
    expect(probe.client?.status).toBe('connecting');
    expectStartup('connecting…');
    await openSocket();
    await settle(50);
    expectPainted('~/repos/demo', '42k/272k · $1.50');
  });
});

describe('AppShell status line on an iPhone', () => {
  it('repaints usage and quota after a long background and fresh reconnect', async () => {
    probe.device = { ...IPHONE };
    await mountConnected();
    expect(probe.status.compact).toBe(true);
    await longBackground();
    await dispatchAppState('active');
    await settle(50);
    expect(probe.client?.status).toBe('connected');
    expectPainted('~/repos/demo', '42k/272k · $1.50');
    expect(quotaText()).toBe('5h 80% 2h');
  });
});

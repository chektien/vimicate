// @vitest-environment jsdom
import React, { act, memo } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Real AppShell, gateway hooks and TranscriptPane. Each major pane is replaced
// by a counter that keeps the production export's memo wrapper, so a pane
// counts a render only when React would really have rendered it.
const probe = vi.hoisted(() => (Object.assign(globalThis, { __DEV__: false }), {
  gateway: {} as Record<string, unknown>,
  counts: new Map<string, number>(),
  changed: new Map<string, string[]>(),
  previous: new Map<string, Record<string, unknown>>(),
  commits: new Map<string, number>(),
  rowRenders: [] as string[],
  prompt: {} as Record<string, unknown>,
  hardwareKey: null as null | ((event: Record<string, unknown>) => void),
  client: null as null | { onEvent?: (event: unknown) => void },
  sessions: [] as Record<string, unknown>[],
  history: new Map<string, Record<string, unknown>[]>(),
  historyReads: 0,
}));
function note(label: string, props: Record<string, unknown>) {
  probe.counts.set(label, (probe.counts.get(label) ?? 0) + 1);
  const before = probe.previous.get(label);
  if (before) probe.changed.set(label, [...(probe.changed.get(label) ?? []), ...Object.keys({ ...before, ...props }).filter(key => !Object.is(before[key], props[key]))]);
  probe.previous.set(label, props);
}
function counted(actual: unknown, label: string, capture?: (props: Record<string, unknown>) => void) {
  const Counter = (props: Record<string, unknown>) => { note(label, props); capture?.(props); return null; };
  const memoType = actual as { $$typeof?: symbol; compare?: (a: object, b: object) => boolean };
  return memoType.$$typeof === Symbol.for('react.memo') ? memo(Counter, memoType.compare ?? undefined) : Counter;
}
vi.mock('../diagnostics/useCommitActivity', () => ({ useCommitActivity: (label: string) => { probe.commits.set(label, (probe.commits.get(label) ?? 0) + 1); } }));
vi.mock('../../modules/vimicate-voice', () => ({ nativeVoiceAudio: { available: true, permission: async () => 'undetermined', requestPermission: async () => 'denied', start: async () => ({ route: '' }), enqueuePlayback: () => undefined, flushPlayback: () => undefined, stop: async () => undefined, subscribe: () => () => undefined } }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children }: { children?: React.ReactNode }) => createElement('div', null, children);
  return {
    View: Host, ScrollView: Host, Text: Host, Pressable: Host,
    Platform: { OS: 'ios', isPad: true },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {}, hairlineWidth: 1 },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 1200, height: 900, scale: 2, fontScale: 1 }),
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  };
});
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('react-native')).View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../../modules/vimicate-editor', async () => ({ PromptDropSurface: (await import('react-native')).View, default: { setClipboardText: vi.fn() }, VimicateEditorView: () => null }));
vi.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [null, async () => null] }));
vi.mock('expo-symbols', async () => ({ SymbolView: (await import('react-native')).View }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordViewportDiagnostic: vi.fn(), latestFatalDiagnostic: () => null, recentViewportDiagnostics: () => [] }));
vi.mock('../gateway/useGatewayWorkspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../gateway/useGatewayWorkspace')>();
  return { useGatewayWorkspace: (...args: Parameters<typeof actual.useGatewayWorkspace>) => {
    const gateway = actual.useGatewayWorkspace(...args);
    note('gateway', gateway as unknown as Record<string, unknown>);
    probe.gateway = gateway as unknown as Record<string, unknown>;
    return gateway;
  } };
});
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'fixture', getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../gateway/deviceIdentity', () => ({ resetLocalDeviceIdentityIfSimulator: async () => {} }));
vi.mock('../gateway/sharedPairing', () => ({ loadSharedGatewayProfile: async () => null, saveSharedPairedProfile: async () => {}, reattachSharedPairing: async () => {}, detachSharedPairing: async () => {} }));
vi.mock('../gateway/OpenClawClient', () => ({ OpenClawClient: class {
  status = 'idle';
  connectionRevision = 1;
  onStatus?: (status: string) => void;
  onEvent?: (event: unknown) => void;
  constructor() { probe.client = this; }
  async connect() { this.status = 'connected'; this.onStatus?.('connected'); }
  disconnect() { this.status = 'idle'; this.onStatus?.('idle'); }
  hasOperatorScope() { return false; }
  async listSessions() { return { sessions: probe.sessions.map(row => ({ ...row })) }; }
  async request(method: string) {
    if (method === 'vimicate.host.health') throw Object.assign(new Error('unknown method: vimicate.host.health'), { gatewayCode: 'INVALID_REQUEST' });
    return { applied: false };
  }
  async readRegistry() { return { projects: { markdown: '## Main\n- id: main\n- backend: openclaw\n- repo: ~/repos/main\n- session: agent:test:main\n\n## Other\n- id: other\n- backend: openclaw\n- repo: ~/repos/other\n- session: agent:test:other' } }; }
  async listCommands() { return { commands: [] }; }
  async listModels() { return { models: [] }; }
  async listApprovals() { return { approvals: [] }; }
  async providerUsage() { return { payload: {}, billing: null }; }
  sessionEventRevision() { return '0:0'; } async followSession() {}
  async send() { return { runId: 'sent-1' }; }
  async history(key: string) { probe.historyReads++; return { sessionKey: key, messages: probe.history.get(key) ?? [] }; }
  decorateMessages(messages: unknown[]) { return messages; }
} }));
vi.mock('../storage/workspaceStore', () => ({
  loadValue: async () => null, saveValue: async () => {}, loadDraft: async () => '', saveDraft: async () => {},
  loadPromptHistory: async () => [], appendPromptHistory: async () => {}, loadCommandHistory: async () => [], appendCommandHistory: async () => {},
  setWorkspacePersistenceActive: () => {}, saveTranscriptCache: async () => {}, loadTranscriptCache: async () => null,
  saveHistoryReviewCache: async () => {}, loadHistoryReviewCache: async () => null,
}));
vi.mock('../prompt/usePromptAttachmentController', () => { const none: never[] = []; return { usePromptAttachmentController: () => ({ attachments: none, snapshot: () => none, isImporting: () => false, payloads: async () => [], clear: () => {} }) }; });
vi.mock('expo-document-picker', () => ({}));
vi.mock('expo', () => ({ NativeModule: class {}, requireOptionalNativeModule: () => null, requireNativeModule: () => ({}), requireNativeView: () => () => null, registerWebModule: (module: unknown) => module }));
vi.mock('expo-device', () => ({ isDevice: false }));
vi.mock('expo-file-system', () => ({}));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.1', nativeBuildVersion: '1' }));
vi.mock('expo-updates', () => ({ useUpdates: () => ({}), isEnabled: false }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('../updates/useAppUpdateNotice', () => ({ useAppUpdateNotice: () => ({ showNotes: () => '', check: async () => '', presentation: { visible: false }, expanded: false, updateKey: '' }) }));
vi.mock('@shopify/flash-list', async () => {
  const { createElement, forwardRef, memo: reactMemo, useImperativeHandle } = await import('react');
  // FlashList is memoised in production; renderItem runs for each mounted row.
  return { FlashList: reactMemo(forwardRef((props: Record<string, unknown>, ref) => {
    useImperativeHandle(ref, () => ({ getLayout: () => undefined, getAbsoluteLastScrollOffset: () => 0, getWindowSize: () => ({ width: 900, height: 500 }), getChildContainerDimensions: () => ({ height: 2000 }), getFirstItemOffset: () => 0, scrollToIndex: async () => {}, scrollToOffset: async () => {} }), []);
    return createElement('div', null, (props.data as unknown[]).map((_, index) => createElement('span', { key: index }, (props.renderItem as (input: { index: number }) => React.ReactNode)({ index }))));
  })) };
});
vi.mock('../transcript/openTranscriptLink', () => ({ openTranscriptLink: vi.fn(), transcriptLinkAccessibilityHint: () => '', transcriptLinkAccessibilityLabel: () => '' }));
vi.mock('../transcript/TranscriptSourceRow', async (importOriginal) => {
  const actual = (await importOriginal<typeof import('../transcript/TranscriptSourceRow')>()).TranscriptSourceRow as unknown as { compare?: (a: object, b: object) => boolean };
  // Production row compare, so a row counts only when it would really render.
  return { TranscriptSourceRow: memo(({ row }: { row: { sourceRow: number; message: { id?: string } } }) => { probe.rowRenders.push(`${row.message.id}:${row.sourceRow}`); return null; }, actual.compare ?? undefined) };
});
vi.mock('../transcript/TranscriptMediaViewer', () => ({ TranscriptMediaViewer: () => null }));
vi.mock('../gateway/PairingBar', async (importOriginal) => ({ PairingBar: counted((await importOriginal<typeof import('../gateway/PairingBar')>()).PairingBar, 'pairing') }));
vi.mock('../prompt/PromptPane', async (importOriginal) => ({ PromptPane: counted((await importOriginal<typeof import('../prompt/PromptPane')>()).PromptPane, 'prompt', props => {
  probe.prompt = props; probe.hardwareKey = event => (props.onHardwareKey as (event: unknown) => void)({ shift: false, control: false, option: false, command: false, ...event });
}) }));
vi.mock('../workspace/ProjectRail', async (importOriginal) => ({ ProjectRail: counted((await importOriginal<typeof import('../workspace/ProjectRail')>()).ProjectRail, 'rail') }));
vi.mock('../ui/StatusLine', async (importOriginal) => ({ StatusLine: counted((await importOriginal<typeof import('../ui/StatusLine')>()).StatusLine, 'status') }));
vi.mock('../ui/WorkspaceHeader', async (importOriginal) => ({ WorkspaceHeader: counted((await importOriginal<typeof import('../ui/WorkspaceHeader')>()).WorkspaceHeader, 'header') }));
vi.mock('../projectFiles/ProjectFilesPane', async (importOriginal) => ({ ProjectFilesPane: counted((await importOriginal<typeof import('../projectFiles/ProjectFilesPane')>()).ProjectFilesPane, 'files') }));
vi.mock('../ui/WorkspacePaneControls', () => ({ WorkspacePaneControls: () => null }));
vi.mock('../ui/WorkspaceCommandBar', () => ({ WorkspaceCommandBar: () => null }));
vi.mock('../updates/AppUpdateNotice', () => ({ AppUpdateNotice: () => null }));
vi.mock('../layout/WorkspaceDivider', () => ({ WorkspaceDivider: () => null }));
vi.mock('../layout/CompactProjectDrawer', () => ({ CompactProjectDrawer: () => null }));
vi.mock('../layout/SoftwareKeyboardViewport', async () => ({ SoftwareKeyboardViewport: (await import('react-native')).View }));
vi.mock('../ui/PaneFontPinchSurface', async () => ({ PaneFontPinchSurface: (await import('react-native')).View }));
vi.mock('./BottomSafeAreaChrome', async () => ({ BottomSafeAreaChrome: (await import('react-native')).View }));

import { AppShell } from './AppShell';

const main = 'agent:test:main'; const other = 'agent:test:other';
const panes = ['rail', 'prompt', 'status', 'header', 'pairing', 'files'] as const;
let root: Root; let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('React', React);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  probe.sessions = [{ key: main, displayName: 'main', sessionId: 'main-1', model: 'anthropic/claude-opus-5-5' }, { key: other, displayName: 'other', sessionId: 'other-1', updatedAt: 1 }];
  probe.history = new Map([[main, Array.from({ length: 12 }, (_, index) => ({ id: `m-${index}`, role: index % 2 ? 'assistant' : 'user', content: `line ${index}` }))], [other, [{ id: 'o-0', role: 'assistant', content: 'other' }]]]);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const settle = (ms = 0) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
async function connectedShell() {
  await act(async () => root.render(<AppShell />));
  await act(async () => { await (probe.gateway.pair as (text: string) => Promise<void>)('ws://127.0.0.1:18789'); });
  await act(async () => { await (probe.gateway.connect as () => Promise<void>)(); });
  await settle(400);
  expect(probe.gateway.selectedKey).toBe(main);
}
function reset() { probe.counts.clear(); probe.changed.clear(); probe.commits.clear(); probe.rowRenders = []; probe.historyReads = 0; }
function snapshot() {
  return { shell: probe.commits.get('commit shell') ?? 0, transcript: probe.commits.get('commit transcript') ?? 0, rows: probe.rowRenders.length,
    ...Object.fromEntries(panes.map(pane => [pane, probe.counts.get(pane) ?? 0])) } as Record<string, number>;
}
function chatDelta(sessionKey: string, runId: string, text: string, first: boolean) {
  probe.client!.onEvent!({ event: 'agent', payload: { sessionKey, runId, stream: 'assistant', data: { text } } });
  probe.client!.onEvent!({ event: 'chat', payload: { sessionKey, runId, state: 'delta', ...(first ? { message: { role: 'assistant', content: [{ type: 'text', text }] } } : { deltaText: text }) } });
}
async function stream(sessionKey: string, deltas = 5) {
  await act(async () => probe.client!.onEvent!({ event: 'agent', payload: { sessionKey, runId: 'live-run', stream: 'lifecycle', data: { phase: 'start' } } }));
  await act(async () => { chatDelta(sessionKey, 'live-run', 'Streaming', true); await new Promise(resolve => setTimeout(resolve, 250)); });
  reset();
  for (let index = 0; index < deltas; index++) await act(async () => { chatDelta(sessionKey, 'live-run', ` part ${index}`, false); await new Promise(resolve => setTimeout(resolve, 250)); });
}
function report(name: string) {
  if (process.env.RENDER_ISOLATION_TRACE) process.stdout.write(`${name} ` + JSON.stringify({ counts: snapshot(), historyReads: probe.historyReads, rows: probe.rowRenders, changed: Object.fromEntries([...probe.changed].map(([label, keys]) => [label, [...new Set(keys)]])) }) + '\n');
  return snapshot();
}

describe('AppShell render isolation', () => {
  it('(a) a live delta for the selected thread re-renders the transcript but no rail, prompt or chrome', async () => {
    await connectedShell();
    expect(probe.prompt.voice).toMatchObject({ liveHere: false, liveElsewhere: false }); // Live Voice slot as on device
    expect(probe.previous.get('status')?.quota).toMatchObject({ provider: 'anthropic' }); // quota chrome as on device
    await stream(main);
    const counts = report('selected delta');
    expect(counts.transcript).toBeGreaterThan(0);
    // Only the streaming message's row renders, at most once per delta. A delta
    // that re-rendered every mounted row (13 here) would fail both bounds.
    const live = (probe.gateway.messages as { id: string }[]).at(-1)!.id;
    expect(live).not.toMatch(/^m-/);
    expect(counts.rows).toBeGreaterThan(0);
    expect(counts.rows).toBeLessThanOrEqual(5);
    expect([...new Set(probe.rowRenders.map(row => row.split(':')[0]))]).toEqual([live]);
    expect({ rail: counts.rail, prompt: counts.prompt, status: counts.status, header: counts.header, pairing: counts.pairing, files: counts.files })
      .toEqual({ rail: 0, prompt: 0, status: 0, header: 0, pairing: 0, files: 0 });
  });

  it('(b) a delta or sessions.changed for another thread re-renders neither transcript nor prompt', async () => {
    await connectedShell();
    await stream(other);
    const delta = report('other delta');
    reset();
    probe.sessions = probe.sessions.map(row => row.key === other ? { ...row, updatedAt: 2, unread: true } : row);
    // A routine census of another thread's rail state waits for the 5 s batch.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      await act(async () => probe.client!.onEvent!({ event: 'sessions.changed', payload: { sessionKey: other } }));
      await act(async () => { await vi.advanceTimersByTimeAsync(5_500); });
    } finally { vi.useRealTimers(); }
    await settle(50);
    const changed = report('other sessions.changed');
    expect(changed.rail).toBeGreaterThan(0);
    for (const counts of [delta, changed]) {
      expect({ transcript: counts.transcript, rows: counts.rows, prompt: counts.prompt, header: counts.header, pairing: counts.pairing, files: counts.files })
        .toEqual({ transcript: 0, rows: 0, prompt: 0, header: 0, pairing: 0, files: 0 });
    }
  });

  it('(c) a prompt keystroke re-renders the prompt and status line but not the transcript or rail', async () => {
    await connectedShell();
    await act(async () => probe.hardwareKey!({ key: 'i' }));
    reset();
    for (const text of ['h', 'he', 'hel', 'hell', 'hello']) {
      await act(async () => probe.hardwareKey!({ key: text.at(-1)! }));
    }
    const counts = report('keystroke');
    expect((probe.prompt.state as { text: string }).text).toBe('hello');
    expect(counts.prompt).toBe(5);
    expect(counts.status).toBeGreaterThan(0);
    expect({ transcript: counts.transcript, rows: counts.rows, rail: counts.rail, header: counts.header, pairing: counts.pairing, files: counts.files })
      .toEqual({ transcript: 0, rows: 0, rail: 0, header: 0, pairing: 0, files: 0 });
  });
});

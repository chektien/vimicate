// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Actual AppShell hardware dispatch, focus routing, update owner and rendered
// notice. Only native hosts, transport and unrelated panes are stubbed.
const probe = vi.hoisted(() => ({
  expo: { currentlyRunning: { updateId: 'installed', manifest: {} }, restartCount: 0, isUpdatePending: false, isRestarting: false } as Record<string, unknown>,
  reload: vi.fn(async () => {}), check: vi.fn(), fetch: vi.fn(), saveDraft: vi.fn(async () => {}),
  pendingDrafts: false,
  prompt: {} as Parameters<typeof import('../prompt/PromptPane').PromptPane>[0],
  hardwareKey: null as null | ((event: { key: string; control?: boolean; command?: boolean; shift?: boolean; isRepeat?: boolean }) => void),
  status: {} as Record<string, unknown>, rail: {} as Record<string, unknown>, projectFiles: null as null | Record<string, unknown>,
  commandBar: null as null | Parameters<typeof import('../ui/WorkspaceCommandBar').WorkspaceCommandBar>[0],
}));
vi.mock('../../modules/vimicate-voice', () => ({ nativeVoiceAudio: { available: false, permission: async () => 'undetermined', requestPermission: async () => 'denied', start: async () => ({ route: '' }), enqueuePlayback: () => undefined, flushPlayback: () => undefined, stop: async () => undefined, subscribe: () => () => undefined } }));
vi.mock('expo-updates', () => ({ useUpdates: () => probe.expo, UpdateInfoType: { NEW: 'new' }, isEnabled: true,
  reloadAsync: probe.reload, checkForUpdateAsync: probe.check, fetchUpdateAsync: probe.fetch }));
vi.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.1' }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});
  const Host = ({ children, testID, accessibilityLabel, style }: { children?: React.ReactNode; testID?: string; accessibilityLabel?: string; style?: unknown }) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel, 'data-bg': String(flat(style).backgroundColor ?? '') }, children);
  return {
    View: Host, ScrollView: Host, Text: Host,
    Pressable: ({ children, onPress, accessibilityLabel, disabled, style }: { children?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean; style?: unknown }) =>
      createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel, disabled, 'data-bg': String(flat(typeof style === 'function' ? style({ pressed: false }) : style).backgroundColor ?? '') }, children),
    Platform: { OS: 'ios', isPad: true },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {}, hairlineWidth: 1 },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 1200, height: 900, scale: 2, fontScale: 1 }),
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  };
});
vi.mock('react-native-safe-area-context', async () => ({ SafeAreaView: (await import('react-native')).View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../../modules/vimicate-editor', async () => ({ PromptDropSurface: (await import('react-native')).View, default: { setClipboardText: vi.fn() }, VimicateEditorView: () => null }));
vi.mock('expo-symbols', async () => ({ SymbolView: (await import('react-native')).View }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordViewportDiagnostic: vi.fn(), latestFatalDiagnostic: () => null, recentViewportDiagnostics: () => [] }));
vi.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'fixture', getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'fixture-id' }));
vi.mock('../gateway/deviceIdentity', () => ({ resetLocalDeviceIdentityIfSimulator: async () => {} }));
vi.mock('../gateway/sharedPairing', () => ({ loadSharedGatewayProfile: async () => null, saveSharedPairedProfile: async () => {}, reattachSharedPairing: async () => {}, detachSharedPairing: async () => {} }));
vi.mock('../gateway/OpenClawClient', () => ({ OpenClawClient: class { status = 'idle'; disconnect() {} } }));
vi.mock('../storage/workspaceStore', () => ({ workspaceWritesSettled: async () => {},
  // The running update was already announced, so only pending or requested notes appear.
  loadValue: async (key: string) => key === 'updates.announcedRunningUpdate' ? (probe.expo.currentlyRunning as { updateId?: string } | undefined)?.updateId ?? null : null, saveValue: async () => {}, loadDraft: async () => '', saveDraft: probe.saveDraft,
  loadPromptHistory: async () => [], appendPromptHistory: async () => {}, loadCommandHistory: async () => [], appendCommandHistory: async () => {},
  setWorkspacePersistenceActive: () => {}, saveTranscriptCache: async () => {}, loadTranscriptCache: async () => null,
  saveHistoryReviewCache: async () => {}, loadHistoryReviewCache: async () => null,
}));
vi.mock('../prompt/usePromptAttachmentController', () => ({ usePromptAttachmentController: () => ({ attachments: [], pendingDrafts: probe.pendingDrafts, importing: false, snapshot: () => [], isImporting: () => false, payloads: async () => [], clear: () => {} }) }));
vi.mock('@shopify/flash-list', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  return { FlashList: forwardRef((_props: Record<string, unknown>, ref) => {
    useImperativeHandle(ref, () => ({ getLayout: () => undefined, getAbsoluteLastScrollOffset: () => 0, getWindowSize: () => ({ width: 900, height: 500 }), getChildContainerDimensions: () => ({ height: 2000 }), getFirstItemOffset: () => 0, scrollToIndex: async () => {}, scrollToOffset: async () => {} }), []);
    return createElement('div', { 'data-testid': 'transcript' });
  }) };
});
vi.mock('../transcript/openTranscriptLink', () => ({ openTranscriptLink: vi.fn(), transcriptLinkAccessibilityHint: () => '', transcriptLinkAccessibilityLabel: () => 'Open link' }));
vi.mock('../transcript/TranscriptSourceRow', () => ({ TranscriptSourceRow: () => null }));
vi.mock('../transcript/TranscriptMediaViewer', () => ({ TranscriptMediaViewer: () => null }));
vi.mock('../gateway/PairingBar', () => ({ PairingBar: ({ helpControl }: { helpControl?: React.ReactNode }) => <>{helpControl}</> }));
vi.mock('../prompt/PromptPane', async () => {
  const { useLayoutEffect } = await import('react');
  return { PromptPane: (props: Parameters<typeof import('../prompt/PromptPane').PromptPane>[0]) => {
    useLayoutEffect(() => { probe.prompt = props; probe.hardwareKey = event => props.onHardwareKey({ shift: false, control: false, option: false, command: false, ...event }); });
    return null;
  } };
});
vi.mock('../workspace/ProjectRail', () => ({ ProjectRail: (props: Record<string, unknown>) => { probe.rail = props; return null; } }));
vi.mock('../ui/StatusLine', () => ({ StatusLine: (props: Record<string, unknown>) => { probe.status = props; return null; } }));
vi.mock('../ui/WorkspaceHeader', () => ({ WorkspaceHeader: () => null }));
vi.mock('../ui/WorkspacePaneControls', () => ({ WorkspacePaneControls: () => null }));
vi.mock('../projectFiles/ProjectFilesPane', () => ({ ProjectFilesPane: (props: Record<string, unknown>) => { probe.projectFiles = props; return null; } }));
vi.mock('../ui/WorkspaceCommandBar', () => ({ WorkspaceCommandBar: (props: Parameters<typeof import('../ui/WorkspaceCommandBar').WorkspaceCommandBar>[0]) => { probe.commandBar = props; return null; } }));
vi.mock('../layout/WorkspaceDivider', () => ({ WorkspaceDivider: () => null }));
vi.mock('../layout/CompactProjectDrawer', () => ({ CompactProjectDrawer: () => null }));
vi.mock('../layout/SoftwareKeyboardViewport', async () => ({ SoftwareKeyboardViewport: (await import('react-native')).View }));
vi.mock('../ui/PaneFontPinchSurface', async () => ({ PaneFontPinchSurface: (await import('react-native')).View }));
vi.mock('./BottomSafeAreaChrome', async () => ({ BottomSafeAreaChrome: (await import('react-native')).View }));

import { AppShell } from './AppShell';
import { colors } from '../theme/tokens';
import { createPromptState } from '../prompt/vimPromptCore';

const messages: WorkspaceMessage[] = [{ id: 'a', role: 'assistant', text: 'Ready.' }];
const manifest = (title: string) => ({ extra: { vimicateUpdate: { title, fixes: [`${title} fixes the first thing`, `${title} fixes the second thing`] } } });
const pending = (updateId: string, title: string) => { probe.expo = { ...probe.expo, isUpdatePending: true, downloadedUpdate: { type: 'new', updateId, manifest: manifest(title) } }; };
let root: Root;
let container: HTMLDivElement;
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
const flushFrames = async () => act(async () => { const queued = [...frames.values()]; frames.clear(); queued.forEach(callback => callback(0)); });
const raw = (value: string, modifiers: { control?: boolean; isRepeat?: boolean } = {}) => probe.hardwareKey!({ key: value, ...modifiers });
const render = async () => act(async () => root.render(<AppShell fixtureMessages={messages} />));
const key = async (value: string, modifiers: { control?: boolean; command?: boolean; shift?: boolean; isRepeat?: boolean } = {}) => act(async () => probe.hardwareKey!({ key: value, ...modifiers }));
const type = async (keys: string[]) => { for (const value of keys) await key(value); };
const cursor = () => container.querySelector(`[data-testid="app-update-notice"] button[data-bg="${colors.activeAccent}"]`)?.getAttribute('aria-label') ?? null;
const cursorFix = () => [...container.querySelectorAll('[data-testid="app-update-release-notes"] > div')].find(row => row.getAttribute('data-bg') === colors.raised)?.textContent ?? null;
const noticeFocused = () => probe.status.mode === 'update';
const focusPromptNormal = async () => { await key('j', { control: true }); expect(probe.prompt.focusedPane).toBe('prompt'); expect(probe.prompt.state.mode).toBe('normal'); };
const draft = async (text: string) => act(async () => probe.prompt.onState(createPromptState(text)));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React);
  frames.clear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  probe.expo = { currentlyRunning: { updateId: 'installed', manifest: manifest('Installed') }, restartCount: 0, isUpdatePending: false, isRestarting: false };
  probe.reload.mockReset().mockResolvedValue(undefined); probe.check.mockReset(); probe.fetch.mockReset(); probe.saveDraft.mockReset().mockResolvedValue(undefined);
  probe.pendingDrafts = false; probe.commandBar = null; probe.status = {}; probe.rail = {}; probe.projectFiles = null;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('AppShell update notice keyboard ownership', () => {
  it('reaches the notice only by a deliberate Normal-mode motion below the prompt and returns there', async () => {
    pending('next', 'Next');
    await render();
    expect(container.textContent).toContain('UPDATE READY');
    expect(noticeFocused()).toBe(false); expect(cursor()).toBeNull();
    // From the transcript, Ctrl-j still moves one pane down to the prompt.
    await focusPromptNormal();
    expect(noticeFocused()).toBe(false);
    await draft('keep this draft');
    await key('i');
    expect(probe.prompt.state.mode).toBe('insert');
    await key('j', { control: true });
    expect(noticeFocused()).toBe(false); expect(probe.prompt.state.mode).toBe('insert');
    await key('escape');
    await key('j', { control: true });
    expect(noticeFocused()).toBe(true);
    expect(probe.prompt.inputBlocked).toBe(true);
    expect(cursor()).toBe('Show update notes');
    expect(container.querySelector('[data-testid="app-update-key-hint"]')).toBeNull(); // focus shows no key help line

    await key('enter');
    await key('j'); expect(cursorFix()).toBe('· Next fixes the first thing');
    await key('j'); expect(cursorFix()).toBe('· Next fixes the second thing');
    // Prompt editing, search and send keys never leak while the notice owns input.
    await type(['i', 'd', 'd', '/', 'x']);
    await key('enter', { command: true });
    expect(noticeFocused()).toBe(true); expect(probe.commandBar).toBeNull();
    expect(probe.prompt.state.text).toBe('keep this draft'); expect(probe.prompt.state.mode).toBe('normal');

    await key('escape');
    expect(noticeFocused()).toBe(false); expect(probe.status.mode).toBe('normal');
    expect(probe.prompt.focusedPane).toBe('prompt'); expect(probe.prompt.inputBlocked).toBe(false);
    expect(container.querySelector('[data-testid="app-update-release-notes"]')).not.toBeNull();

    await key('w', { control: true }); await key('j');
    expect(noticeFocused()).toBe(true);
    await key('k', { control: true });
    expect(noticeFocused()).toBe(false); expect(probe.prompt.focusedPane).toBe('prompt');
    expect(probe.prompt.state.text).toBe('keep this draft');
    expect(probe.reload).not.toHaveBeenCalled();
    expect(probe.check).not.toHaveBeenCalled(); expect(probe.fetch).not.toHaveBeenCalled();
  });

  it('names the running update in a waiting notice, also for a rollback, and puts the entry key in front of the controls', async () => {
    pending('next-update-id', 'Next'); await render(); await act(async () => probe.prompt.onHardwareKeyboardChange(true)); await focusPromptNormal();
    await act(async () => (container.querySelector('[aria-label="Show update notes"]') as HTMLButtonElement).click());
    expect(container.querySelector('[data-testid="app-update-running"]')?.textContent).toBe('running installe');
    const hint = container.querySelector('[data-testid="app-update-entry-hint"]')!; const notes = container.querySelector('[aria-label="Collapse update notes"]')!;
    expect(hint.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    probe.expo = { ...probe.expo, isUpdatePending: true, downloadedUpdate: { type: 'rollback' } }; await render();
    expect(container.textContent).toContain('restart returns to the built-in build · running installe · downloaded');
  });

  it('leaves Ctrl-j unchanged when no notice is visible and shows the entry key only when it works', async () => {
    await render();
    await focusPromptNormal();
    await key('j', { control: true });
    expect(noticeFocused()).toBe(false); expect(probe.prompt.focusedPane).toBe('prompt');
    pending('next', 'Next');
    await render();
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')).toBeNull();
    await act(async () => probe.prompt.onHardwareKeyboardChange(true));
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')?.textContent).toBe('⌃j');
    await key('i');
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')).toBeNull();
    await key('escape'); await key('j', { control: true });
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')).toBeNull();
  });

  it('opens and focuses notes from :update-notes, keeps the command bar and help reachable, and returns to the origin pane', async () => {
    await render();
    expect(probe.prompt.focusedPane).toBe('transcript');
    await type([':', ...'update-notes', 'enter']);
    expect(probe.status.detail).toBe('update notes opened');
    expect(noticeFocused()).toBe(true);
    expect(cursorFix()).toBe('· Installed fixes the first thing');

    await key(';', { shift: true });
    expect(probe.commandBar?.command).toEqual(expect.objectContaining({ query: '' }));
    await key('escape');
    expect(probe.commandBar).toBeTruthy();
    expect(noticeFocused()).toBe(true);

    await key('/', { command: true });
    expect(container.querySelector('[aria-label="Keyboard shortcut reference"]')?.textContent).toContain('Update notice');
    await key('escape');
    expect(container.querySelector('[aria-label="Keyboard shortcut reference"]')).toBeNull();
    expect(noticeFocused()).toBe(true);

    await key('q');
    expect(noticeFocused()).toBe(false);
    expect(probe.prompt.focusedPane).toBe('transcript');
    expect(probe.reload).not.toHaveBeenCalled();
  });

  it('holds restart for staged attachments, then restarts exactly once after a deliberate Enter', async () => {
    pending('next', 'Next');
    probe.pendingDrafts = true;
    await render();
    await focusPromptNormal();
    await draft('unsent words');
    await key('j', { control: true }); await key('l');
    await key('enter');
    expect(probe.status.detail).toBe('update ready · send or remove staged attachments first');
    expect(probe.reload).not.toHaveBeenCalled();

    probe.pendingDrafts = false;
    await render();
    expect(cursor()).toBe('Restart Vimicate to apply update');
    await key('enter', { isRepeat: true });
    expect(probe.reload).not.toHaveBeenCalled();
    await key('enter'); await key('enter');
    expect(probe.reload).toHaveBeenCalledOnce();
    expect(probe.prompt.state.text).toBe('unsent words');
  });

  it('returns focus to the prompt when the notice is replaced, dismissed or the user touches elsewhere', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await key('j', { control: true });
    expect(noticeFocused()).toBe(true);
    pending('later', 'Later');
    await render();
    expect(container.textContent).toContain('Later');
    expect(noticeFocused()).toBe(false); expect(probe.prompt.inputBlocked).toBe(false);
    await key('enter');
    expect(probe.reload).not.toHaveBeenCalled();

    await key('j', { control: true });
    await act(async () => probe.prompt.onRequestPromptFocus());
    expect(noticeFocused()).toBe(false);

    // Touching a notice control acts without moving keyboard focus.
    await act(async () => (container.querySelector('[aria-label="Show update notes"]') as HTMLButtonElement).click());
    expect(container.querySelector('[data-testid="app-update-release-notes"]')).not.toBeNull();
    expect(noticeFocused()).toBe(false);

    await key('j', { control: true }); await key('l'); await key('l');
    expect(cursor()).toBe('Dismiss update notification');
    await key('enter');
    expect(container.querySelector('[data-testid="app-update-notice"]')).toBeNull();
    expect(noticeFocused()).toBe(false); expect(probe.prompt.focusedPane).toBe('prompt');
    await key('i');
    expect(probe.prompt.state.mode).toBe('insert');
  });

  it('moves from the notice to Projects and Files with the existing pane motions', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await key('j', { control: true });
    await key('h', { control: true });
    expect(noticeFocused()).toBe(false); expect(probe.rail.focused).toBe(true);
    await key('l', { control: true });
    expect(probe.prompt.focusedPane).toBe('prompt');
    await key('j', { control: true });
    await key('l', { control: true });
    expect(noticeFocused()).toBe(false);
    expect(probe.projectFiles?.controller).toEqual(expect.objectContaining({ open: true }));
  });

  const files = () => probe.projectFiles as { focused: boolean; controller: { open: boolean; region: string; searchQuery: string | null; close: () => void } };
  const focusFilesPreview = async () => {
    await focusPromptNormal(); await key('l', { control: true });
    expect(files().focused).toBe(true); expect(files().controller.region).toBe('list');
    await key('j', { control: true }); expect(noticeFocused()).toBe(false); expect(files().controller.region).toBe('preview');
  };

  it('moves down from the Files preview into the notice and returns to Files', async () => {
    pending('next', 'Next'); await render(); await act(async () => probe.prompt.onHardwareKeyboardChange(true));
    await focusFilesPreview(); await draft('keep this draft');
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')?.textContent).toBe('⌃j');
    for (const exit of [() => key('k', { control: true }), () => key('escape'), () => key('q')]) {
      await key('j', { control: true });
      expect(noticeFocused()).toBe(true); expect(files().focused).toBe(false); expect(cursor()).toBe('Show update notes');
      await exit();
      expect(noticeFocused()).toBe(false); expect(files().focused).toBe(true); expect(files().controller.region).toBe('preview');
    }
    await key('w', { control: true }); await key('j'); expect(noticeFocused()).toBe(true);
    await key('k', { control: true }); await key('k', { control: true }); expect(files().controller.region).toBe('list');
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')).toBeNull();
    expect(probe.prompt.state.text).toBe('keep this draft'); expect(probe.reload).not.toHaveBeenCalled();
  });

  it('shows the entry key in the first render of a notice that appears while the Files preview has focus', async () => {
    await render(); await act(async () => probe.prompt.onHardwareKeyboardChange(true)); await focusFilesPreview();
    expect(container.querySelector('[data-testid="app-update-entry-hint"]')).toBeNull();
    pending('next', 'Next'); await render(); expect(container.querySelector('[data-testid="app-update-entry-hint"]')?.textContent).toBe('⌃j');
  });

  it('returns to Files when its notice is dismissed or replaced, and not when another pane takes focus or Files closed', async () => {
    pending('next', 'Next'); await render(); await focusFilesPreview();
    await key('j', { control: true }); pending('later', 'Later'); await render();
    expect(noticeFocused()).toBe(false); expect(files().focused).toBe(true);
    await key('j', { control: true }); await act(async () => probe.prompt.onRequestPromptFocus());
    expect(noticeFocused()).toBe(false); expect(files().focused).toBe(false);
    await key('l', { control: true }); await key('j', { control: true }); await key('j', { control: true }); expect(noticeFocused()).toBe(true);
    await act(async () => files().controller.close()); await key('escape');
    expect(noticeFocused()).toBe(false); expect(files().focused).toBe(false); expect(files().controller.open).toBe(false);
    await key('l', { control: true }); await key('j', { control: true }); await key('j', { control: true });
    await key('l'); await key('l'); expect(cursor()).toBe('Dismiss update notification'); await key('enter');
    expect(container.querySelector('[data-testid="app-update-notice"]')).toBeNull(); expect(files().focused).toBe(true);
  });

  it('gives Files up at once when it closes, and the notice up when Files is tapped', async () => {
    pending('next', 'Next'); await render(); await focusFilesPreview(); await key('j', { control: true });
    // Closed and left before React commits.
    await act(async () => { files().controller.close(); raw('escape'); });
    expect(noticeFocused()).toBe(false); expect(files().focused).toBe(false); await key('i'); expect(probe.prompt.state.mode).toBe('insert'); await key('escape');
    await key('l', { control: true }); await key('j', { control: true }); await key('j', { control: true }); expect(noticeFocused()).toBe(true);
    await act(async () => { files().controller.close(); raw('k', { control: true }); }); expect(files().focused).toBe(false); expect(probe.prompt.focusedPane).toBe('prompt');
    // A tap on Files takes the keys from the notice.
    await key('l', { control: true }); await key('j', { control: true }); await key('j', { control: true }); expect(noticeFocused()).toBe(true);
    await act(async () => (files() as unknown as { onRequestFocus: () => void }).onRequestFocus());
    expect(files().focused).toBe(true); await key('h', { control: true });
    expect(files().focused).toBe(false); expect(noticeFocused()).toBe(false); expect(probe.prompt.focusedPane).toBe('prompt');
  });

  it('leaves a parked Insert draft exactly as it was through a visit to the notice from Files', async () => {
    pending('next', 'Next'); await render(); await focusFilesPreview(); await key('h', { control: true });
    await draft('unfinished'); await key('A', { shift: true }); expect(probe.prompt.state.mode).toBe('insert');
    const parked = { text: probe.prompt.state.text, selection: probe.prompt.state.selection };
    await act(async () => (files() as unknown as { onRequestFocus: () => void }).onRequestFocus());
    await key('j', { control: true }); expect(noticeFocused()).toBe(true); expect(probe.prompt.inputBlocked).toBe(true);
    // Native keys carry the parked editor's own snapshot, before and after the notice renders.
    const snapshot = { text: 'stale native text', selectionStart: 0, selectionEnd: 0 } as Record<string, unknown>;
    await key(':', snapshot); await key('k', { control: true });
    await act(async () => { raw('j', { control: true }); raw(':', snapshot); }); expect(noticeFocused()).toBe(true);
    await type([':', ';', 'x', 'i', 'j']); await key(';', { shift: true }); await key('p', { command: true });
    expect(noticeFocused()).toBe(true); expect(probe.commandBar).toBeNull();
    await key('k', { control: true }); expect(files().focused).toBe(true); await key('h', { control: true });
    expect(probe.prompt.focusedPane).toBe('prompt'); expect(probe.prompt.state.mode).toBe('insert');
    expect({ text: probe.prompt.state.text, selection: probe.prompt.state.selection }).toEqual(parked);
  });

  it('leaves Files motions alone when no notice is visible or a Files search is open', async () => {
    await render(); await focusFilesPreview();
    await key('j', { control: true }); expect(noticeFocused()).toBe(false); expect(files().focused).toBe(true);
    pending('next', 'Next'); await render();
    await key('/'); expect(files().controller.searchQuery).toBe('');
    await key('j', { control: true }); expect(noticeFocused()).toBe(false); expect(files().focused).toBe(true);
    await key('escape'); await key('j', { control: true }); expect(noticeFocused()).toBe(true);
  });

  it('drops a held motion queued under the prompt once the notice acquires focus, before React commits', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await key('j', { control: true }); await key('enter'); await key('escape');
    expect(container.querySelector('[data-testid="app-update-release-notes"]')).not.toBeNull();
    await act(async () => { raw('j', { isRepeat: true }); raw('j', { control: true }); });
    await flushFrames();
    expect(noticeFocused()).toBe(true);
    expect(cursorFix()).toBeNull();
    expect(cursor()).toBe('Collapse update notes');
  });

  it('drops a held notice motion queued before release, so it never moves the prompt', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await draft('one\ntwo\nthree'); await type(['g', 'g']);
    expect(probe.status.position).toBe('1:1');
    await key('j', { control: true });
    await act(async () => { raw('j', { isRepeat: true }); raw('escape'); });
    await flushFrames();
    expect(noticeFocused()).toBe(false);
    expect(probe.status.position).toBe('1:1');
  });

  it('drops a held notice motion when a different update replaces the focused notice', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await draft('one\ntwo\nthree'); await type(['g', 'g']);
    await key('j', { control: true });
    await act(async () => { raw('j', { isRepeat: true }); });
    pending('later', 'Later');
    await render();
    await flushFrames();
    expect(noticeFocused()).toBe(false);
    expect(probe.status.position).toBe('1:1');
  });

  it('accepts held notice navigation from the same owner even while the prompt parks a pending operator', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await key('d');
    expect(probe.prompt.state.pending).toBe('d');
    await key('j', { control: true }); await key('enter');
    await key('j', { isRepeat: true });
    await flushFrames();
    expect(cursorFix()).toBe('· Next fixes the first thing');
    await key('j', { isRepeat: true });
    await flushFrames();
    expect(cursorFix()).toBe('· Next fixes the second thing');
    await key('enter', { isRepeat: true });
    await flushFrames();
    expect(probe.reload).not.toHaveBeenCalled();
  });

  it('never carries a pending Ctrl-w prefix across notice release', async () => {
    pending('next', 'Next');
    await render();
    await focusPromptNormal();
    await key('j', { control: true });
    await act(async () => { raw('w', { control: true }); probe.prompt.onRequestPromptFocus(); raw('j'); });
    expect(noticeFocused()).toBe(false);
    expect(probe.prompt.focusedPane).toBe('prompt');
    await key('j', { control: true });
    await key('w', { control: true });
    pending('later', 'Later');
    await render();
    await key('j');
    expect(noticeFocused()).toBe(false);
  });

  it('leaves Projects focused when :update-notes has no notes to show', async () => {
    probe.expo = { ...probe.expo, currentlyRunning: { updateId: 'plain', manifest: {} } };
    await render();
    await key('h', { control: true });
    expect(probe.rail.focused).toBe(true);
    await type([':', ...'update-notes', 'enter']);
    expect(probe.status.detail).toBe('update notes unavailable for this build');
    expect(probe.rail.focused).toBe(true);
    expect(noticeFocused()).toBe(false);
  });
});

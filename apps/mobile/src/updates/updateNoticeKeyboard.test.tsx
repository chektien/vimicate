// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const expo = vi.hoisted(() => ({ state: {} as Record<string, unknown>, reload: vi.fn(), check: vi.fn(), fetch: vi.fn(),
  layouts: new Map<string, (event: { nativeEvent: { layout: { y: number; height: number } } }) => void>(), scrollTo: vi.fn() }));
vi.mock('expo-updates', () => ({ useUpdates: () => expo.state, UpdateInfoType: { NEW: 'new' }, isEnabled: true,
  reloadAsync: expo.reload, checkForUpdateAsync: expo.check, fetchUpdateAsync: expo.fetch }));
vi.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.1' }));
// The running update was already announced, so only pending or requested notes appear.
vi.mock('../storage/workspaceStore', () => ({ workspaceWritesSettled: async () => {}, loadValue: async (key: string) => key === 'updates.announcedRunningUpdate' ? (expo.state.currentlyRunning as { updateId?: string } | undefined)?.updateId ?? null : null, saveValue: async () => {} }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const flat = (style: unknown): Record<string, unknown> => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style && typeof style === 'object' ? style as Record<string, unknown> : {});
  const Host = ({ children, testID, style, onLayout }: { children?: React.ReactNode; testID?: string; style?: unknown; onLayout?: (event: { nativeEvent: { layout: { y: number; height: number } } }) => void }) => {
    if (testID && onLayout) expo.layouts.set(testID, onLayout);
    return createElement('div', { 'data-testid': testID, 'data-bg': String(flat(style).backgroundColor ?? '') }, children);
  };
  const { forwardRef, useImperativeHandle } = await import('react');
  const ScrollView = forwardRef((props: Parameters<typeof Host>[0], ref) => { useImperativeHandle(ref, () => ({ scrollTo: expo.scrollTo })); return Host(props); });
  return { View: Host, Text: Host, ScrollView, useWindowDimensions: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }), StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    Pressable: ({ children, onPress, accessibilityLabel, disabled, style }: { children?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean; style?: unknown }) =>
      createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel, disabled, 'data-bg': String(flat(typeof style === 'function' ? style({ pressed: false }) : style).backgroundColor ?? '') }, children) };
});
import { colors } from '../theme/tokens';
import { AppUpdateNotice } from './AppUpdateNotice';
import { useAppUpdateNotice } from './useAppUpdateNotice';
import { useUpdateNoticeFocus } from './useUpdateNoticeFocus';

const manifest = (title: string, fixes = [`${title} first fix`, `${title} second fix with a long explanation that must remain readable in full`]) => ({ extra: { vimicateUpdate: { title, fixes } } });
let focus: ReturnType<typeof useUpdateNoticeFocus>;
let root: Root;
let container: HTMLDivElement;
const persistDraft = vi.fn(async () => {});
const status = vi.fn();
const acquired = vi.fn();
function Harness({ hold = null }: { hold?: 'submission' | 'attachments' | null }) {
  const notice = useAppUpdateNotice(hold, persistDraft);
  focus = useUpdateNoticeFocus(notice, status, acquired, () => ({ canReturn: () => false, returnFocus: () => {} }));
  return <AppUpdateNotice notice={notice} focus={focus.view} />;
}
const press = async (value: string, modifiers: Partial<{ shift: boolean; control: boolean; command: boolean; isRepeat: boolean }> = {}) => {
  let handled = false;
  await act(async () => { handled = focus.handleKey({ key: value, shift: false, control: false, option: false, command: false, ...modifiers }); });
  return handled;
};
const cursorLabel = () => container.querySelector(`button[data-bg="${colors.activeAccent}"]`)?.getAttribute('aria-label') ?? null;
const cursorFix = () => [...container.querySelectorAll('[data-testid="app-update-release-notes"] > div')].find(row => row.getAttribute('data-bg') === colors.raised)?.textContent ?? null;
const pending = (updateId: string, title: string) => { expo.state.isUpdatePending = true; expo.state.downloadedUpdate = { type: 'new', updateId, manifest: manifest(title) }; };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); vi.clearAllMocks(); expo.layouts.clear(); persistDraft.mockResolvedValue(undefined);
  expo.state = { currentlyRunning: { updateId: 'installed', manifest: manifest('Installed') }, restartCount: 0, isUpdatePending: false, isRestarting: false };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe('update notice keyboard focus owner', () => {
  it('does not take focus when an update arrives and ignores keys until deliberately entered', async () => {
    pending('next', 'Next');
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toContain('UPDATE READY');
    expect(focus.focused).toBe(false);
    expect(await press('enter')).toBe(false);
    expect(cursorLabel()).toBeNull();
    expect(persistDraft).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
  });

  it('opens and walks every fix without a key help line, then leaves without restarting', async () => {
    pending('next', 'Next');
    await act(async () => root.render(<Harness />));
    await act(async () => focus.acquire());
    expect(acquired).toHaveBeenCalledOnce();
    expect(cursorLabel()).toBe('Show update notes');
    expect(container.querySelector('[data-testid="app-update-key-hint"]')).toBeNull();
    await press('enter');
    expect(container.querySelector('[data-testid="app-update-key-hint"]')).toBeNull();
    expect(container.textContent).not.toMatch(/j\/k|h\/l choose|esc back/);
    await press('j'); expect(cursorFix()).toBe('· Next first fix');
    await press('j'); expect(cursorFix()).toContain('must remain readable in full');
    await press('j'); expect(cursorFix()).toContain('second fix');
    await press('g'); await press('g'); expect(cursorFix()).toBeNull(); expect(cursorLabel()).toBe('Collapse update notes');
    expect(await press('escape')).toBe(true);
    expect(focus.focused).toBe(false);
    expect(container.querySelector('[data-testid="app-update-release-notes"]')).not.toBeNull();
    expect(persistDraft).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled(); expect(expo.check).not.toHaveBeenCalled(); expect(expo.fetch).not.toHaveBeenCalled();
  });

  it('restarts at most once from a deliberate Enter, persisting the draft first', async () => {
    pending('next', 'Next');
    let finishDraft!: () => void;
    persistDraft.mockImplementationOnce(() => new Promise<void>(done => { finishDraft = done; }));
    await act(async () => root.render(<Harness />));
    await act(async () => focus.acquire());
    await press('l'); expect(cursorLabel()).toBe('Restart Vimicate to apply update');
    await press('enter', { isRepeat: true });
    expect(persistDraft).not.toHaveBeenCalled();
    await press('enter'); await press('enter'); await press(' ');
    expect(persistDraft).toHaveBeenCalledOnce();
    await act(async () => { finishDraft(); });
    expect(expo.reload).toHaveBeenCalledOnce();
    expect(persistDraft.mock.invocationCallOrder[0]).toBeLessThan(expo.reload.mock.invocationCallOrder[0]!);
  });

  it.each([['submission', 'update ready · finish sending the prompt first'], ['attachments', 'update ready · send or remove staged attachments first']] as const)(
    'explains and refuses restart while a %s hold is active', async (hold, detail) => {
      pending('next', 'Next');
      await act(async () => root.render(<Harness hold={hold} />));
      await act(async () => focus.acquire());
      await press('l'); await press('enter');
      expect(status).toHaveBeenLastCalledWith(detail);
      expect(persistDraft).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
      expect(focus.focused).toBe(true);
    });

  it('releases focus when the notice is dismissed from the keyboard', async () => {
    pending('next', 'Next');
    await act(async () => root.render(<Harness />));
    await act(async () => focus.acquire());
    await press('l'); await press('l'); expect(cursorLabel()).toBe('Dismiss update notification');
    await press('enter');
    expect(container.textContent).toBe('');
    expect(focus.focused).toBe(false); expect(focus.isFocused()).toBe(false);
    expect(await press('j')).toBe(false);
  });

  it('releases focus when the update identity changes or the notice disappears from elsewhere', async () => {
    pending('next', 'Next');
    await act(async () => root.render(<Harness />));
    await act(async () => focus.acquire());
    pending('later', 'Later');
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toContain('Later');
    expect(focus.focused).toBe(false); expect(focus.isFocused()).toBe(false);
    expect(await press('enter')).toBe(false);
    expect(expo.reload).not.toHaveBeenCalled();

    await act(async () => focus.acquire());
    expect(focus.focused).toBe(true);
    const dismiss = container.querySelector('[aria-label="Dismiss update notification"]') as HTMLButtonElement;
    await act(async () => dismiss.click());
    expect(focus.focused).toBe(false); expect(focus.isFocused()).toBe(false);
  });

  it('opens notes from :update-notes onto the first fix, including after dismissal and cold launch', async () => {
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe('');
    let message = '';
    await act(async () => { message = focus.open(() => {}); });
    expect(message).toBe('update notes opened');
    expect(focus.focused).toBe(true);
    expect(cursorFix()).toBe('· Installed first fix');
    expect(await press('j')).toBe(true);
    expect(cursorFix()).toContain('Installed second fix');
    expect(container.querySelector('[aria-label="Restart Vimicate to apply update"]')).toBeNull();
  });

  it('does not take focus when :update-notes has no notes to show', async () => {
    expo.state.currentlyRunning = { updateId: 'plain', manifest: {} };
    await act(async () => root.render(<Harness />));
    let message = '';
    await act(async () => { message = focus.open(() => {}); });
    expect(message).toBe('update notes unavailable for this build');
    expect(focus.focused).toBe(false); expect(acquired).not.toHaveBeenCalled();
  });

  it('keeps keys from outrunning the first render of a reopened notice', async () => {
    await act(async () => root.render(<Harness />));
    let early = false;
    await act(async () => { focus.open(() => {}); early = focus.handleKey({ key: 'i', shift: false, control: false, option: false, command: false }); });
    expect(early).toBe(true);
    expect(focus.focused).toBe(true);
  });

  it('keeps the keyboard-selected fix inside the bounded notes viewport in both directions', async () => {
    const fixes = Array.from({ length: 4 }, (_, index) => `fix ${index} ${'wrapped words '.repeat(15)}`);
    expo.state = { ...expo.state, isUpdatePending: true, downloadedUpdate: { type: 'new', updateId: 'big', manifest: manifest('Big', fixes) } };
    await act(async () => root.render(<Harness />));
    await act(async () => { focus.open(() => {}); });
    // Accessibility-size geometry: each wrapped fix is 150pt; the viewport is 218pt.
    await act(async () => {
      for (let index = 0; index < 4; index++) expo.layouts.get(`app-update-fix-${index}`)!({ nativeEvent: { layout: { y: index * 150, height: 150 } } });
      expo.layouts.get('app-update-notes-viewport')!({ nativeEvent: { layout: { y: 0, height: 218 } } });
    });
    expect(expo.scrollTo).not.toHaveBeenCalled();
    await press('j'); expect(expo.scrollTo).toHaveBeenLastCalledWith({ y: 82, animated: false });
    await press('j'); expect(expo.scrollTo).toHaveBeenLastCalledWith({ y: 232, animated: false });
    await press('g', { shift: true }); expect(expo.scrollTo).toHaveBeenLastCalledWith({ y: 382, animated: false });
    await press('k'); await press('k');
    expect(expo.scrollTo).toHaveBeenLastCalledWith({ y: 150, animated: false });
    await press('k'); expect(expo.scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    expect(cursorFix()).toContain('fix 0');
    const calls = expo.scrollTo.mock.calls.length;
    await press('k');
    expect(expo.scrollTo).toHaveBeenCalledTimes(calls);
    expect(cursorFix()).toBeNull(); expect(cursorLabel()).toBe('Collapse update notes');
    expect(expo.reload).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const expo = vi.hoisted(() => ({ state: {} as Record<string, unknown>, reload: vi.fn(), check: vi.fn(), fetch: vi.fn() }));
vi.mock('expo-updates', () => ({ useUpdates: () => expo.state, UpdateInfoType: { NEW: 'new', ROLLBACK: 'rollback' }, isEnabled: true,
  reloadAsync: expo.reload, checkForUpdateAsync: expo.check, fetchUpdateAsync: expo.fetch }));
vi.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.0' }));
const store = vi.hoisted(() => ({ values: new Map<string, string>(), load: vi.fn(), save: vi.fn(), settled: vi.fn(async () => {}) }));
vi.mock('../storage/workspaceStore', () => ({ loadValue: store.load, saveValue: store.save, workspaceWritesSettled: store.settled }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children, testID }: { children?: React.ReactNode; testID?: string }) => createElement('div', { 'data-testid': testID }, children);
  return { View: Host, Text: Host, ScrollView: Host, useWindowDimensions: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }), StyleSheet: { create: (styles: unknown) => styles },
    Pressable: ({ children, onPress, accessibilityLabel, disabled }: { children?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean }) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel, disabled }, children) };
});
import { AppUpdateNotice } from './AppUpdateNotice';
import { RestartScreen } from './RestartScreen';
import { useAppUpdateNotice } from './useAppUpdateNotice';
const manifest = (title: string) => ({ extra: { vimicateUpdate: { title, fixes: [`${title} detail`] } } });
let notice: ReturnType<typeof useAppUpdateNotice>;
let root: Root;
let container: HTMLDivElement;
const persistDraft = vi.fn(async () => {});
function Harness({ hold = null }: { hold?: 'submission' | 'attachments' | null }) { notice = useAppUpdateNotice(hold, persistDraft); return <AppUpdateNotice notice={notice} />; }
const settle = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); }); };
const click = async (label: string) => { await act(async () => { (container.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click(); }); };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); vi.clearAllMocks(); persistDraft.mockResolvedValue(undefined);
  store.values.clear();
  store.load.mockImplementation(async (key: string) => store.values.get(key) ?? null);
  store.save.mockImplementation(async (key: string, value: string) => { store.values.set(key, value); });
  expo.state = { currentlyRunning: { updateId: 'installed', manifest: manifest('Installed notes') }, restartCount: 1,
    isUpdatePending: false, isRestarting: false };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe('reopening update notes', () => {
  it('reopens dismissed notes expanded repeatedly without network or reload', async () => {
    await act(async () => root.render(<Harness />));
    await click('Dismiss update notification'); expect(container.textContent).toBe('');
    for (let i = 0; i < 2; i++) {
      await act(async () => { expect(notice.showNotes()).toBe('update notes opened'); });
      expect(container.querySelector('[data-testid="app-update-release-notes"]')?.textContent).toContain('Installed notes detail');
      await click('Collapse update notes');
      await act(async () => { notice.showNotes(); });
      expect(container.querySelector('[data-testid="app-update-release-notes"]')).not.toBeNull();
      await click('Dismiss update notification'); expect(container.textContent).toBe('');
    }
    expect(expo.reload).not.toHaveBeenCalled(); expect(expo.check).not.toHaveBeenCalled(); expect(expo.fetch).not.toHaveBeenCalled();
  });
  it('announces a newly running update once after a cold launch, however it was applied', async () => {
    expo.state.restartCount = 0;
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toContain('UPDATED');
    expect(container.textContent).toContain('Installed notes');
    expect(store.save).toHaveBeenCalledWith('updates.announcedRunningUpdate', 'installed');
    await click('Dismiss update notification'); expect(container.textContent).toBe('');
    await act(async () => root.unmount()); root = createRoot(container);
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toBe('');
  });
  it('does not consume an announcement hidden behind a pending update', async () => {
    expo.state.restartCount = 0; expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'new', updateId: 'next', manifest: manifest('Next notes') };
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toContain('UPDATE READY'); expect(store.save).not.toHaveBeenCalled();
    await click('Dismiss update notification');
    expo.state.isUpdatePending = false; delete expo.state.downloadedUpdate;
    await act(async () => root.unmount()); root = createRoot(container);
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toContain('Installed notes');
    expect(store.save).toHaveBeenCalledWith('updates.announcedRunningUpdate', 'installed');
  });
  it('records notes viewed and dismissed before storage finishes loading', async () => {
    expo.state.restartCount = 0;
    let resolveLoad: (value: string | null) => void = () => {};
    store.load.mockImplementationOnce(() => new Promise<string | null>((resolve) => { resolveLoad = resolve; }));
    await act(async () => root.render(<Harness />));
    await act(async () => { notice.showNotes(); });
    await click('Dismiss update notification'); expect(container.textContent).toBe('');
    await act(async () => { resolveLoad(null); }); await settle();
    expect(container.textContent).toBe('');
    expect(store.save).toHaveBeenCalledWith('updates.announcedRunningUpdate', 'installed');
  });
  it('lets the durable record, not the restart count, decide automatic notices', async () => {
    expo.state.restartCount = 1; store.values.set('updates.announcedRunningUpdate', 'installed');
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toBe('');
  });
  it('stays quiet for an embedded launch or unreadable storage', async () => {
    expo.state.restartCount = 0;
    expo.state.currentlyRunning = { updateId: 'embedded-build', isEmbeddedLaunch: true, manifest: manifest('Embedded notes') };
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toBe(''); expect(store.load).not.toHaveBeenCalled();
    expo.state.currentlyRunning = { updateId: 'installed', manifest: manifest('Installed notes') };
    store.load.mockRejectedValueOnce(new Error('database unavailable'));
    await act(async () => root.render(<Harness />)); await settle();
    expect(container.textContent).toBe(''); expect(store.save).not.toHaveBeenCalled();
  });
  it('can show already announced installed notes after a cold launch, without an automatic notification', async () => {
    expo.state.restartCount = 0;
    store.values.set('updates.announcedRunningUpdate', 'installed');
    await act(async () => root.render(<Harness />)); await settle(); expect(container.textContent).toBe('');
    await act(async () => { notice.showNotes(); });
    expect(container.textContent).toContain('Installed notes detail');
    expect(container.textContent).toContain('installed · ready to use');
    expect(container.querySelector('[aria-label="Restart Vimicate to apply update"]')).toBeNull();
  });
  it('reopens downloaded notes and offers restart during an active selected run', async () => {
    expo.state.isUpdatePending = true; expo.state.downloadedUpdate = { type: 'new', updateId: 'next', manifest: manifest('Next notes') };
    await act(async () => root.render(<Harness />)); await click('Dismiss update notification');
    await act(async () => { notice.showNotes(); }); expect(container.textContent).toContain('Next notes detail');
    const restart = container.querySelector('[aria-label="Restart Vimicate to apply update"]') as HTMLButtonElement;
    expect(restart.disabled).toBe(false); await act(async () => restart.click()); expect(persistDraft).toHaveBeenCalledOnce(); expect(expo.reload).toHaveBeenCalledOnce();
    expect(persistDraft.mock.invocationCallOrder[0]).toBeLessThan(expo.reload.mock.invocationCallOrder[0]!);
    await click('Dismiss update notification');
    expo.state.downloadedUpdate = { type: 'new', updateId: 'later', manifest: manifest('Later notes') };
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toContain('Later notes'); expect(container.querySelector('[data-testid="app-update-release-notes"]')).toBeNull();
  });
  it('waits for a prompt submission to settle before allowing restart', async () => {
    expo.state.isUpdatePending = true;
    await act(async () => root.render(<Harness hold="submission" />));
    const restart = container.querySelector('[aria-label="Restart after the prompt finishes sending"]') as HTMLButtonElement;
    expect(restart.disabled).toBe(true);
    await act(async () => restart.click());
    expect(persistDraft).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness />));
    expect((container.querySelector('[aria-label="Restart Vimicate to apply update"]') as HTMLButtonElement).disabled).toBe(false);
  });
  it('holds restart while staged attachments exist only in memory', async () => {
    expo.state.isUpdatePending = true;
    await act(async () => root.render(<Harness hold="attachments" />));
    const restart = container.querySelector('[aria-label="Restart after sending or removing staged attachments"]') as HTMLButtonElement;
    expect(restart.disabled).toBe(true);
    await act(async () => restart.click());
    expect(expo.reload).not.toHaveBeenCalled();
  });
  it('keeps the update ready when the current draft cannot be saved', async () => {
    expo.state.isUpdatePending = true;
    persistDraft.mockRejectedValueOnce(new Error('draft write failed'));
    await act(async () => root.render(<Harness />));
    await click('Restart Vimicate to apply update');
    expect(expo.reload).not.toHaveBeenCalled();
    expect(container.textContent).toContain('retry');
  });
  it('reports unavailable notes without fetching or inventing an update', async () => {
    expo.state.currentlyRunning = { updateId: 'no-notes', manifest: {} }; expo.state.restartCount = 0;
    await act(async () => root.render(<Harness />));
    await act(async () => { expect(notice.showNotes()).toBe('update notes unavailable for this build'); });
    expect(container.textContent).toBe(''); expect(expo.check).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
  });
  it('waits for the saves that clearing the screen started, but never longer than two seconds', async () => {
    vi.useFakeTimers();
    try {
      expo.state.isUpdatePending = true; expo.state.downloadedUpdate = { type: 'new', updateId: 'next', manifest: manifest('Next') };
      await act(async () => root.render(<><RestartScreen><i /></RestartScreen><Harness /></>));
      for (const stuck of [false, true]) {
        let saved!: () => void; store.settled.mockImplementationOnce(() => new Promise<void>(resolve => { saved = resolve; })); expo.reload.mockClear(); expo.reload.mockRejectedValueOnce(new Error('refused'));
        await act(async () => { void notice.restart(); await vi.advanceTimersByTimeAsync(1_000); });
        expect(expo.reload).not.toHaveBeenCalled();
        await act(async () => { if (!stuck) saved(); await vi.advanceTimersByTimeAsync(stuck ? 1_300 : 0); });
        expect(expo.reload).toHaveBeenCalledOnce();
      }
    } finally { vi.useRealTimers(); }
  });
  it('takes the app off the screen and lets it settle before the reload, and brings it back if refused', async () => {
    vi.useFakeTimers();
    try {
      expo.state.isUpdatePending = true; let mounted = 0;
      function App() { React.useEffect(() => { mounted += 1; return () => { mounted -= 1; }; }, []); return <Harness />; }
      let refuse!: (error: Error) => void; expo.reload.mockImplementationOnce(() => { expect(mounted).toBe(0); return new Promise((_resolve, reject) => { refuse = reject; }); });
      await act(async () => root.render(<RestartScreen><App /></RestartScreen>)); expect(mounted).toBe(1);
      await click('Restart Vimicate to apply update');
      expect(persistDraft).toHaveBeenCalledOnce(); expect(mounted).toBe(0); expect(container.textContent).toBe('Restarting…'); expect(expo.reload).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(300); }); expect(expo.reload).toHaveBeenCalledOnce();
      await act(async () => { refuse(new Error('refused')); await vi.advanceTimersByTimeAsync(0); });
      expect(mounted).toBe(1); expect(container.textContent).toMatch(/restart (?:failed|did not)|could not restart|try again/i);
    } finally { vi.useRealTimers(); }
  });
  it('still offers a manually downloaded update after a refused restart', async () => {
    vi.useFakeTimers();
    try {
      expo.state.isUpdatePending = false; expo.state.currentlyRunning = { updateId: 'installed', createdAt: new Date(1000), manifest: manifest('Installed notes') };
      const next = { id: '01a04799-0000-7000-8000-000000000001', createdAt: new Date(2000).toISOString(), ...manifest('Next notes') };
      expo.check.mockResolvedValueOnce({ isAvailable: true }); expo.fetch.mockResolvedValueOnce({ isNew: true, manifest: next });
      expo.reload.mockRejectedValueOnce(new Error('refused'));
      await act(async () => root.render(<RestartScreen><Harness /></RestartScreen>));
      await act(async () => { expect(await notice.check()).toBe('update downloaded'); });
      await click('Restart Vimicate to apply update'); await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(notice.presentation).toMatchObject({ state: 'failed', restartEnabled: true }); expect(notice.updateKey).toBe('01a04799-0000-7000-8000-000000000001');
    } finally { vi.useRealTimers(); }
  });
});

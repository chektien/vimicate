// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const expo = vi.hoisted(() => ({ state: {} as Record<string, unknown>, check: vi.fn(), fetch: vi.fn(), reload: vi.fn() }));
vi.mock('expo-updates', () => ({ useUpdates: () => expo.state, UpdateInfoType: { NEW: 'new', ROLLBACK: 'rollback' }, isEnabled: true,
  checkForUpdateAsync: expo.check, fetchUpdateAsync: expo.fetch, reloadAsync: expo.reload }));
vi.mock('../storage/workspaceStore', () => ({ workspaceWritesSettled: async () => {}, loadValue: async () => null, saveValue: async () => {} }));
import { useAppUpdateNotice } from './useAppUpdateNotice';

let root: Root, container: HTMLDivElement, notice: ReturnType<typeof useAppUpdateNotice>;
const persistDraft = vi.fn(async () => {});
function Harness({ hold = null }: { hold?: 'submission' | 'attachments' | null }) { notice = useAppUpdateNotice(hold, persistDraft); return null; }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); vi.clearAllMocks();
  persistDraft.mockReset().mockResolvedValue(undefined);
  expo.check.mockReset(); expo.fetch.mockReset();
  expo.state = { currentlyRunning: { updateId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', manifest: {} },
    restartCount: 0, isUpdatePending: false, isRestarting: false };
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(<Harness />));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function check() { let result = ''; await act(async () => { result = await notice.check(); }); return result; }
const confirmedManifest = () => ({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', createdAt: '2026-11-15T04:03:29.745Z',
  runtimeVersion: '0.1.1', extra: { vimicateUpdate: { title: 'New update', fixes: ['New fix'] } } });

describe('manual OTA discovery reports native results truthfully', () => {
  it.each([
    ['updatePreviouslyFailed', 'update blocked after a failed launch'],
    ['updateRejectedBySelectionPolicy', 'no newer compatible update'],
    ['rollbackRejectedBySelectionPolicy', 'rollback rejected by this build'],
    ['rollbackNoEmbeddedConfiguration', 'rollback unavailable in this build'],
    ['noUpdateAvailableOnServer', 'no update available'],
  ])('preserves %s rather than claiming the app is current', async (reason, expected) => {
    expo.check.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: false, reason });
    expect(await check()).toBe(`${expected} · running aaaaaaaa`);
    expect(expo.fetch).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
  });
  it('does not claim a download when the second native request finds nothing', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: false, isRollBackToEmbedded: false });
    expect(await check()).toBe('no update downloaded · running aaaaaaaa');
    expect(expo.reload).not.toHaveBeenCalled();
  });
  it('distinguishes a download failure from a discovery failure and permits an explicit retry', async () => {
    expo.check.mockRejectedValueOnce(new Error('transport unavailable')).mockResolvedValue({ isAvailable: true });
    expect(await check()).toBe('update check failed · running aaaaaaaa');
    expo.fetch.mockRejectedValueOnce(new Error('asset unavailable')).mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    expect(await check()).toBe('update download failed · running aaaaaaaa');
    expect(await check()).toBe('update downloaded');
    expect(expo.reload).not.toHaveBeenCalled(); expect(persistDraft).not.toHaveBeenCalled();
  });
  it('fetches an authorized server rollback without automatically restarting', async () => {
    expo.check.mockResolvedValue({ isAvailable: false, isRollBackToEmbedded: true });
    expo.fetch.mockResolvedValue({ isNew: false, isRollBackToEmbedded: true });
    expect(await check()).toBe('rollback downloaded'); expect(expo.fetch).toHaveBeenCalledOnce();
    expect(expo.reload).not.toHaveBeenCalled();
  });
  it('reveals an already downloaded update that was dismissed', async () => {
    expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'new', updateId: 'bbbbbbbb', manifest: {} };
    await act(async () => root.render(<Harness />));
    await act(async () => notice.dismiss()); expect(notice.presentation.visible).toBe(false);
    expect(await check()).toBe('update already downloaded');
    expect(notice.presentation.visible).toBe(true);
    expect(expo.check).not.toHaveBeenCalled(); expect(expo.fetch).not.toHaveBeenCalled();
  });
  it('describes an already pending native rollback as a rollback, not a downloaded update', async () => {
    expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'rollback', createdAt: new Date('2026-11-15T06:00:00Z') };
    await act(async () => root.render(<Harness />));
    expect(await check()).toBe('rollback already downloaded');
    expect(expo.check).not.toHaveBeenCalled(); expect(expo.fetch).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
  });
  it('offers the confirmed downloaded update even when the native state event has not arrived', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    expect(await check()).toBe('update downloaded');
    expect(notice.presentation).toMatchObject({ visible: true, updateLabel: 'bbbbbbbb', state: 'ready', releaseTitle: 'New update' });
    expect(expo.reload).not.toHaveBeenCalled();
    await act(async () => { await notice.restart(); await notice.restart(); });
    expect(persistDraft).toHaveBeenCalledOnce(); expect(expo.reload).toHaveBeenCalledOnce();
  });
  it('does not replace a confirmed receipt with an older native downloaded event', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    await check();
    expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'new', updateId: 'cccccccc', createdAt: new Date('2026-11-14T09:00:00Z'), manifest: {} };
    await act(async () => root.render(<Harness />));
    expect(notice.presentation).toMatchObject({ updateLabel: 'bbbbbbbb', releaseTitle: 'New update' });
  });
  it('accepts a newer native download after the manual receipt', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    await check();
    expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'new', updateId: 'dddddddd', createdAt: new Date('2026-11-15T05:00:00Z'),
      manifest: { extra: { vimicateUpdate: { title: 'Newest update', fixes: [] } } } };
    await act(async () => root.render(<Harness />));
    expect(notice.presentation).toMatchObject({ updateLabel: 'dddddddd', releaseTitle: 'Newest update' });
  });
  it.each(['submission', 'attachments'] as const)('retains the %s restart hold for a confirmed receipt without a native state event', async hold => {
    await act(async () => root.render(<Harness hold={hold} />));
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    await check();
    expect(notice.presentation).toMatchObject({ visible: true, restartEnabled: false });
    await act(async () => notice.restart());
    expect(persistDraft).not.toHaveBeenCalled(); expect(expo.reload).not.toHaveBeenCalled();
    await act(async () => root.render(<Harness />));
    await act(async () => notice.restart());
    expect(persistDraft).toHaveBeenCalledOnce(); expect(expo.reload).toHaveBeenCalledOnce();
  });
  it('keeps a confirmed receipt ready if draft persistence fails and allows one explicit retry', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    await check(); persistDraft.mockRejectedValueOnce(new Error('storage unavailable'));
    await act(async () => notice.restart());
    expect(expo.reload).not.toHaveBeenCalled();
    expect(notice.presentation).toMatchObject({ state: 'failed', updateLabel: 'bbbbbbbb' });
    await act(async () => notice.restart());
    expect(expo.reload).toHaveBeenCalledOnce();
  });
  it('lets a native rollback directive supersede the manual receipt', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    await check();
    expo.state.isUpdatePending = true;
    expo.state.downloadedUpdate = { type: 'rollback', createdAt: new Date('2026-11-15T06:00:00Z') };
    await act(async () => root.render(<Harness />));
    expect(notice.presentation).toMatchObject({ visible: true, updateLabel: undefined, releaseTitle: undefined });
    expect(expo.reload).not.toHaveBeenCalled();
  });
  it('rejects a receipt from a different runtime', async () => {
    (expo.state.currentlyRunning as { runtimeVersion?: string }).runtimeVersion = '0.1.1';
    await act(async () => root.render(<Harness />));
    expo.check.mockResolvedValue({ isAvailable: true });
    expo.fetch.mockResolvedValue({ isNew: true, manifest: { ...confirmedManifest(), runtimeVersion: 'different' } });
    expect(await check()).toBe('update download not confirmed · running aaaaaaaa');
    expect(notice.presentation.visible).toBe(false); expect(expo.reload).not.toHaveBeenCalled();
  });
  it('does not offer restart for an unconfirmed or already running fetch receipt', async () => {
    expo.check.mockResolvedValue({ isAvailable: true });
    for (const manifest of [{}, { ...confirmedManifest(), id: 'untrusted' },
      { ...confirmedManifest(), id: expo.state.currentlyRunning && (expo.state.currentlyRunning as { updateId: string }).updateId }]) {
      expo.fetch.mockResolvedValueOnce({ isNew: true, manifest });
      expect(await check()).toBe('update download not confirmed · running aaaaaaaa');
      expect(notice.presentation.visible).toBe(false);
    }
    expect(expo.reload).not.toHaveBeenCalled();
  });
  it('shares concurrent checks and downloads without automatically restarting', async () => {
    let complete!: (result: { isAvailable: boolean }) => void;
    expo.check.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
    expo.fetch.mockResolvedValue({ isNew: true, manifest: confirmedManifest() });
    let first!: Promise<string>, second!: Promise<string>;
    await act(async () => { first = notice.check(); second = notice.check(); });
    expect(first).toBe(second); expect(expo.check).toHaveBeenCalledOnce();
    await act(async () => { complete({ isAvailable: true }); await first; });
    expect(expo.fetch).toHaveBeenCalledOnce(); expect(expo.reload).not.toHaveBeenCalled();
  });
});

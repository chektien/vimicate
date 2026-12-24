import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Updates from 'expo-updates';
import { appUpdateNoticePresentation } from './appUpdateNoticePresentation';
import { updateReleaseNotesFromManifest } from './updateReleaseNotes';
import { appUpdateUnavailableStatus } from './appUpdateCheckStatus';
import { downloadedUpdateReceipt, latestDownloadedUpdate } from './downloadedUpdateReceipt';
import { useRunningUpdateAnnouncement } from './useRunningUpdateAnnouncement';
import { workspaceWritesSettled } from '../storage/workspaceStore';
import { clearScreenForRestart, forgetRefusedRestart, refusedRestart, restoreScreenAfterRestart } from './restartScreenState';

const SAVE_WAIT_MS = 2_000;

export function useAppUpdateNotice(restartHold: 'submission' | 'attachments' | null, persistDraft: () => Promise<void>) {
  const updates = Updates.useUpdates();
  const [refused] = useState(refusedRestart);
  useEffect(() => forgetRefusedRestart(refused), [refused]);
  const [downloadReceipt, setDownloadReceipt] = useState<Updates.UpdateInfo | undefined>(refused?.downloaded);
  const downloadedUpdate = latestDownloadedUpdate(updates.isUpdatePending ? updates.downloadedUpdate : undefined, downloadReceipt);
  const pending = updates.isUpdatePending || Boolean(downloadReceipt);
  const checking = useRef<Promise<string> | null>(null);
  const downloadedReleaseNotes = useMemo(() => {
    if (downloadedUpdate?.type !== Updates.UpdateInfoType.NEW) return null;
    return updateReleaseNotesFromManifest(downloadedUpdate.manifest);
  }, [downloadedUpdate]);
  const appliedReleaseNotes = useMemo(
    () => updateReleaseNotesFromManifest(updates.currentlyRunning.manifest),
    [updates.currentlyRunning.manifest],
  );
  const announcement = useRunningUpdateAnnouncement(updates.currentlyRunning.updateId, updates.currentlyRunning.isEmbeddedLaunch);
  const [requestedKey, setRequestedKey] = useState('');
  const [expandedKey, setExpandedKey] = useState('');
  const [dismissedKey, setDismissedKey] = useState('');
  const updateKey = pending
    ? downloadedUpdate?.updateId ?? 'pending-update'
    : updates.currentlyRunning.updateId ?? 'installed-update';
  const applied = !pending && appliedReleaseNotes !== null
    && (announcement.newlyRunning || requestedKey === updateKey);
  const releaseNotes = pending ? downloadedReleaseNotes : appliedReleaseNotes;
  const [restartFailed, setRestartFailed] = useState(refused !== null);
  const presentation = useMemo(() => appUpdateNoticePresentation({
    pending,
    applied,
    dismissed: Boolean(updateKey) && dismissedKey === updateKey,
    restartHold,
    restarting: updates.isRestarting,
    restartFailed,
    releaseTitle: releaseNotes?.title,
    fixes: releaseNotes?.fixes,
    updateLabel: (pending ? downloadedUpdate?.updateId : updates.currentlyRunning.updateId)?.slice(0, 8),
    runningLabel: updates.currentlyRunning.isEmbeddedLaunch ? 'built-in' : updates.currentlyRunning.updateId?.slice(0, 8),
  }), [applied, dismissedKey, releaseNotes, restartHold, restartFailed, updateKey, updates.currentlyRunning.updateId, updates.currentlyRunning.isEmbeddedLaunch, downloadedUpdate?.updateId, updates.isRestarting, pending]);

  const { markPresented } = announcement;
  const runningPresented = presentation.visible && presentation.applied && updateKey === updates.currentlyRunning.updateId;
  useEffect(() => { if (runningPresented) markPresented(); }, [runningPresented, markPresented]);

  const dismiss = useCallback(() => {
    setDismissedKey(updateKey);
    setExpandedKey('');
  }, [updateKey]);

  const showNotes = useCallback(() => {
    if (!releaseNotes) return 'update notes unavailable for this build';
    setRequestedKey(updateKey);
    setDismissedKey('');
    setExpandedKey(updateKey);
    return 'update notes opened';
  }, [releaseNotes, updateKey]);
  const toggleNotes = useCallback(() => {
    setExpandedKey((current) => current === updateKey ? '' : updateKey);
  }, [updateKey]);

  // Expo publishes isRestarting asynchronously; claim the restart at once so a
  // second tap cannot start a second draft write and reload.
  const restarting = useRef(false);
  const restart = useCallback(async () => {
    if (!pending || restartHold || updates.isRestarting || restarting.current) return;
    restarting.current = true;
    setRestartFailed(false);
    try {
      await persistDraft();
      await clearScreenForRestart();
      // Clearing the screen saved whatever was waiting. A stuck save must not stop the update.
      await Promise.race([workspaceWritesSettled(), new Promise(resolve => setTimeout(resolve, SAVE_WAIT_MS))]);
      await Updates.reloadAsync();
    } catch {
      restarting.current = false;
      setRestartFailed(true);
      restoreScreenAfterRestart(downloadReceipt);
    }
  }, [persistDraft, restartHold, updates.isRestarting, pending, downloadReceipt]);

  const check = useCallback(() => {
    if (checking.current) return checking.current;
    const task = (async () => {
      if (pending) { setDismissedKey(''); return downloadedUpdate?.type === Updates.UpdateInfoType.ROLLBACK ? 'rollback already downloaded' : 'update already downloaded'; }
      if (!Updates.isEnabled) return 'update check unavailable in this build';
      const running = updates.currentlyRunning.updateId?.slice(0, 8) ?? (updates.currentlyRunning.isEmbeddedLaunch ? 'embedded' : 'unknown');
      const detail = (message: string) => `${message} · running ${running}`;
      let result: Updates.UpdateCheckResult;
      try {
        result = await Updates.checkForUpdateAsync();
      } catch {
        return detail('update check failed');
      }
      if (!result.isAvailable && !result.isRollBackToEmbedded) return detail(appUpdateUnavailableStatus(result.reason));
      try {
        const downloaded = await Updates.fetchUpdateAsync();
        if (downloaded.isRollBackToEmbedded) return 'rollback downloaded';
        if (!downloaded.isNew) return detail('no update downloaded');
        const receipt = downloadedUpdateReceipt(downloaded, updates.currentlyRunning);
        if (!receipt) return detail('update download not confirmed');
        setDownloadReceipt(receipt);
        setDismissedKey('');
        return 'update downloaded';
      } catch {
        return detail('update download failed');
      }
    })();
    checking.current = task;
    void task.finally(() => { if (checking.current === task) checking.current = null; });
    return task;
  }, [updates.currentlyRunning, pending, downloadedUpdate?.type]);

  return { presentation, updateKey, expanded: expandedKey === updateKey, toggleNotes, showNotes, dismiss, restart, check };
}

export type AppUpdateNoticeController = ReturnType<typeof useAppUpdateNotice>;

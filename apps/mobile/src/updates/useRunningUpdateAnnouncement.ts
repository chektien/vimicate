import { useCallback, useEffect, useRef, useState } from 'react';
import { loadValue, saveValue } from '../storage/workspaceStore';

export const ANNOUNCED_RUNNING_UPDATE_KEY = 'updates.announcedRunningUpdate';

/**
 * Owns the durable record of the last running OTA whose UPDATED notice was
 * presented. An in-app restart and an iPadOS relaunch reach the same running
 * update, so this record, not Expo's in-memory restart count, decides whether
 * the notice appears. The caller reports each presentation, automatic or
 * requested. A presentation counts even while storage is still loading or after
 * a dismissal, and an update hidden behind a pending one is never consumed.
 * Embedded launches and unreadable storage never announce. A failed write
 * only means the same update is announced again on the next launch.
 */
export function useRunningUpdateAnnouncement(updateId: string | null | undefined, embedded: boolean) {
  const [unannouncedId, setUnannouncedId] = useState<string>();
  const [presentedId, setPresentedId] = useState<string>();
  const saved = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!updateId || embedded) return;
    let cancelled = false;
    void loadValue(ANNOUNCED_RUNNING_UPDATE_KEY)
      .then((stored) => { if (!cancelled && stored !== updateId) setUnannouncedId(updateId); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [updateId, embedded]);
  const newlyRunning = Boolean(updateId) && !embedded && unannouncedId === updateId;
  useEffect(() => {
    if (!newlyRunning || !updateId || presentedId !== updateId || saved.current === updateId) return;
    saved.current = updateId;
    void saveValue(ANNOUNCED_RUNNING_UPDATE_KEY, updateId).catch(() => { saved.current = undefined; });
  }, [newlyRunning, presentedId, updateId]);
  const markPresented = useCallback(() => { if (updateId) setPresentedId(updateId); }, [updateId]);
  return { newlyRunning, markPresented };
}

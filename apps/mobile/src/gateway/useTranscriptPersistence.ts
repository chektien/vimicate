import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { PacedWrites, registerPacedWriter } from '../storage/pacedWrites';
import { saveTranscriptCache } from '../storage/workspaceStore';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { DeferredPromptRefusals } from './deferredPromptRefusals';
import { sameTranscriptPublication } from './transcriptPublicationEquality';

/** Storage keeps the threads written most recently, so this must not remember more of them. */
const STORED_SESSIONS = 64;

/** The history owner's paced transcript writes. A write carries the whole cached
 * transcript, so one equal to the thread's last write is skipped. Leaving the
 * app and unmounting write what is waiting; suspension discards anything after
 * that. Exact refused rows are filtered again at the storage boundary. */
export function useTranscriptPersistence(authority: MutableRefObject<HistoryPublicationAuthority | null>, refusals: MutableRefObject<DeferredPromptRefusals>) {
  const written = useRef(new Map<string, WorkspaceMessage[]>());
  const writes = useRef<PacedWrites<WorkspaceMessage[]> | null>(null);
  writes.current ??= new PacedWrites((sessionKey, waiting) => {
    const rows = refusals.current.filter(sessionKey, waiting); const stored = written.current; const previous = stored.get(sessionKey);
    if (previous && sameTranscriptPublication(previous, rows)) return;
    stored.delete(sessionKey); stored.set(sessionKey, rows);
    if (stored.size > STORED_SESSIONS) stored.delete(stored.keys().next().value!);
    void saveTranscriptCache(sessionKey, rows).catch(() => { if (stored.get(sessionKey) === rows) stored.delete(sessionKey); });
  });
  const persistLater = useCallback((sessionKey: string, rows: WorkspaceMessage[]) => {
    if (!sessionKey || !authority.current?.isActive) return;
    writes.current!.later(sessionKey, refusals.current.filter(sessionKey, rows));
  }, [authority, refusals]);
  const suspendPersistence = useCallback(() => writes.current!.clear(), []);
  useEffect(() => {
    const owner = writes.current!; const release = registerPacedWriter(owner);
    return () => { release(); owner.flush(); };
  }, []);
  return { persistLater, suspendPersistence };
}

import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { startupMessages, type WorkspaceMessage } from '../workspace/workspaceTypes';
import type { DeferredPromptRefusals } from './deferredPromptRefusals';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { SessionHistoryCache } from './sessionHistoryCache';

type Cell<T> = { current: T };
type RowsAction = SetStateAction<WorkspaceMessage[]>;
export type HistoryRows = Readonly<{ sessionKey: string; rows: WorkspaceMessage[]; tail: WorkspaceMessage[] }>;
export type PublishHistoryRows = (action: RowsAction, sessionKey: string) => void;

const EMPTY_ROWS: WorkspaceMessage[] = [];

/**
 * The mounted rows, the thread they belong to and that thread's live tail, as
 * one React value. A delta commits all three at once, where a second read of
 * the tail from its store committed the delta twice, the first time urgently.
 *
 * The tail is only ever read from the tail cache, so a mounted review cannot
 * become it. Rows are only ever handed to a writer of the thread they belong
 * to, so a switch whose row update was cancelled cannot lend the previous
 * thread's rows to the next one.
 */
export function useHistoryRows({ initialSessionKey, publicationAuthority, activeSessionKey, historyCache, latestTailCache, promptRefusals }: {
  initialSessionKey: string;
  publicationAuthority: Cell<HistoryPublicationAuthority | null>;
  activeSessionKey: Cell<string>;
  historyCache: Cell<SessionHistoryCache>;
  latestTailCache: Cell<SessionHistoryCache>;
  promptRefusals: Cell<DeferredPromptRefusals>;
}) {
  const [view, setView] = useState<HistoryRows>(() => ({ sessionKey: initialSessionKey, rows: startupMessages, tail: latestTailCache.current.restore(initialSessionKey) ?? EMPTY_ROWS }));
  // The tail the newest row update carries. It only says whether a cache write
  // already has a row update to commit it. What commits comes from that update.
  const carriedTail = useRef<WorkspaceMessage[]>(view.tail);
  const publish = useMemo<PublishHistoryRows>(() => {
    const apply = (view: HistoryRows, sessionKey: string, action: RowsAction): HistoryRows => {
      const mounted = view.sessionKey === sessionKey;
      const current = mounted ? view.rows : historyCache.current.restore(sessionKey) ?? latestTailCache.current.restore(sessionKey) ?? EMPTY_ROWS;
      const rows = typeof action === 'function' ? action(current) : action;
      if (!publicationAuthority.current?.isActive || (!mounted && activeSessionKey.current !== sessionKey)) return view;
      const tail = latestTailCache.current.restore(sessionKey) ?? EMPTY_ROWS;
      carriedTail.current = tail;
      return mounted && rows === view.rows && tail === view.tail ? view : { sessionKey, rows, tail };
    };
    return promptRefusals.current.statePublisher(publicationAuthority, (action, sessionKey) => setView(view => apply(view, sessionKey, action)));
  }, []);
  // A hidden tail changes with no row update of its own, under an older review.
  useEffect(() => {
    const commitHiddenTail = () => {
      const tail = latestTailCache.current.restore(view.sessionKey) ?? EMPTY_ROWS;
      if (tail !== carriedTail.current) publish(rows => rows, view.sessionKey);
    };
    const unsubscribe = latestTailCache.current.subscribe(commitHiddenTail);
    commitHiddenTail();
    return unsubscribe;
  }, [publish, view.sessionKey]);
  return { view, publish };
}

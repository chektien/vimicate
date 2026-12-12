import type { SetStateAction } from 'react';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { ArchivedHistoryState } from './archivedHistory';
import type { HistoryCursor } from './historyPagination';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { authorizedHistoryStatePublication } from './historyReviewPublication';
import { reconcileHistoryCursor } from './historyTransport';
import type { SessionHistoryCache } from './sessionHistoryCache';
import { canPageOlder } from './sessionHistoryView';
import { sameTranscriptPublication } from './transcriptPublicationEquality';
import type { PublishHistoryRows } from './useHistoryRows';

type Cell<T> = { current: T };
type Context = {
  selectedRef: Cell<string>;
  activeSessionKey: Cell<string>;
  publicationAuthority: Cell<HistoryPublicationAuthority | null>;
  cursor: Cell<HistoryCursor | null>;
  archive: Cell<ArchivedHistoryState | null>;
  historyCache: Cell<SessionHistoryCache>;
  latestTailCache: Cell<SessionHistoryCache>;
  setMessageState: PublishHistoryRows;
  setCanLoadOlder: (value: boolean) => void;
  persistLater: (key: string, rows: WorkspaceMessage[]) => void;
  persistHistoryReview: (key: string, rows: WorkspaceMessage[]) => void;
};

/**
 * Latest and older page publication over the existing history owner.
 * Ownership is decided when React applies the update, so a newer read, a send,
 * a switch or suspension cancels a page React has not applied yet. The cursor,
 * load-older state, caches and persistence move with that decision, so a
 * reader after an eager dispatch sees them at once. React may replay the
 * updater, so every effect here must give the same result when repeated with
 * the same rows: the cursor and load-older state are recomputed, both caches
 * keep equal content, `persistLater` is keyed and debounced, and the review
 * writer skips a payload identical to its previous write.
 */
export function createHistoryStatePublisher(context: Context) {
  const { selectedRef, activeSessionKey, publicationAuthority, cursor, archive, historyCache,
    latestTailCache, setMessageState, setCanLoadOlder, persistLater, persistHistoryReview } = context;
  return (sessionKey: string, action: SetStateAction<WorkspaceMessage[]>, side: 'latest' | 'older', ownsPublication: () => boolean, candidateCursor?: HistoryCursor | null) => {
    if (!publicationAuthority.current?.isActive) return;
    setMessageState((current) => {
      const publication = authorizedHistoryStatePublication(
        sessionKey,
        selectedRef.current,
        activeSessionKey.current,
        ownsPublication,
        current,
        action,
      );
      if (!publication.owned) return current;
      const next = publication.messages;
      cursor.current = reconcileHistoryCursor(candidateCursor === undefined ? cursor.current : candidateCursor, next, sessionKey);
      setCanLoadOlder(canPageOlder(cursor.current, archive.current));
      if (sameTranscriptPublication(current, next)) {
        if (side === 'older') persistHistoryReview(sessionKey, current);
        return current;
      }
      historyCache.current.store(sessionKey, next);
      if (side === 'latest') {
        latestTailCache.current.store(sessionKey, next);
        persistLater(sessionKey, next);
      } else persistHistoryReview(sessionKey, next);
      return next;
    }, sessionKey);
  };
}

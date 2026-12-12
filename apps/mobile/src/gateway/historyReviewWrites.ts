import { saveHistoryReviewCache } from '../storage/workspaceStore';

/**
 * The history owner's review payload writes. React may replay a state updater
 * that persists the review, which would repeat the same write. A payload
 * identical to the previous write for the same session is skipped. Any other
 * write, a clear or a failed write ends that, so storage always ends on the
 * newest payload.
 */
export class HistoryReviewWrites {
  private last: { sessionKey: string; payload: string } | null = null;

  save(sessionKey: string, payload: string | null) {
    if (payload !== null && this.last?.sessionKey === sessionKey && this.last.payload === payload) return;
    const write = payload === null ? null : { sessionKey, payload };
    this.last = write;
    void saveHistoryReviewCache(sessionKey, payload).catch(() => {
      if (write && this.last === write) this.last = null;
    });
  }
}

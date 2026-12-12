import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';
import { HistoryTraversalChanged } from './historyTransport';
import { presentationBoundedLatestHistory } from './presentationBoundedLatestHistory';
import { completedNativeHistoryContinuity } from './latestHistoryContinuity';

export type LatestHistoryReadInput = {
  client: OpenClawClient;
  sessionKey: string;
  workspacePath: string;
  owns: () => boolean;
  narration: WorkspaceMessage[];
  /** Rows that give a fetched page its projection context. */
  context: () => WorkspaceMessage[];
  /** The tail the continuity bridge tries to join, read after sizing. */
  retained: () => WorkspaceMessage[];
  projectionContext?: (() => WorkspaceMessage[]) | undefined;
  mode: 'refresh' | 'entry';
  origin: HistoryReadOrigin;
  /** Reads the newest page again, through the caller's own first-page path. */
  newestPage: () => Promise<Record<string, unknown>>;
};

const MOVED = Symbol('history moved');

async function unlessMoved<T>(read: Promise<T>): Promise<T | typeof MOVED> {
  try { return await read; } catch (error) {
    if (error instanceof HistoryTraversalChanged) return MOVED;
    throw error;
  }
}

/**
 * The single owner of a latest read whose transcript grows between its pages.
 *
 * A running thread can append while the lookback or the continuity bridge
 * waits for a page beyond the newest one. Offsets counted from the old tail no
 * longer prove contiguity, so those pages are discarded. That is not a failed
 * read and must never raise the retry notice. A refresh restarts once from the
 * newest page. Thread entry keeps its short wait and does not restart. When
 * the transcript is still moving, the verified newest window is published and
 * older paging keeps the omitted span reachable. That window is always the
 * newest offset-zero page this read fetched, including a smaller sizing page,
 * because older paging can never recover a row newer than the published one.
 *
 * Each invocation is bounded. One sizing pass reads at most 7 offset-zero
 * pages with 2 lookback pages each (21), and the bridge adds up to 6 for a
 * refresh or 2 for entry. A refresh makes two passes, one restart page and at
 * most 7 unpaged fallback pages, so 2 * 27 + 1 + 7 = 62 requests worst case.
 * Entry makes one pass and the fallback, 23 + 7 = 30.
 */
export async function readLatestHistoryWindow(input: LatestHistoryReadInput, firstPage: Record<string, unknown>) {
  // The newest offset-zero page fetched so far and the limit it was requested with.
  let newest = { payload: firstPage, limit: 80 };
  const bound = (payload: Record<string, unknown>, limit: number, paged: boolean) => presentationBoundedLatestHistory(input.client, input.sessionKey,
    payload, input.workspacePath, input.owns, input.narration, input.context, input.origin,
    { paged, limit, onNewestPage: (page, size) => { newest = { payload: page, limit: size }; } });
  const bridge = (bounded: NonNullable<Awaited<ReturnType<typeof bound>>>, newest: boolean) => completedNativeHistoryContinuity(
    input.client, input.sessionKey, bounded, input.retained(), input.workspacePath, input.owns, newest ? 'newest' : input.mode, input.projectionContext, input.origin);
  let payload = firstPage;
  for (let restarts = input.mode === 'refresh' ? 1 : 0; ; restarts -= 1) {
    const bounded = await unlessMoved(bound(payload, 80, true));
    if (bounded === null) return null;
    if (bounded !== MOVED) {
      const completed = await unlessMoved(bridge(bounded, false));
      if (completed !== MOVED) return completed;
      if (!restarts) return bridge(bounded, true);
    } else if (!restarts) {
      // Sizing may have fetched a smaller page after `payload`, holding newer rows.
      const window = await bound(newest.payload, newest.limit, false);
      return window && bridge(window, true);
    }
    if (!input.owns()) return null;
    payload = await input.newestPage();
    newest = { payload, limit: 80 };
    if (!input.owns()) return null;
  }
}

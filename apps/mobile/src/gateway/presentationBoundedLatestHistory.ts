import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { completedLatestHistoryPage } from './completedLatestHistoryPage';
import { MAX_VISIBLE_HISTORY_ROWS, transcriptPresentationRowCost } from './historyWindow';
import { withHistoryRunCompletions } from './historyRunCompletion';
import { mergeSharedNarration } from './sharedNarration';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';

/** Reject oversized candidates before consuming their raw-record cursor. */
export async function presentationBoundedLatestHistory(
  client: OpenClawClient, sessionKey: string, firstPayload: Record<string, unknown>,
  workspacePath: string, owns: () => boolean, narration: WorkspaceMessage[], retainedRows: WorkspaceMessage[] | (() => WorkspaceMessage[]) = [],
  origin: HistoryReadOrigin = 'latest',
  sizing: {
    /** False reads no page beyond the newest, so a moving transcript cannot interrupt it. */
    paged?: boolean;
    /** The record limit `firstPayload` was requested with. */
    limit?: number;
    /** Sees every offset-zero page this sizing fetches, newest last. */
    onNewestPage?: (payload: Record<string, unknown>, limit: number) => void;
  } = {},
) {
  const { paged = true, limit: firstLimit = 80, onNewestPage } = sizing;
  let payload = firstPayload;
  const fits = (messages: WorkspaceMessage[]) => withHistoryRunCompletions(messages)
    .reduce((cost, message) => cost + transcriptPresentationRowCost(message), 0) <= MAX_VISIBLE_HISTORY_ROWS;
  // Sizing merges the rows it then returns, unless earlier context joined them.
  let last: { rows: WorkspaceMessage[]; merged: WorkspaceMessage[] } | undefined;
  const merge = (rows: WorkspaceMessage[]) => (last?.rows === rows ? last : last = { rows, merged: mergeSharedNarration(rows, narration) }).merged;
  // The caller's first request is usually 80. At most seven candidate sizes; one
  // raw record is indivisible. Lookback remains non-consuming for older traversal.
  for (let limit = firstLimit; ; limit = Math.max(1, Math.floor(limit / 2))) {
    if (!owns()) return null;
    if (limit !== firstLimit) {
      payload = await client.history(sessionKey, limit, 0, origin);
      onNewestPage?.(payload, limit);
    }
    if (!owns()) return null;
    const completed = await completedLatestHistoryPage(client, sessionKey, payload, workspacePath, owns,
      messages => paged && (limit === 1 || fits(merge(messages))), retainedRows, origin);
    if (!completed) return null;
    const { firstPage, foundPrompt, ...page } = completed;
    const messages = merge(page.messages);
    if (limit === 1 || fits(messages)) return { ...page, messages };
    // Context that never reached the prompt needs no room. Keep the newest page
    // rather than shrink toward one record and lose the answer it holds.
    const alone = merge(firstPage.messages);
    if (!foundPrompt && fits(alone)) return { ...page, messages: alone, cursor: firstPage.cursor };
  }
}

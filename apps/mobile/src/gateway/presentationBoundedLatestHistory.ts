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
) {
  let payload = firstPayload;
  const fits = (messages: WorkspaceMessage[]) => withHistoryRunCompletions(messages)
    .reduce((cost, message) => cost + transcriptPresentationRowCost(message), 0) <= MAX_VISIBLE_HISTORY_ROWS;
  // The caller's first request is 80. At most seven candidate sizes; one raw
  // record is indivisible. Lookback remains non-consuming for older traversal.
  for (let limit = 80; ; limit = Math.max(1, Math.floor(limit / 2))) {
    if (!owns()) return null;
    if (limit !== 80) payload = await client.history(sessionKey, limit, 0, origin);
    if (!owns()) return null;
    const completed = await completedLatestHistoryPage(client, sessionKey, payload, workspacePath, owns,
      messages => limit === 1 || fits(mergeSharedNarration(messages, narration)), retainedRows, origin);
    if (!completed) return null;
    const { firstPage, foundPrompt, ...page } = completed;
    const messages = mergeSharedNarration(page.messages, narration);
    if (limit === 1 || fits(messages)) return { ...page, messages };
    // Context that never reached the prompt needs no room. Keep the newest page
    // rather than shrink toward one record and lose the answer it holds.
    const alone = mergeSharedNarration(firstPage.messages, narration);
    if (!foundPrompt && fits(alone)) return { ...page, messages: alone, cursor: firstPage.cursor };
  }
}

import { recordHistoryTransport } from './historyTransport';
import { coalesceTranscriptIdentities } from './transcriptIdentityWall';
import { historyCursorFromPayload } from './historyPagination';
import { historyPageCompletesRun, runMissingCanonicalPrompt } from './historyTurnCompleteness';
import type { OpenClawClient } from './OpenClawClient';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { newestPageMessages } from './newestPageMessages';
import { completePendingInputSnapshot } from './pendingInputSnapshot';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';

export async function completedLatestHistoryPage(
  client: OpenClawClient,
  sessionKey: string,
  firstPayload: Record<string, unknown>,
  workspacePath: string,
  isCurrent: () => boolean,
  shouldLoadPromptContext: (messages: WorkspaceMessage[]) => boolean = () => true,
  retainedRows: WorkspaceMessage[] | (() => WorkspaceMessage[]) = [],
  origin: HistoryReadOrigin = 'latest',
) {
  if (!isCurrent()) return null;
  const context = () => typeof retainedRows === 'function' ? retainedRows() : retainedRows;
  let page = firstPayload;
  let publicCursor = historyCursorFromPayload(page, sessionKey);
  let lookbackCursor = publicCursor;
  let messages = client.decorateMessages(newestPageMessages(page, workspacePath, context()), sessionKey);
  publicCursor = recordHistoryTransport(publicCursor, 0, messages, page);
  const firstPage = { messages, cursor: publicCursor };
  let foundPrompt = false;
  const pendingInputSnapshot = completePendingInputSnapshot(page, messages, sessionKey);
  let lookbackProblem = '';
  const missingRunId = runMissingCanonicalPrompt(messages);
  // The sizing owner can reject this raw candidate before optional network
  // reads. Reuse this projection, and leave final combined admission to it.
  if (!missingRunId || !shouldLoadPromptContext(messages)) return { messages, cursor: publicCursor, lookbackProblem, pendingInputSnapshot, firstPage, foundPrompt };
  for (let attempt = 0; attempt < 2 && lookbackCursor.hasMore && lookbackCursor.nextOffset !== null; attempt += 1) {
    const requestedOffset = lookbackCursor.nextOffset;
    try {
      page = await client.history(sessionKey, 80, requestedOffset, origin);
    } catch (error) {
      if (!isCurrent()) return null;
      // The required latest page already succeeded. Keep its rows (and any
      // completed lookback), while the existing latest-history retry can
      // attempt prompt context again. Projection errors still propagate.
      lookbackProblem = `earlier prompt context: ${error instanceof Error ? error.message : 'history request failed'}`;
      break;
    }
    if (!isCurrent()) return null;
    lookbackCursor = historyCursorFromPayload(page, sessionKey);
    const older = client.decorateMessages(messagesFromPayload(page, workspacePath, [...context(), ...messages]), sessionKey);
    const recorded = recordHistoryTransport(lookbackCursor, requestedOffset, older, page, publicCursor);
    publicCursor = { ...publicCursor, transport: recorded.transport };
    messages = coalesceTranscriptIdentities([...older, ...messages]);
    if (historyPageCompletesRun(older, missingRunId)) { foundPrompt = true; break; }
  }
  // Lookback rows make the newest run self-contained for publication, but
  // they do not consume pages from the reader's older-history traversal. The
  // bounded presentation window may omit some lookback rows; advancing the
  // public cursor here would then make that omitted page unreachable.
  return { messages, cursor: publicCursor, lookbackProblem, pendingInputSnapshot, firstPage, foundPrompt };
}

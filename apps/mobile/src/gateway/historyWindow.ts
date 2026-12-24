import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { mergeLatestHistory, mergeOlderHistory } from './historyPagination';
import { withHistoryRunCompletions } from './historyRunCompletion';
import { oversizedConversationMessage } from '../transcript/transcriptRowBudget';
import { coalesceTranscriptIdentities } from './transcriptIdentityWall';
import { historyMessageBytes, OLDER_REVIEW_BYTE_LIMIT } from './historyWindowBudget';
import { reconcileHistoryOmissions, withHistoryOmission, withoutDanglingOmission, withoutOmission } from './historyOmission';
import type { PendingInputSnapshotReconciliation } from './pendingInputSnapshot';

export const MAX_VISIBLE_HISTORY_ROWS = 480;

export function latestHistoryWindow(latest: WorkspaceMessage[], current: WorkspaceMessage[], sessionKey: string, limit = MAX_VISIBLE_HISTORY_ROWS, pendingInputs?: PendingInputSnapshotReconciliation) {
  const merged = reconcileHistoryOmissions(latest, current, withHistoryRunCompletions(mergeLatestHistory(latest, current, sessionKey, pendingInputs), current));
  return boundedPresentationWindow(merged, 'latest', limit);
}

export function olderHistoryWindow(older: WorkspaceMessage[], current: WorkspaceMessage[], sessionKey: string, limit = MAX_VISIBLE_HISTORY_ROWS, retainThroughID?: string) {
  const merged = reconcileHistoryOmissions(older, current, withHistoryRunCompletions(mergeOlderHistory(older, current, sessionKey), current));
  const bounded = boundedPresentationWindow(merged, 'older', limit);
  const boundary = retainThroughID ? merged.findIndex(row => row.id === retainThroughID) : -1;
  // A transport page is sized before admission. Its last indivisible raw
  // record may exceed the soft budget, but cannot erase the reviewed boundary.
  return boundary >= bounded.length ? merged.slice(0, boundary + 1) : bounded;
}

export function latestPresentationWindow(messages: WorkspaceMessage[], limit = MAX_VISIBLE_HISTORY_ROWS) {
  return boundedPresentationWindow(messages, 'latest', limit);
}

// Live updates normally replace just one row. Keep derived text costs only
// while the owning row survives, never the transcript or a session lookup.
const textCosts = new WeakMap<WorkspaceMessage, Pick<WorkspaceMessage, 'role' | 'text'> & { rows: number }>();

export function transcriptPresentationRowCost(message: WorkspaceMessage) {
  const mediaRows = message.attachments?.length ? Math.ceil(message.attachments.length / 3) * 6 : 0;
  const cached = textCosts.get(message);
  if (cached && cached.role === message.role && cached.text === message.text) return cached.rows + mediaRows;
  const machineFolded = message.role === 'tool' || oversizedConversationMessage(message) || (!['user', 'assistant', 'narration'].includes(message.role) && message.text.length > 1200);
  const textRows = machineFolded ? 1 : Math.max(1, message.text.split('\n').filter((line) => line.trim()).length);
  textCosts.set(message, { role: message.role, text: message.text, rows: textRows });
  return textRows + mediaRows;
}

function boundedPresentationWindow(messages: WorkspaceMessage[], side: 'latest' | 'older', limit: number) {
  messages = coalesceTranscriptIdentities(messages);
  if (messages.length < 2) return messages;
  if (side === 'latest') return boundedLatestPresentationWindow(messages, limit);
  const ordered = messages;
  const retained: WorkspaceMessage[] = [];
  let rows = 0;
  let bytes = 0;
  for (const message of ordered) {
    const cost = transcriptPresentationRowCost(message);
    const messageBytes = historyMessageBytes(message);
    if (retained.length && (rows + cost > limit || bytes + messageBytes > OLDER_REVIEW_BYTE_LIMIT)) break;
    retained.push(message); rows += cost; bytes += messageBytes;
  }
  return retained;
}

function boundedLatestPresentationWindow(messages: WorkspaceMessage[], limit: number) {
  let start = messages.length;
  let rows = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const cost = transcriptPresentationRowCost(messages[index]!);
    if (start < messages.length && rows + cost > limit) break;
    start = index;
    rows += cost;
  }
  if (start <= 0) return messages.slice(start);
  if (messages[start]?.role === 'user' || messages[start]?.role === 'boundary') return withoutDanglingOmission(messages.slice(start));

  // A complete newer turn is a stronger window boundary than a disconnected
  // fragment of its predecessor, without spending additional row budget.
  const fullTurn = messages.findIndex((message, index) => index > start && (message.role === 'user' || message.role === 'boundary'));
  if (fullTurn >= 0) {
    // A message sent during a long task begins a turn of one row, and cutting
    // there would clear the task from the screen. Until the newer rows fill a
    // useful share, keep the newest consecutive rows. They begin no earlier
    // than the last gap, so none is left to mark.
    const from = Math.max(start, messages.findLastIndex(message => message.historyOmission));
    const newer = messages.slice(fullTurn).reduce((cost, message) => cost + transcriptPresentationRowCost(message), 0);
    return from <= fullTurn && newer < limit / 4 && !crossesConversations(messages, from)
      ? messages.slice(from).map(withoutOmission) : withoutDanglingOmission(messages.slice(fullTurn));
  }
  const promptIndex = precedingUserTurnBoundary(messages, start);
  if (promptIndex < 0) return withHistoryOmission(messages.slice(start));
  const prompt = messages[promptIndex]!;
  const promptCost = transcriptPresentationRowCost(prompt);
  // Keep the accepted turn boundary and discard the oldest detail inside that
  // turn. A single newest message remains even when two individually legal
  // conversation blocks exceed the soft presentation budget together.
  while (start < messages.length - 1 && rows + promptCost > limit) {
    rows -= transcriptPresentationRowCost(messages[start]!);
    start += 1;
  }
  return withHistoryOmission([prompt, ...messages.slice(start)], prompt.id);
}

/** Whether a reset or a second generation lies in the rows from `from`. Live
 * rows name no generation, so the nearest earlier row of the same conversation
 * speaks for them. Compaction continues the same conversation. */
function crossesConversations(messages: WorkspaceMessage[], from: number) {
  const resets = (message: WorkspaceMessage) => message.role === 'boundary' && message.text !== '--- compaction ---';
  const earlier = messages[from]?.transcriptSessionId ? undefined
    : messages.slice(0, from).findLast(message => message.transcriptSessionId || resets(message));
  const rows = earlier && !resets(earlier) ? [earlier, ...messages.slice(from)] : messages.slice(from);
  return rows.some(resets) || new Set(rows.flatMap(message => message.transcriptSessionId ?? [])).size > 1;
}

function precedingUserTurnBoundary(messages: WorkspaceMessage[], start: number) {
  for (let index = start - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'boundary') return -1;
    if (messages[index]?.role === 'user') return index;
  }
  return -1;
}

import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { embeddedTimestampMilliseconds } from './liveAssistantHistoryPlacement';
import { firstSavedRow } from './historyTransport';
import { savedToolResultIndex } from './savedToolResults';
import { transcriptPublicationIdentity } from './transcriptIdentityWall';

/**
 * Joins an older page to the rows on screen. The page ends where the first
 * saved row begins, but a long task can keep its live rows above that row. A
 * live tool row gives way to its saved result, a finished live reply to the
 * same text saved for the same run, and the page goes among the other live
 * rows by time.
 */
export function olderRowsAmongLive(older: WorkspaceMessage[], current: WorkspaceMessage[], sessionKey: string) {
  const saved = savedToolResultIndex(older);
  const edge = firstSavedRow(current, sessionKey, true);
  const promptId = current.find(row => row.historyOmission)?.historyOmission?.promptMessageId;
  const replies = older.filter(row => row.role === 'assistant' && row.runId);
  const rows = current.filter(row => !saved.settles(row) && !(row.source === 'live' && row.role === 'assistant' && row.state === 'complete'
    && replies.some(reply => reply.runId === row.runId && reply.text.trim() === row.text.trim() && sameKnownGeneration(reply, row))));
  const above = edge ? rows.slice(0, rows.indexOf(edge)) : rows;
  // An archived page belongs to an earlier conversation than everything on screen.
  const page = older.filter(row => !row.id.startsWith('archive:'));
  const result = older.filter(row => row.id.startsWith('archive:'));
  const limits = above.map(gatewayTime);
  // A local prompt, a command notice or a reset has the device's clock, and some rows have no
  // time. They stay with the timed row they precede.
  for (let index = limits.length - 2; index >= 0; index -= 1) limits[index] ??= limits[index + 1] ?? null;
  let next = 0;
  above.forEach((row, index) => {
    const end = row.id === promptId ? rowsBeforePrompt(page, row) : rowsUntil(page, next, limits[index] ?? Infinity);
    while (next < end) result.push(page[next++]!);
    result.push(row);
  });
  return [...result, ...page.slice(next), ...rows.slice(above.length)];
}

function gatewayTime(row: WorkspaceMessage) {
  return row.source === 'local' || row.role === 'boundary' || row.role === 'command' && row.id.startsWith('command-') ? null : embeddedTimestampMilliseconds(row.timestamp);
}

function rowsUntil(page: WorkspaceMessage[], from: number, limit: number) {
  const later = page.findIndex((row, index) => index >= from && (embeddedTimestampMilliseconds(row.timestamp) ?? -Infinity) > limit);
  return later < 0 ? page.length : later;
}

/** Rows come back from the newest on, so a page belongs below the prompt of the
 * task on screen until one holds that prompt or ends before it was sent. */
function rowsBeforePrompt(page: WorkspaceMessage[], prompt: WorkspaceMessage) {
  const identity = transcriptPublicationIdentity(prompt);
  const at = page.findIndex(row => row.id === prompt.id || transcriptPublicationIdentity(row) === identity);
  if (at >= 0) return at;
  if (prompt.runId && page.some(row => row.runId === prompt.runId && sameKnownGeneration(row, prompt))) return 0;
  const sent = embeddedTimestampMilliseconds(prompt.timestamp);
  const last = page.map(row => embeddedTimestampMilliseconds(row.timestamp)).findLast(time => time !== null) ?? null;
  return sent !== null && last !== null && last < sent ? page.length : 0;
}

/** A page can hold the end of a run whose earlier rows are still live. Those go
 * above the tools, progress and steering of the same run that came after them. */
export function aboveLaterSavedTools(rows: WorkspaceMessage[], index: number, message: WorkspaceMessage) {
  const time = message.role === 'tool' ? embeddedTimestampMilliseconds(message.timestamp) : null;
  while (time !== null && index > 0) {
    const row = rows[index - 1]!;
    const detail = row.role === 'tool' && row.source === 'history' || row.role === 'narration';
    const sameRun = row.runId ? row.runId === message.runId : detail;
    const placed = (detail || row.role === 'user') && sameRun && sameKnownGeneration(row, message) ? embeddedTimestampMilliseconds(row.timestamp) : null;
    if (placed === null || placed <= time) break;
    index -= 1;
  }
  return index;
}

function sameKnownGeneration(left: WorkspaceMessage, right: WorkspaceMessage) {
  return !left.transcriptSessionId || !right.transcriptSessionId || left.transcriptSessionId === right.transcriptSessionId;
}

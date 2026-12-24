import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { transcriptPublicationIdentity } from './transcriptIdentityWall';

/** A decoration of real retained identities, never a fabricated message. */
export function withHistoryOmission(rows: WorkspaceMessage[], promptMessageId?: string): WorkspaceMessage[] {
  const index = promptMessageId ? 1 : 0;
  const tail = rows[index];
  if (!tail) return rows;
  return rows.map((row, at) => at === index ? { ...row, historyOmission: {
    ...(promptMessageId ? { promptMessageId } : {}), firstTailMessageId: tail.id,
  } } : withoutOmission(row));
}
export function withoutOmission(row: WorkspaceMessage): WorkspaceMessage {
  if (!row.historyOmission) return row;
  const { historyOmission: _omission, ...canonical } = row;
  return canonical;
}

/**
 * Places the mark again after a page joined the rows. Rows fill the gap from
 * below, so it always lies straight after the turn's prompt, or above the first
 * row while that prompt is unknown. A page is consecutive, so one that holds
 * the prompt closes the gap. The prompt can return under another id, and live
 * rows name no generation, so neither the id nor the marked row alone decides.
 */
export function reconcileHistoryOmissions(page: WorkspaceMessage[], current: WorkspaceMessage[], merged: WorkspaceMessage[]): WorkspaceMessage[] {
  const marked = current.find(row => row.historyOmission);
  const omission = marked?.historyOmission;
  if (!omission || !page.length || !merged.length) return merged;
  const clean = merged.map(withoutOmission);
  if (!omission.promptMessageId) {
    const known = new Set(current.map(row => row.id)); const incoming = new Set(page.map(row => row.id));
    const first = clean.findIndex(row => known.has(row.id));
    const above = first < 0 ? clean : clean.slice(0, first);
    return above.some(row => row.role === 'user' && incoming.has(row.id)) ? clean : withHistoryOmission(clean);
  }
  const prompt = current.find(row => row.id === omission.promptMessageId);
  if (!prompt) return clean;
  const generation = prompt.transcriptSessionId ?? marked.transcriptSessionId;
  const identity = transcriptPublicationIdentity(prompt);
  const isPrompt = (row: WorkspaceMessage) => (row.id === prompt.id || transcriptPublicationIdentity(row) === identity)
    && row.sessionKey === prompt.sessionKey && (!generation || !row.transcriptSessionId || row.transcriptSessionId === generation);
  const at = clean.findIndex(isPrompt);
  const next = clean[at + 1];
  if (at < 0 || !next || page.some(isPrompt)) return clean;
  return clean.map(row => row === next ? { ...row, historyOmission: { promptMessageId: clean[at]!.id, firstTailMessageId: row.id } } : row);
}

/** A cut can take the prompt and leave the mark on a row that now begins a whole turn. */
export function withoutDanglingOmission(rows: WorkspaceMessage[]): WorkspaceMessage[] {
  const prompt = rows.find(row => row.historyOmission)?.historyOmission?.promptMessageId;
  return prompt && rows.some(row => row.id === prompt) ? rows : rows.map(withoutOmission);
}

/** Only the exact retained tail can own a restored presentation descriptor. */
export function validatedHistoryOmission(value: unknown, messageId: string): WorkspaceMessage['historyOmission'] {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 512;
  if (row.firstTailMessageId !== messageId || !valid(row.firstTailMessageId)
    || row.promptMessageId !== undefined && (!valid(row.promptMessageId) || row.promptMessageId === messageId)) return undefined;
  return { firstTailMessageId: messageId, ...(valid(row.promptMessageId) ? { promptMessageId: row.promptMessageId } : {}) };
}

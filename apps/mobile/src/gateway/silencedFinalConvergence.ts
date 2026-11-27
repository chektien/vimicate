import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const squashed = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Only the ordinary live chat copy of a run, never an async question delivery. */
function silencedLiveChat(message: WorkspaceMessage) {
  return Boolean(message.controlSilenced) && message.role === 'assistant' && message.source === 'live'
    && Boolean(message.runId) && message.id === `live-chat-${message.runId}`
    && !message.asyncQuestion && !message.attachments?.length;
}

/**
 * A terminal reply that ended in a control sentinel chose silence. A CLI
 * runtime still sends the turn's earlier text blocks with it. When that text
 * only repeats narration this run published, live or saved, the reply adds
 * nothing, so its live copy is dropped. Saved history keeps no such final
 * either. Text that narration does not prove it covers stays visible.
 */
export function silencedFinalRepeatsNarration(message: WorkspaceMessage, rows: readonly WorkspaceMessage[]) {
  if (!silencedLiveChat(message)) return false;
  const text = squashed(message.text);
  if (!text) return false;
  const narration = rows.filter(row => row.role === 'narration' && row.runId === message.runId
    && row.sessionKey === message.sessionKey
    && (!row.transcriptSessionId || !message.transcriptSessionId || row.transcriptSessionId === message.transcriptSessionId))
    .map(row => squashed(row.text)).filter(Boolean);
  return narration.includes(text) || (narration.length > 1 && narration.join(' ') === text);
}

/** Narration can arrive after the final, live or through a history merge, so every merge re-proves coverage. */
export function withoutCoveredSilencedFinals(rows: WorkspaceMessage[]) {
  if (!rows.some(silencedLiveChat)) return rows;
  const kept = rows.filter(row => !silencedFinalRepeatsNarration(row, rows));
  return kept.length === rows.length ? rows : kept;
}

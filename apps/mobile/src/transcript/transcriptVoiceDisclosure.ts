import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { transcriptSourceLineCount } from './transcriptRowBudget';

/**
 * In a provider-owned Live Voice call the backing agent's answer and the voice
 * model's spoken rendition of it are both recorded. The answer stays an
 * ordinary reply. Adjacent marked speech sits under one collapsed "Voice
 * transcript" header, as in OpenClaw's own chat. The header is a display group
 * like a tool group, so it owns the fold, keeps its identity when a page
 * extends the run, and leaves each reply its own folds. Speech with no backing
 * answer is grouped the same way, never dropped.
 */

// Anything a reader must act on or open stays directly visible.
export function foldsIntoVoiceTranscript(message: WorkspaceMessage | undefined) {
  return message?.role === 'assistant' && message.voiceTranscript === true && !message.toolGroup
    && !message.attachments?.length && !message.omittedAttachments?.length && !message.approval
    && !message.question && !message.asyncQuestion && !message.recovery;
}

const BLANK_SPEECH = /^(?:\s|<br\s*\/?>|<!--[\s\S]*?-->)*$/i;

/** The header line for one run, or nothing when the run has no words to show. */
export function voiceTranscriptHeaderText(members: readonly WorkspaceMessage[]) {
  const spoken = members.filter((member) => !BLANK_SPEECH.test(member.text));
  if (!spoken.length) return undefined;
  const lineCount = spoken.reduce((count, member) => count + transcriptSourceLineCount(member.text), 0);
  const replies = spoken.length > 1 ? ` · ${spoken.length} replies` : '';
  return `Voice transcript${replies} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
}

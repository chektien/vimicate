import type { TranscriptFoldTarget } from './transcriptFoldCommand';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import { transcriptRenderIndexForSourceRow } from './transcriptVisibleRows';

/**
 * The open group whose header closes a line that has no fold of its own. A
 * member with its own fold closes itself first, and a group header answers for
 * itself through its own fold, so both return nothing here.
 */
export function transcriptEnclosingGroupFold(rows: readonly TranscriptRenderRow[], sourceRow: number): TranscriptFoldTarget | null {
  const row = rows[transcriptRenderIndexForSourceRow(rows as TranscriptRenderRow[], sourceRow)];
  if (!row || row.fold || row.message.toolGroup) return null;
  if (rows.some((candidate) => candidate.messageIndex === row.messageIndex && candidate.firstInMessage && candidate.fold && !candidate.foldKey)) return null;
  const header = rows.find((candidate) => candidate.message.toolGroup && candidate.fold?.expanded
    && row.messageIndex > candidate.messageIndex && row.messageIndex <= candidate.messageIndex + candidate.message.toolGroup.count);
  return header ? { messageId: header.message.id, messageIndex: header.messageIndex, sourceRow: header.sourceRow, expanded: true } : null;
}

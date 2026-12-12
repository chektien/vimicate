import type { OmittedAttachment } from '../workspace/contentText';

const NAMED_PER_REASON = 8;

/** One muted line per reason, naming the files the runtime could not attach. */
export function omittedAttachmentNote(omitted: readonly OmittedAttachment[] | undefined) {
  if (!omitted?.length) return '';
  const byReason = new Map<string, string[]>();
  for (const entry of omitted) byReason.set(entry.reason, [...(byReason.get(entry.reason) ?? []), entry.label]);
  return [...byReason].map(([reason, labels]) => {
    const named = labels.slice(0, NAMED_PER_REASON).join(', ');
    const more = labels.length > NAMED_PER_REASON ? ` and ${labels.length - NAMED_PER_REASON} more` : '';
    return `not shown · ${reason}: ${named}${more}`;
  }).join('\n');
}

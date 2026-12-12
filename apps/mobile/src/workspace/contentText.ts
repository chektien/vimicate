import { startsAssistantProtocolLine } from '../gateway/assistantProtocolProjection';
import { toolContentPartKind } from '../tooling/toolActivity';
import { mediaDirectiveLines } from './mediaDirectiveLines';
import { isReasoningContent } from './reasoningContent';
import { isRecord, stringAt } from './workspacePayloadFields';

/**
 * How a message's text parts are joined. `lines` puts each part on its own
 * line, as user, tool and system records expect. `inline` is for assistant
 * prose, where adjacent text parts are one continuous text that a runtime
 * split around an inline attachment or citation. A tool or reasoning part
 * between two text parts still breaks the line, and so does a part that opens
 * with a control sentinel or media directive, which only counts on its own line.
 */
export type ContentTextJoin = 'lines' | 'inline';

/** A file the runtime meant to attach but could not, named so the reader sees what is missing. */
export type OmittedAttachment = { label: string; reason: string };

const OMITTED_ATTACHMENT_LIMIT = 64;

export function contentText(value: unknown, join: ContentTextJoin): string {
  if (typeof value === 'string') return withoutConsumedMediaMarkers(value);
  if (Array.isArray(value)) return joinedParts(value, join);
  if (isRecord(value)) return isReasoningContent(value) ? '' : contentText(value.text ?? value.content ?? value.message ?? value.result ?? value.output, join);
  return '';
}

/** `attachment_error` parts in one message's content, deduplicated and bounded. */
export function omittedAttachments(value: unknown): OmittedAttachment[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>(); const omitted: OmittedAttachment[] = [];
  for (const part of value) {
    if (!isRecord(part) || stringAt(part, ['type']).toLowerCase() !== 'attachment_error' || !isRecord(part.attachment)) continue;
    const label = stringAt(part.attachment, ['label', 'fileName', 'filename']).trim().slice(0, 200);
    const code = stringAt(part.attachment, ['code']).trim().toLowerCase();
    if (!label) continue;
    const reason = code && /^[a-z0-9-]{1,40}$/.test(code) ? code.replace(/-/g, ' ') : 'unavailable';
    const identity = `${reason}\u0000${label}`;
    if (seen.has(identity)) continue;
    seen.add(identity); omitted.push({ label, reason });
    if (omitted.length >= OMITTED_ATTACHMENT_LIMIT) break;
  }
  return omitted;
}

function joinedParts(parts: unknown[], join: ContentTextJoin) {
  let text = ''; let broken = false;
  for (const part of parts) {
    const kind = partKind(part);
    if (kind === 'barrier') { broken = true; continue; }
    if (kind === 'transparent') continue;
    const next = contentText(isRecord(part) ? part.text ?? part.content : part, join);
    if (!next) continue;
    text = !text ? next : text + (join === 'lines' || broken || startsAssistantProtocolLine(next) ? '\n' : inlineSeparator(text, next)) + next;
    broken = false;
  }
  return text;
}

function partKind(part: unknown): 'text' | 'barrier' | 'transparent' {
  if (!isRecord(part)) return 'text';
  // A tool part is machine evidence with its own transcript row. Nothing it
  // carries belongs to the prose a reader scans for the answer.
  if (toolContentPartKind(part) || isReasoningContent(part)) return 'barrier';
  const type = stringAt(part, ['type']).toLowerCase();
  return type.includes('image') || type.includes('media') || type.startsWith('attachment') ? 'transparent' : 'text';
}

/** The space a removed inline item leaves, unless either side already carries it or punctuation follows. */
function inlineSeparator(before: string, after: string) {
  return /\s$/.test(before) || /^\s/.test(after) || /^[.,;:!?)\]}%…]/.test(after) || /[([{/]$/.test(before) ? '' : ' ';
}

function withoutConsumedMediaMarkers(text: string) {
  const directives = mediaDirectiveLines(text);
  if (!directives.size) return text;
  return text.split('\n').flatMap((line, index) => !directives.has(index) ? [line]
    : directives.get(index) ? [] : ['image unavailable']).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** Restores a cached note list, keeping only well-formed entries within the same bound. */
export function parsedOmittedAttachments(value: unknown): OmittedAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => isRecord(entry) && typeof entry.label === 'string' && typeof entry.reason === 'string'
    && entry.label && entry.label.length <= 200 && /^[a-z0-9 ]{1,40}$/.test(entry.reason) ? [{ label: entry.label, reason: entry.reason }] : [])
    .slice(0, OMITTED_ATTACHMENT_LIMIT);
}

export function sameOmittedAttachments(left: OmittedAttachment[] | undefined, right: OmittedAttachment[] | undefined) {
  if (left === right) return true;
  if ((left?.length ?? 0) !== (right?.length ?? 0)) return false;
  return (left ?? []).every((entry, index) => entry.label === right?.[index]?.label && entry.reason === right?.[index]?.reason);
}

/** The message field for a live assistant row, absent when nothing was omitted. */
export function omittedField(value: unknown): { omittedAttachments?: OmittedAttachment[] } {
  const omitted = omittedAttachments(value);
  return omitted.length ? { omittedAttachments: omitted } : {};
}

import { isRecord } from './workspacePayloadFields';

/** OpenClaw's internal reasoning kinds, in either spelling. */
const REASONING_KINDS = new Set(['thinking', 'reasoning', 'redactedthinking']);

/**
 * A model's private reasoning. Whatever fields it carries (`thinking`, `text`,
 * `content`, a summary, media), none of it is the answer a reader asked for.
 */
export function isReasoningContent(value: Record<string, unknown>) {
  return typeof value.type === 'string' && REASONING_KINDS.has(value.type.toLowerCase().replace(/[^a-z]/g, ''));
}

/**
 * OpenClaw also reads an assistant record's own `text` as its reply. Content
 * that holds reasoning and nothing else cannot replace that answer. Any prose,
 * tool part or media in the content keeps the content, so nothing is repeated.
 */
export function answerContent(record: Record<string, unknown>, content: unknown) {
  const assistant = record.role === undefined || record.role === 'assistant';
  return assistant && typeof record.text === 'string' && record.text.trim() && holdsOnlyReasoning(content) ? record.text : content;
}

function holdsOnlyReasoning(content: unknown): boolean {
  if (!Array.isArray(content)) return isRecord(content) && isReasoningContent(content);
  const parts = content.filter(part => !blankText(part));
  return parts.length > 0 && parts.every(part => isRecord(part) && isReasoningContent(part));
}

function blankText(part: unknown) {
  return isRecord(part) && part.type === 'text' && typeof part.text === 'string' && !part.text.trim();
}

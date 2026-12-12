import type { WorkspaceAttachment } from '../workspace/workspaceTypes';

const SILENT_ASSISTANT_SENTINELS = ['NO_REPLY', 'HEARTBEAT_OK'] as const;
const GENERIC_STREAMING_STATUS = new Set(['working', 'wrapping up', 'waiting for response']);
const TOKEN = `(?:\\*\\*)?(?:${SILENT_ASSISTANT_SENTINELS.join('|')})(?:\\*\\*)?`;
// Every sentinel line starts with at most three spaces and no tab, because a
// tab or four spaces of indentation makes the line Markdown code.
const SENTINEL_LINE = new RegExp(`^ {0,3}${TOKEN}(?:[ \\t]+${TOKEN})*[ \\t]*$`, 'i');
const FRAGMENT_LINE = /^ {0,3}(?:\*\*)?([A-Za-z_]+)$/;
const BLANK_LINE = /^[ \t]*$/;
const PLAIN_LEADING = /^ {0,3}\S/;

/** Line start offsets, so slices keep the original CRLF or LF endings. */
function lineStarts(text: string) {
  const starts = [0];
  for (let index = text.indexOf('\n'); index >= 0; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return starts;
}

function lineAt(text: string, starts: number[], index: number) {
  return text.slice(starts[index], index + 1 < starts.length ? starts[index + 1]! - 1 : text.length).replace(/\r$/, '');
}

/** CommonMark fences: a backtick opener's info has no backtick, and a closer uses the same character, at least as long, with nothing after it. */
function insideOpenFence(text: string) {
  let open: { char: string; length: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    const marker = fence[1]!;
    const rest = fence[2]!;
    if (!open) {
      if (marker[0] === '`' && rest.includes('`')) continue;
      open = { char: marker[0]!, length: marker.length };
    } else if (marker[0] === open.char && marker.length >= open.length && BLANK_LINE.test(rest)) open = null;
  }
  return open !== null;
}

/**
 * Splits off trailing sentinel lines a runtime appended to authored text, as
 * when a CLI joins a turn's text blocks. A sentinel ending a sentence, an
 * indented code line, or a line inside an open code fence stays authored.
 */
function splitTrailingSentinels(text: string) {
  const starts = lineStarts(text);
  let end = starts.length;
  let sentinel = false;
  while (end > 0) {
    const line = lineAt(text, starts, end - 1);
    if (SENTINEL_LINE.test(line)) sentinel = true;
    else if (!BLANK_LINE.test(line)) break;
    end -= 1;
  }
  if (!sentinel) return null;
  const authored = text.slice(0, starts[end] ?? text.length).trimEnd();
  return authored && insideOpenFence(authored) ? null : authored;
}

/** Holds back a final line that may still grow into a sentinel while content streams. */
function withoutTrailingSentinelFragment(text: string) {
  const starts = lineStarts(text);
  if (starts.length < 2) return text;
  const fragment = FRAGMENT_LINE.exec(lineAt(text, starts, starts.length - 1))?.[1]?.toUpperCase();
  if (!fragment || !SILENT_ASSISTANT_SENTINELS.some((sentinel) => sentinel.startsWith(fragment))) return text;
  const authored = text.slice(0, starts[starts.length - 1]).trimEnd();
  return insideOpenFence(authored) ? text : authored;
}

/** A part that opens with a control sentinel or media directive, which only counts on a line of its own. */
export function startsAssistantProtocolLine(text: string) {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  return SENTINEL_LINE.test(first) || /^ {0,3}MEDIA:/i.test(first);
}

export function assistantProtocolTextIsSilent(text: string) {
  return splitTrailingSentinels(text) === '';
}

export type AssistantProtocolProjection = {
  text: string;
  attachments: WorkspaceAttachment[];
  deferred: boolean;
  /** The terminal text ended with a control sentinel, so the run chose silence. */
  controlSilenced?: true;
};

/**
 * Projects OpenClaw's assistant protocol tokens at the Gateway ingress edge.
 * Sentinel-only text is silent, and sentinel lines appended to authored text
 * are removed. While cumulative content streams, a possible sentinel prefix is
 * held until it completes or becomes authored prose. Media remains independent
 * content even when its accompanying text is a sentinel.
 */
export function projectAssistantProtocolContent(
  text: string,
  attachments: WorkspaceAttachment[],
  terminal: boolean,
): AssistantProtocolProjection {
  const normalized = text.trim();
  const firstLine = text.split(/\r?\n/).find((line) => !BLANK_LINE.test(line)) ?? '';
  const exactSentinel = assistantProtocolTextIsSilent(text);
  const incompleteSentinel = !terminal
    && Boolean(normalized) && PLAIN_LEADING.test(firstLine)
    && SILENT_ASSISTANT_SENTINELS.some((sentinel) => sentinel.startsWith(normalized));
  const genericStreamingStatus = !terminal && GENERIC_STREAMING_STATUS.has(normalized.toLocaleLowerCase());
  const bareDeliveryIdentifier = terminal && /^\d{12,32}$/.test(normalized);

  if (exactSentinel || incompleteSentinel || genericStreamingStatus || bareDeliveryIdentifier) {
    return { text: '', attachments, deferred: (incompleteSentinel || genericStreamingStatus) && !attachments.length };
  }
  const visible = terminal ? text : withoutTrailingSentinelFragment(text);
  const authored = splitTrailingSentinels(visible);
  if (authored === null) return { text: visible, attachments, deferred: false };
  return { text: authored, attachments, deferred: false, ...(terminal ? { controlSilenced: true as const } : {}) };
}

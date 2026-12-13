import { conciseToolSummary, type ToolActivity } from '../tooling/toolActivity';

/**
 * A runtime tool summary that the Gateway published as live assistant text.
 *
 * A prompt sent while an ACP (acpx) run is active cannot be injected, so the
 * Gateway queues it as a follow-up turn. For a queued follow-up on webchat,
 * OpenClaw's chat.send late-reply owner publishes every progress payload with
 * `broadcastChatDelta`. That frame is a `chat` delta whose whole text replaces
 * the run's buffer (`replace: true`, `deltaText` equal to the message text),
 * and its projected message carries no `timestamp`. Ordinary assistant deltas,
 * projected from agent events, always carry their timestamp.
 *
 * acpx `createToolCallEvent` reports each tool call to that path as
 * `<title> (<status>): <detail>`, or `<title> (<status>)` with nothing after it
 * when the call has no detail. Antigravity titles a shell call with its whole
 * command, which can span many lines, and the detail is the tool's output. So a
 * status ending a line marks the split only on the text's last line. Any
 * earlier line needs the `: <detail>` form, which keeps a command line that
 * merely ends in `(failed)` inside the title. The same chat frame also carries
 * slash-command blocks, so text with several lines ending in a status, such as
 * a job list, stays text. This owner recovers the tool summary as tool activity
 * so the run's tool trail never reaches the reader as prose. Anything else,
 * including authored text with a timestamp, stays assistant text.
 */
const STATUS = '(pending|in_progress|completed|failed)';
const DETAIL_LINE = new RegExp(`^(.*?) \\(${STATUS}\\): (.+)$`);
const BARE_STATUS_LINE = new RegExp(`^(.*?) \\(${STATUS}\\)$`);
const ENDS_WITH_STATUS = new RegExp(` \\(${STATUS}\\)$`);
const MAX_PROGRESS_CHARACTERS = 64_000;

/**
 * Set by `ChatStreamAccumulator` on a progress snapshot the parser cannot read,
 * once the same run has already shown an answer delta or a parsed tool summary.
 * Only then is an unread snapshot known to be tool output: before that, the same
 * shape also carries the queue notice and a slash command's reply block.
 */
export const UNREAD_TOOL_PROGRESS = 'vimicateUnreadToolProgress';

/**
 * The frame chat-broadcast `broadcastChatDelta` publishes: a whole replacing
 * snapshot whose message has a role and one text part and no timestamp. The
 * Gateway never counts it as sent assistant text, whatever it says.
 */
export function progressSnapshotText(payload: Record<string, unknown>): string | null {
  if (payload.state !== 'delta' || payload.replace !== true) return null;
  const text = typeof payload.deltaText === 'string' ? payload.deltaText : '';
  if (!text) return null;
  const message = record(payload.message);
  if ('timestamp' in message || message.role !== 'assistant' || messageText(message.content) !== text) return null;
  return text;
}

export function progressDeltaToolActivity(payload: Record<string, unknown>): ToolActivity | null {
  const text = progressSnapshotText(payload);
  if (!text || text.length > MAX_PROGRESS_CHARACTERS) return null;
  const lines = text.replace(/\s+$/, '').split('\n').map(line => line.replace(/\r$/, ''));
  const last = lines.length - 1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = DETAIL_LINE.exec(line)
      ?? (index === last && !lines.slice(0, last).some(earlier => ENDS_WITH_STATUS.test(earlier)) ? BARE_STATUS_LINE.exec(line) : null);
    if (match) return toolActivity(lines, index, match);
  }
  return null;
}

function toolActivity(lines: string[], index: number, match: RegExpExecArray): ToolActivity | null {
  const title = [...lines.slice(0, index), match[1] ?? ''].join('\n').trim();
  if (!title) return null;
  const status = match[2]!;
  const output = [match[3] ?? '', ...lines.slice(index + 1)].join('\n').trim();
  const finished = status === 'completed' || status === 'failed';
  return {
    kind: finished ? 'result' : 'call',
    name: 'tool',
    callId: `acp-${stableHash(title)}`,
    status: status === 'failed' ? 'failed' : finished ? 'ok' : 'running',
    summary: conciseToolSummary({ name: 'tool', phase: status === 'failed' ? 'error' : finished ? 'result' : 'start', argumentsValue: { command: title } }),
    detail: [title, output].filter(Boolean).join('\n'),
  };
}

function messageText(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content) || content.length !== 1) return null;
  const part = record(content[0]);
  return part.type === 'text' && typeof part.text === 'string' ? part.text : null;
}

/** One title keeps one row across its pending, running and finished updates. */
export function stableHash(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

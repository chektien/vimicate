import type { GatewayFrame } from './gatewayEvents';
import { progressDeltaToolActivity, progressSnapshotText, stableHash, UNREAD_TOOL_PROGRESS } from './progressToolDelta';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' ? value : '';
const MAX_RUNS = 64;

/**
 * Port of OpenClaw gateway-client mergeChatStreamMessage (2026.9.8). A frame
 * with `message` is a snapshot; a `deltaText` frame appends to the last text
 * block, or replaces it with `replace: true`; it needs a baseline otherwise.
 */
export function mergeChatStreamMessage(previous: unknown, payload: Record<string, unknown>): unknown {
  if (payload.message !== undefined) return payload.message;
  const delta = payload.deltaText;
  if (typeof delta !== 'string') return previous;
  const replace = payload.replace === true;
  if (!delta && !replace) return previous;
  if (!isRecord(previous) && !replace) return undefined;
  const message: Record<string, unknown> = isRecord(previous) ? previous : { role: 'assistant' };
  if (typeof message.content === 'string') return { ...message, content: replace ? delta : message.content + delta };
  const content = Array.isArray(message.content) ? [...message.content] : [];
  const isText = (block: unknown) => isRecord(block) && block.type === 'text';
  if (replace) return { ...message, content: [{ type: 'text', text: delta }, ...content.filter(block => !isText(block))] };
  const index = content.findLastIndex(isText);
  const block = content[index];
  if (isRecord(block) && isText(block)) content[index] = { ...block, text: `${typeof block.text === 'string' ? block.text : ''}${delta}` };
  else content.push({ type: 'text', text: delta });
  return { ...message, content };
}

const TERMINAL_STATES = ['final', 'complete', 'completed', 'error', 'failed', 'aborted'];
// Against 2026.12.7 only `aborted` carries the run buffer as its message. The
// other unsuccessful states are kept so a later runtime doing the same is covered.
const UNSUCCESSFUL_STATES = ['error', 'failed', 'aborted'];
const progressFingerprint = (text: string) => `${text.length}:${stableHash(text)}`;

/**
 * Since 2026.9.8 the Gateway sends a run's full chat `message` once and then
 * only `deltaText`. Restore the cumulative message on every chat frame so the
 * existing projection keeps working; without it the live row froze on the
 * first words ("Both of") until history caught up.
 */
export class ChatStreamAccumulator {
  private readonly messages = new Map<string, unknown>();
  private readonly progress = new Map<string, string>();
  /** Runs that have shown an answer delta or a parsed tool summary. */
  private readonly active = new Map<string, true>();

  normalize(frame: GatewayFrame): GatewayFrame {
    if (frame.event !== 'chat') return frame;
    const payload = record(frame.payload);
    const sessionKey = text(payload.sessionKey); const runId = text(payload.runId);
    if (!sessionKey || !runId) return frame;
    const key = `${sessionKey}\u0000${runId}`;
    const state = text(payload.state).toLowerCase();
    // A tool summary published as a progress delta is a whole snapshot of its
    // own. The Gateway does not count it as sent assistant text, so the next
    // `deltaText` still extends the assistant text sent before it.
    // Every snapshot of that shape stays out of the text baseline, parsed or
    // not, so an unrecognised tool summary can never become the answer that
    // later deltas extend.
    const progress = progressSnapshotText(payload);
    if (progress !== null) {
      this.rememberProgress(key, progress);
      if (progressDeltaToolActivity(payload)) { this.markActive(key); return frame; }
      return this.active.has(key) ? { ...frame, payload: { ...payload, [UNREAD_TOOL_PROGRESS]: true } } : frame;
    }
    if (state === 'delta' || state === 'streaming') this.markActive(key);
    if (TERMINAL_STATES.includes(state)) {
      const last = this.progress.get(key);
      this.progress.delete(key);
      this.active.delete(key);
      // A run that stops before any answer text can end on a terminal frame
      // that still carries the last progress snapshot. Only an unsuccessful
      // end is blanked: a final reply equal to a command block is a real reply.
      if (last !== undefined && UNSUCCESSFUL_STATES.includes(state)) {
        const reply = record(payload.message);
        const content = Array.isArray(reply.content) ? reply.content : [];
        const only = content.length === 1 ? record(content[0]) : {};
        if (only.type === 'text' && typeof only.text === 'string' && progressFingerprint(only.text) === last) {
          this.messages.delete(key);
          return { ...frame, payload: { ...payload, message: { ...reply, content: [] } } };
        }
      }
    }
    const merged = mergeChatStreamMessage(this.messages.get(key), payload);
    if (state === 'delta' || state === 'streaming') this.remember(key, merged);
    else if (TERMINAL_STATES.includes(state)) this.messages.delete(key);
    if (payload.message !== undefined || merged === undefined) return frame;
    return { ...frame, payload: { ...payload, message: merged } };
  }

  clear() { this.messages.clear(); this.progress.clear(); this.active.clear(); }

  private markActive(key: string) {
    this.active.delete(key);
    this.active.set(key, true);
    while (this.active.size > MAX_RUNS) this.active.delete(this.active.keys().next().value!);
  }

  private rememberProgress(key: string, text: string) {
    this.progress.delete(key);
    this.progress.set(key, progressFingerprint(text));
    while (this.progress.size > MAX_RUNS) this.progress.delete(this.progress.keys().next().value!);
  }

  private remember(key: string, message: unknown) {
    this.messages.delete(key);
    if (message === undefined) return;
    this.messages.set(key, message);
    while (this.messages.size > MAX_RUNS) this.messages.delete(this.messages.keys().next().value!);
  }
}

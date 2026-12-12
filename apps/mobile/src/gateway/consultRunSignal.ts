import { TALK_CONSULT_RUN } from './consultToolProgress';

/** A Live Voice consult run's start or terminal, scoped to the session it runs on. `recovered` marks an end read back from the Gateway after its frame was lost. */
export type ConsultRunSignal = { runId: string; sessionKey: string; kind: 'start' | 'end'; recovered?: true };

const TERMINAL_LIFECYCLE = new Set(['end', 'done', 'complete', 'completed', 'error', 'failed', 'abort', 'aborted', 'cancelled']);
const TERMINAL_CHAT = new Set(['final', 'complete', 'completed', 'error', 'failed', 'aborted']);
const MAX_KEY = 512;

const field = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= MAX_KEY ? value : '';
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/**
 * Reads only the run lifecycle of a consult a Live Voice call hands to its
 * thread (run ids `talk-realtime-(relay-)?consult-…`, OpenClaw 2026.11.11).
 * Its end is an `agent` lifecycle end, error or abort (as a phase or an
 * `aborted` flag) or a terminal `chat` state. Any other frame of that run (a
 * lifecycle start or progress, tool or assistant streams, chat deltas) is a
 * start. Other runs are null, and the run id is tested before anything else is read.
 */
export function consultRunSignal(frame: Record<string, unknown>): ConsultRunSignal | null {
  if (frame.type !== 'event' || (frame.event !== 'agent' && frame.event !== 'chat')) return null;
  const payload = record(frame.payload);
  const runId = field(payload.runId);
  if (!runId || !TALK_CONSULT_RUN.test(runId)) return null;
  const sessionKey = field(payload.sessionKey);
  if (!sessionKey) return null;
  // Any frame of a consult run that is not its terminal shows the run working. A device can miss the
  // lifecycle start (1 Dec iPhone and iPad calls saw consult ends but no starts), so tool, assistant
  // and chat delta frames also count as a start; a repeated start is idempotent downstream.
  if (frame.event === 'chat') return { runId, sessionKey, kind: TERMINAL_CHAT.has(String(payload.state)) ? 'end' : 'start' };
  if (payload.stream !== 'lifecycle') return { runId, sessionKey, kind: 'start' };
  const data = record(payload.data);
  return TERMINAL_LIFECYCLE.has(String(data.phase)) || data.aborted === true ? { runId, sessionKey, kind: 'end' } : { runId, sessionKey, kind: 'start' };
}

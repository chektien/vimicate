/** Work a Live Voice conversation hands to the thread's agent runs under this id. */
export const TALK_CONSULT_RUN = /^talk-realtime-(?:relay-)?consult-/u;

/**
 * A Live Voice consult runs on the embedded runtime, which reports tool
 * progress as `stream: "item"` frames with `kind: "tool"` (phase start, update,
 * end) rather than `stream: "tool"` frames. This maps such a frame onto the
 * tool-frame shape, so it projects onto the same `live-tool-<run>-<call>` row a
 * tool frame for that call would, and the two sources dedupe by identity. Only
 * consult runs are mapped; other runs keep their existing projection.
 */
export function consultToolFrameData(runId: string, stream: string, data: Record<string, unknown>): Record<string, unknown> | null {
  if (stream !== 'item' || data.kind !== 'tool' || !TALK_CONSULT_RUN.test(runId)) return null;
  const toolCallId = typeof data.toolCallId === 'string' && data.toolCallId.length <= 512 ? data.toolCallId : '';
  const phase = data.phase === 'start' || data.phase === 'update' ? data.phase : data.phase === 'end' ? 'result' : '';
  if (!toolCallId || !phase || typeof data.name !== 'string') return null;
  const failed = data.status === 'failed' || data.status === 'error';
  return { phase, name: data.name, toolCallId, ...(typeof data.meta === 'string' ? { meta: data.meta } : {}), ...(failed ? { isError: true } : {}),
    ...(typeof data.startedAt === 'number' && typeof data.endedAt === 'number' && data.endedAt >= data.startedAt ? { durationMs: data.endedAt - data.startedAt } : {}) };
}

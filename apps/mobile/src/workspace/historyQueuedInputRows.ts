import { arrayAt, stringAt, isRecord } from './workspacePayloadFields';
import { nativeTranscriptMetadata, transcriptSessionIdentity } from './transcriptMetadata';

/**
 * OpenClaw's restart resume and its subagent coordination, by their exact
 * 2026.11.7 provenance. Automation and forwarded input the Gateway shows is
 * not listed, and neither text nor the provenance kind alone hides a prompt.
 */
function isRestartOrCoordinationInput(message: Record<string, unknown>) {
  const { kind, sourceTool, sourceRole } = isRecord(message.provenance) ? message.provenance : {} as Record<string, unknown>;
  return kind === 'internal_system' && sourceTool === 'restart'
    || kind === 'inter_session' && (sourceTool === 'subagent_announce' || sourceTool === 'subagent_settle'
      || sourceTool === 'sessions_send' && sourceRole === 'subagent');
}

/** Accepted steer inputs stay outside OpenClaw's model history until their turn runs. */
export function queuedInputRows(payload: Record<string, unknown>) {
  return validatedQueuedInputs(payload).flatMap(input => input.hidden ? [] : [input.row]);
}

/** Exact custody of valid inputs that draw no row. Hidden input is still queued. */
export function hiddenQueuedInputIDs(payload: Record<string, unknown>) {
  return validatedQueuedInputs(payload).flatMap(({ hidden, row }) => {
    const native = nativeTranscriptMetadata(row);
    return hidden && !row.idempotencyKey && !native.idempotencyKey && !native.displayPosition ? [row.id] : [];
  });
}

/** Provenance is read only from an input whose identity, state and scope already hold. */
function validatedQueuedInputs(payload: Record<string, unknown>) {
  const page = isRecord(payload.pendingInputs) ? payload.pendingInputs : {};
  const sessionKey = stringAt(payload, ['sessionKey', 'stableSessionKey', 'key']);
  const sessionId = transcriptSessionIdentity(payload.sessionId);
  const scoped = (row: Record<string, unknown>) => (row.sessionKey === undefined || row.sessionKey === sessionKey)
    && (row.sessionId === undefined || transcriptSessionIdentity(row.sessionId) === sessionId);
  const items = arrayAt(page, ['items']);
  if (items.length > 1024) return [];
  return items.flatMap((value) => {
    if (!isRecord(value) || value.state !== 'queued' || !isRecord(value.message)) return [];
    const native = isRecord(value.message.__openclaw) ? value.message.__openclaw : {};
    const validKey = (key: unknown) => key === undefined || typeof key === 'string' && key.trim().length > 0 && key.length <= 512;
    if (!scoped(value) || !scoped(value.message) || !scoped(native)
      || value.queued !== undefined && value.queued !== true
      || value.message.role !== undefined && value.message.role !== 'user'
      || !validKey(value.message.idempotencyKey) || !validKey(native.idempotencyKey)
      || value.message.idempotencyKey !== undefined && native.idempotencyKey !== undefined && value.message.idempotencyKey !== native.idempotencyKey) return [];
    const id = stringAt(value, ['id']);
    const runId = stringAt(value, ['runId']);
    const idempotencyKey = stringAt(value.message, ['idempotencyKey']);
    const acceptedAt = value.acceptedAt;
    if (!id || id.length > 512 || typeof acceptedAt !== 'number' || !Number.isSafeInteger(acceptedAt) || acceptedAt < 0
      || typeof value.runId !== 'string' || !value.runId.trim()
      || runId.length > 256 || idempotencyKey.length > 512) return [];
    return [{ hidden: isRestartOrCoordinationInput(value.message), row: {
      id: `pending-input:${id}`, role: 'user', content: value.message.content, timestamp: acceptedAt,
      ...(runId ? { runId } : {}), ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(value.message.media !== undefined ? { media: value.message.media } : {}),
      ...(value.message.__openclaw !== undefined ? { __openclaw: value.message.__openclaw } : {}),
    } }];
  });
}

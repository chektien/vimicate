import type { AsyncQuestionMetadata } from '../questions/asyncQuestionContract';
import type { OmittedAttachment } from './contentText';
/** Native transcript placement is presentation data, never run authority. */
export type TranscriptDisplayPosition = {
  source: string;
  rawSeq: number;
  activity?: { afterRawSeq: number | null; scopeId: string; startOrder: number };
};

export type TranscriptCliProvenance =
  | { kind: 'claude-native'; sessionId: string; externalId: string }
  | { kind: 'claude-aggregate'; runId: string };

/** `final` is a mirror's own delivery descriptor. `descriptorAbsent` affirms
 * the mirror carried none, so an omitted or malformed field never reads as absence. */
export type TranscriptDeliveryProvenance = { kind: 'message-tool' | 'cli-result'; runId: string; final?: boolean; descriptorAbsent?: true };
export type RunFailureKind = 'before-reply' | 'runtime' | 'snapshot';

export type TranscriptMessageMetadata = AsyncQuestionMetadata & {
  /** Typed internal runtime input, never inferred from authored prose. */
  internalEvent?: 'exec' | 'inter_session';
  /** Client projection of a validated runtime failure, never authored prose. */
  runFailure?: RunFailureKind;
  /** Concrete session named by history, not the selected route. */
  transcriptSessionId?: string;
  narrationItemId?: string;
  /** Files the runtime could not attach (`attachment_error` parts), shown as a muted note. */
  omittedAttachments?: OmittedAttachment[];
  displayPosition?: TranscriptDisplayPosition;
  /** Explicit entry/delivery identity; never inferred from authored prose. */
  cliProvenance?: TranscriptCliProvenance;
  /** Saved delivery representation, not native end-turn or lifecycle authority. */
  deliveryProvenance?: TranscriptDeliveryProvenance;
  /** Explicit Claude end_turn stop reason, not an answer-shaped partial step. */
  cliEndTurn?: true;
  /** Explicit Claude tool_use stop reason: this native step paused for a tool call. */
  cliToolUse?: true;
  /** Original cumulative Claude text while the visible live row shows only its uncovered tail. */
  claudeNativeFullText?: string;
  /** Live Claude text sealed above a prompt steered into the running turn, or above a tool call as commentary. */
  steerSealed?: boolean;
  /** Length and hash of a seal's exact text, kept when a cache truncates the visible copy. */
  sealText?: { length: number; hash: number; check: number };
  /** Transient: a Claude run's live text when this tool's first frame arrived. Consumed by the live reducer, never stored. */
  toolBoundaryChatText?: string;
  idempotencyKey?: string;
  /** Gateway pending-input acceptance, not model-ingestion time. Display only. */
  inputAcceptedAtMs?: number;
  /** Host record time of an owner-submitted prompt, when its run took it. Identity evidence only. */
  inputRecordedAtMs?: number;
  /** Exact chat.send acknowledgement / pending-custody identity, never lifecycle authority. */
  inputReceiptRunId?: string;
  /** A user row's explicit steer target. A steer is input to that running turn, never a run of its own. */
  steerTargetRunId?: string;
  /** A run lifecycle end the Gateway flagged as aborted. Never a completion. */
  runAborted?: true;
  /** On a message-tool mirror, its run was still streaming when a history merge
   * dropped the run's lifecycle row. Lifted only by that run's witnessed completion. */
  runStillActive?: true;
  /** Speech the Gateway's Live Voice relay recorded in this thread (native provenance), not prose. */
  voiceSpoken?: true;
  /** The voice model's own speech in a provider-owned call (native presentation marker). The backing
   * agent's answer is a separate reply, so this is shown in a collapsed Voice transcript. */
  voiceTranscript?: true;
  /** Read-only pending custody. Restored snapshots must be rechecked. */
  inputQueueState?: 'queued' | 'unknown';
  /** Exact server pending record retained on its accepted local alias. Display only. */
  inputPendingId?: string;
};

/** Live Voice attribution as a cache may restore it. Only user and assistant rows are speech,
 * and only assistant speech is provider-owned. */
export function transcriptVoiceAttribution(value: { role?: unknown; voiceSpoken?: unknown; voiceTranscript?: unknown }) {
  return {
    ...(value.voiceSpoken === true && (value.role === 'user' || value.role === 'assistant') ? { voiceSpoken: true as const } : {}),
    ...(value.voiceTranscript === true && value.role === 'assistant' ? { voiceTranscript: true as const } : {}),
  };
}

export function transcriptInputAcceptedAt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function validatedRunFailureKind(value: unknown): RunFailureKind | undefined {
  return value === 'before-reply' || value === 'runtime' || value === 'snapshot' ? value : undefined;
}

export function transcriptInputReceiptRunId(value: unknown): string | undefined {
  return boundedText(value, 256) ? value : undefined;
}

export function transcriptSteerTargetRunId(value: unknown): string | undefined {
  return boundedText(value, 256) ? value : undefined;
}

export function transcriptCliProvenance(value: unknown): TranscriptCliProvenance | undefined {
  const row = record(value);
  if (row.kind === 'claude-native' && transcriptSessionIdentity(row.sessionId) && boundedText(row.externalId, 512)) {
    return { kind: row.kind, sessionId: transcriptSessionIdentity(row.sessionId)!, externalId: row.externalId };
  }
  if (row.kind === 'claude-aggregate' && boundedText(row.runId, 256)) return { kind: row.kind, runId: row.runId };
  return undefined;
}

export function sameCliProvenance(left: TranscriptCliProvenance | undefined, right: TranscriptCliProvenance | undefined) {
  return left === right || Boolean(left && right && left.kind === right.kind && (
    left.kind === 'claude-native' && right.kind === 'claude-native'
      ? left.sessionId === right.sessionId && left.externalId === right.externalId
      : left.kind === 'claude-aggregate' && right.kind === 'claude-aggregate' && left.runId === right.runId));
}

export function transcriptDeliveryProvenance(value: unknown): TranscriptDeliveryProvenance | undefined {
  const row = record(value);
  const tool = row.kind === 'message-tool';
  // A present but malformed descriptor value is a descriptor, never absence.
  return (row.kind === 'message-tool' || row.kind === 'cli-result') && boundedText(row.runId, 256)
    ? { kind: row.kind, runId: row.runId, ...(tool && typeof row.final === 'boolean' ? { final: row.final } : {}),
      ...(tool && row.descriptorAbsent === true && row.final === undefined ? { descriptorAbsent: true as const } : {}) } : undefined;
}

export function sameDeliveryProvenance(left: TranscriptDeliveryProvenance | undefined, right: TranscriptDeliveryProvenance | undefined) {
  return left === right || Boolean(left && right && left.kind === right.kind && left.runId === right.runId && left.final === right.final
    && left.descriptorAbsent === right.descriptorAbsent);
}

export function transcriptDisplayPosition(value: unknown): TranscriptDisplayPosition | undefined {
  const row = record(value);
  if (!boundedText(row.source, 128) || !ordinal(row.rawSeq)) return undefined;
  if (row.activity === undefined) return { source: row.source, rawSeq: row.rawSeq };
  const activity = record(row.activity);
  if (!boundedText(activity.scopeId, 1024) || !ordinal(activity.startOrder)
    || activity.afterRawSeq !== null && (!ordinal(activity.afterRawSeq) || activity.afterRawSeq >= row.rawSeq)) return undefined;
  return { source: row.source, rawSeq: row.rawSeq, activity: {
    afterRawSeq: activity.afterRawSeq as number | null, scopeId: activity.scopeId, startOrder: activity.startOrder,
  } };
}

export function transcriptSessionIdentity(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase() : undefined;
}

/** Claude CLI splits a turn around tool calls; prose in a step that stops for a
 * tool is running commentary, the same kind Codex marks as preamble. */
export function isClaudeCliCommentary(raw: Record<string, unknown>) {
  return raw.role === 'assistant' && (raw.stopReason === 'tool_use' || raw.stopReason === 'toolUse')
    && (record(raw.__openclaw).importedFrom === 'claude-cli' || raw.provider === 'claude-cli');
}

/**
 * Harness input can occupy either conversation slot after native import.
 * Explicit internal provenance, not the transport role or prose, determines
 * its status presentation. Keep authored lookalikes as conversation.
 */
export function internalSystemRole(raw: Record<string, unknown>) {
  return (raw.role === 'user' || raw.role === 'assistant') && record(raw.provenance).kind === 'internal_system' ? 'system' as const : null;
}

const SCHEDULED_RUN_HEADLINE = 'Scheduled run\n';

/** The scheduler's full brief stays inspectable under one neutral headline. */
export function internalSystemText(raw: Record<string, unknown>, text: string) {
  return internalSystemRole(raw) && record(raw.provenance).sourceTool === 'cron'
    ? `${SCHEDULED_RUN_HEADLINE}${text}` : text;
}

/** A projected scheduler input, which keeps its headline through cache restore. */
export function isScheduledRunInput(row: { role: string; text: string }) {
  return row.role === 'system' && row.text.startsWith(SCHEDULED_RUN_HEADLINE);
}

export function nativeTranscriptMetadata(raw: Record<string, unknown>) {
  const metadata = record(raw.__openclaw);
  const displayPosition = transcriptDisplayPosition(metadata.transcriptPosition);
  const key = typeof raw.idempotencyKey === 'string' ? raw.idempotencyKey : metadata.idempotencyKey;
  const cliProvenance = metadata.importedFrom === 'claude-cli'
    ? transcriptCliProvenance({ kind: 'claude-native', sessionId: metadata.cliSessionId, externalId: metadata.externalId })
    : raw.role === 'assistant' && raw.api === 'cli' && raw.provider === 'claude-cli' && raw.stopReason === 'stop'
      && typeof key === 'string' && key.startsWith('cli-assistant:')
      ? transcriptCliProvenance({ kind: 'claude-aggregate', runId: key.slice('cli-assistant:'.length) }) : undefined;
  // Current CLI persistence may carry the model provider (e.g. anthropic)
  // and no cli-assistant key. Its protocol and explicit run identify a saved
  // result. A message-tool mirror is a different representation of a reply
  // that was already delivered, not another native model step.
  const deliveryKind = raw.role === 'assistant' && raw.stopReason === 'stop'
    && boundedText(metadata.runId, 256) && !metadata.importedFrom
    ? raw.api === 'cli' ? 'cli-result'
      : raw.api === 'openclaw-transcript' && raw.provider === 'openclaw' && raw.model === 'delivery-mirror'
        && (raw.openclawDeliveryMirror === undefined || record(raw.openclawDeliveryMirror).kind === 'message-tool-source-reply'
          && record(raw.openclawDeliveryMirror).final === true)
        && typeof key === 'string' && key.startsWith(`${metadata.runId}:message-tool:`)
        && key.length > `${metadata.runId}:message-tool:`.length ? 'message-tool' : undefined
    : undefined;
  const deliveryProvenance = deliveryKind ? transcriptDeliveryProvenance({ kind: deliveryKind, runId: metadata.runId,
    ...(deliveryKind === 'message-tool' ? raw.openclawDeliveryMirror !== undefined ? { final: record(raw.openclawDeliveryMirror).final } : { descriptorAbsent: true } : {}) }) : undefined;
  // Codex prompt mirrors retain inbound acceptance time even when model
  // ingestion is delayed. Explicit steer records carry the target run instead.
  // Validate the native descriptor and host record time; never infer this from
  // prose, arbitrary user timestamps, or a client clock.
  const accepted = transcriptInputAcceptedAt(raw.timestamp);
  const recorded = transcriptInputAcceptedAt(metadata.recordTimestampMs);
  const inboundIdentity = boundedText(key, 512) && key.endsWith(':user')
    && (boundedText(metadata.steerTargetRunId, 256)
      || metadata.mirrorOrigin === 'codex-app-server' && boundedText(metadata.mirrorIdentity, 512)
        && metadata.mirrorIdentity.endsWith(':prompt') && boundedText(metadata.runId, 256));
  const inputAcceptedAtMs = raw.role === 'user' && displayPosition && inboundIdentity
    && accepted !== undefined && recorded !== undefined && accepted <= recorded ? accepted : undefined;
  // A queued prompt is recorded when its run takes it, which is when the
  // Claude CLI records its own copy. Only an unlinked, positioned owner prompt
  // carries this. It is evidence for one exact import, never ordering.
  const steerTargetRunId = raw.role === 'user' ? transcriptSteerTargetRunId(metadata.steerTargetRunId) : undefined;
  const inputRecordedAtMs = raw.role === 'user' && displayPosition && !metadata.importedFrom
    && record(raw.provenance).kind === 'external_user' && boundedText(key, 512) && key.endsWith(':user')
    && accepted !== undefined && recorded !== undefined && accepted <= recorded ? recorded : undefined;
  return {
    ...(inputAcceptedAtMs !== undefined ? { inputAcceptedAtMs } : {}),
    ...(inputRecordedAtMs !== undefined ? { inputRecordedAtMs } : {}),
    ...(steerTargetRunId ? { steerTargetRunId } : {}),
    id: boundedText(metadata.id, 512) ? metadata.id : '',
    idempotencyKey: boundedText(metadata.idempotencyKey, 512) ? metadata.idempotencyKey : '',
    // `chat.history` sends no top-level runId. Every message carries its run
    // identity here instead, and dropping it leaves canonical history unable
    // to say which run any row belongs to.
    runId: boundedText(metadata.runId, 256) ? metadata.runId
      : raw.role === 'user' && boundedText(metadata.steerTargetRunId, 256) ? metadata.steerTargetRunId : '',
    ...(displayPosition ? { displayPosition } : {}),
    ...(record(raw.provenance).kind === 'realtime_voice' && record(raw.provenance).sourceChannel === 'talk' ? { voiceSpoken: true as const } : {}),
    // OpenClaw's own rule for its Voice transcript disclosure. Speech without the marker keeps its inline row.
    ...(raw.role === 'assistant' && metadata.voiceTranscript === 'provider-owned' ? { voiceTranscript: true as const } : {}),
    ...(cliProvenance ? { cliProvenance } : {}),
    ...(deliveryProvenance ? { deliveryProvenance } : {}),
    ...(cliProvenance?.kind === 'claude-native' && raw.role === 'assistant'
      && (raw.stopReason === 'end_turn' || raw.stopReason === 'endTurn') ? { cliEndTurn: true as const } : {}),
    ...(cliProvenance?.kind === 'claude-native' && raw.role === 'assistant'
      && (raw.stopReason === 'tool_use' || raw.stopReason === 'toolUse') ? { cliToolUse: true as const } : {}),
  };
}

/** Read only explicit native descriptors, never text mentioning a file path. */
export function nativeTranscriptMedia(raw: Record<string, unknown>) {
  const media = record(raw.__openclaw).media;
  if (!Array.isArray(media) || media.length > 1024) return [];
  return media.flatMap((value) => {
    const descriptor = record(value);
    const url = boundedText(descriptor.url, 16_384) ? descriptor.url : '';
    const path = boundedText(descriptor.path, 8192) ? descriptor.path : '';
    if (!url && !path) return [];
    const contentType = boundedText(descriptor.contentType, 128) ? descriptor.contentType : '';
    const sizeBytes = positiveSafeInteger(descriptor.sizeBytes) ? descriptor.sizeBytes : undefined;
    const width = positiveSafeInteger(descriptor.width) ? descriptor.width : undefined;
    const height = positiveSafeInteger(descriptor.height) ? descriptor.height : undefined;
    return [{ type: descriptor.kind === 'image' ? 'image' : 'media',
      ...(url ? { url } : {}), ...(path ? { path } : {}), ...(contentType ? { contentType } : {}),
      ...(boundedText(descriptor.artifactId, 512) ? { artifactId: descriptor.artifactId } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}) }];
  });
}

export function sameDisplayPosition(left: TranscriptDisplayPosition | undefined, right: TranscriptDisplayPosition | undefined) {
  return left === right || Boolean(left && right
    && left.source === right.source && left.rawSeq === right.rawSeq
    && left.activity?.afterRawSeq === right.activity?.afterRawSeq
    && left.activity?.scopeId === right.activity?.scopeId
    && left.activity?.startOrder === right.activity?.startOrder);
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function ordinal(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function positiveSafeInteger(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0; }
function boundedText(value: unknown, limit: number): value is string { return typeof value === 'string' && value.length > 0 && value.length <= limit; }

export function transcriptInternalEvent(value: unknown) {
  return value === 'exec' || value === 'inter_session' ? value : undefined;
}

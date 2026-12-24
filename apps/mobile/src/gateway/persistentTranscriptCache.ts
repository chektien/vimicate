import { parsedOmittedAttachments } from '../workspace/contentText';
import { validatedHistoryOmission, withHistoryOmission } from './historyOmission';
import { CACHED_PREVIEW_NOTICE } from './sealedRunRetirement';
import { validSkillName } from '../tooling/skillReadEvidence';
import { repairedCachedMarkdownImages } from './cachedMarkdownImages';
import { persistedAsyncMetadata } from '../questions/asyncQuestionContract';
import { type WorkspaceAttachment, type WorkspaceMessage, type WorkspaceMessageRole } from '../workspace/workspaceTypes';
import { authoritativeHistoryChronology } from '../workspace/historyMessageProjection';
import { pruneUnownedRestoredLiveRows } from './transcriptChronology';
import { validatedAbsorbedLiveIdentity } from './transcriptIdentityWall';
import { inactiveMessageRecovery } from './messageRecovery';
import { reconcileClaudeNativeLive } from './claudeNativeLiveConvergence';
import { validatedMessageToolSend } from '../workspace/messageToolProgress';
import { transcriptInternalEvent, transcriptInputAcceptedAt, transcriptInputReceiptRunId, transcriptSteerTargetRunId, transcriptCliProvenance, transcriptDeliveryProvenance, transcriptDisplayPosition, transcriptSessionIdentity, transcriptVoiceAttribution, validatedRunFailureKind } from '../workspace/transcriptMetadata';
import { CACHED_NOTICE_PREFIX, isCachedTranscriptNotice, legacyTranscriptNoticePreview } from './cachedTranscriptNotice';
import { remoteQueuedInputScope } from './remoteQueuedInputScope';
import { withRunStillActive } from './historyRunCompletion';

// This is a restart/offline preview, not canonical scrollback. Keeping the
// bridge payload small prevents a cache write from spanning iOS suspension;
// Gateway history reconstructs the complete transcript after reconnect.
const CACHE_MESSAGE_LIMIT = 200;
const CACHE_BYTE_LIMIT = 512_000;
const CACHE_TEXT_LIMIT = 64_000;
const CACHE_PROJECTION_VERSION = 1;
const roles = new Set<WorkspaceMessageRole>(['user', 'assistant', 'narration', 'tool', 'run', 'approval', 'media', 'error', 'openclaw', 'session', 'workspace', 'command', 'boundary', 'config', 'system', 'vimicate', 'operator']);

export type TranscriptCacheBounds = {
  messageLimit?: number;
  byteLimit?: number;
  textLimit?: number;
};

export function serializedTranscriptCache(messages: WorkspaceMessage[], bounds: TranscriptCacheBounds = {}) {
  const messageLimit = positiveBound(bounds.messageLimit, CACHE_MESSAGE_LIMIT);
  const byteLimit = positiveBound(bounds.byteLimit, CACHE_BYTE_LIMIT);
  const textLimit = positiveBound(bounds.textLimit, CACHE_TEXT_LIMIT);
  const retained: WorkspaceMessage[] = [];
  const written = new Map<WorkspaceMessage, string>();
  let bytes = JSON.stringify({ version: CACHE_PROJECTION_VERSION, messages: [] }).length;
  // Streaming rows are not cached, so a still-running run's mirror keeps the mark.
  for (const message of withRunStillActive(messages, []).slice(-messageLimit).reverse()) {
    const safe = cacheSafeMessage(message, textLimit);
    const text = JSON.stringify(safe);
    const size = text.length + 1;
    if (retained.length && bytes + size > byteLimit) break;
    retained.push(safe); written.set(safe, text); bytes += size;
  }
  const ordered = retained.reverse();
  const first = ordered[0];
  const rows = retained.length < messages.length && first && first.role !== 'user' && first.role !== 'boundary' && !first.historyOmission
    ? withHistoryOmission(ordered) : ordered;
  // The rows were written to measure them. Join those texts, and write only a row the omission changed.
  return `{"version":${CACHE_PROJECTION_VERSION},"messages":[${rows.map(row => written.get(row) ?? JSON.stringify(row)).join(',')}]}`;
}

export function parsedTranscriptCache(payload: string | null, messageLimit = CACHE_MESSAGE_LIMIT) {
  const boundedLimit = positiveBound(messageLimit, CACHE_MESSAGE_LIMIT);
  if (!payload) return [];
  try {
    const raw: unknown = JSON.parse(payload);
    const legacy = Array.isArray(raw);
    const rows = legacy ? raw : record(raw) && raw.version === CACHE_PROJECTION_VERSION && Array.isArray(raw.messages) ? raw.messages : null;
    if (!rows) return [];
    const parsed = rows.slice(-boundedLimit).flatMap(parsedMessage);
    return reconcileClaudeNativeLive(authoritativeHistoryChronology(
      pruneUnownedRestoredLiveRows(legacy ? parsed.map(legacyTranscriptNoticePreview) : parsed),
      (message) => message.source === 'history',
    ));
  } catch { return []; }
}

function cacheSafeMessage(message: WorkspaceMessage, textLimit: number): WorkspaceMessage {
  const cachedNotice = isCachedTranscriptNotice(message);
  // Migration adds a presentation envelope, not new diagnostic content. Do
  // not clip bytes that fit the old cache merely because that envelope grew.
  const retainedTextLimit = textLimit + (cachedNotice ? CACHED_NOTICE_PREFIX.length : 0);
  const text = message.text.length <= retainedTextLimit
    ? message.text
    : `${message.text.slice(0, retainedTextLimit)}${CACHED_PREVIEW_NOTICE}`;
  // Tool output can contain arbitrary Markdown source with image-looking
  // paths. Canonical history will reconstruct genuine structured tool media;
  // never preserve older false-positive tool cards across launches.
  const attachments = message.role === 'tool' ? undefined : message.attachments?.map(({ headers: _headers, ...attachment }) => attachment);
  const absorbedLiveIdentity = validatedAbsorbedLiveIdentity(message.absorbedLiveIdentity, message);
  const recovery = inactiveMessageRecovery(message.recovery);
  const cliProvenance = transcriptCliProvenance(message.cliProvenance);
  const deliveryProvenance = text === message.text ? transcriptDeliveryProvenance(message.deliveryProvenance) : undefined;
  const historyOmission = validatedHistoryOmission(message.historyOmission, message.id);
  const runFailure = cachedRunFailure(message);
  const inputQueueState = cachedInputQueueState(message);
  return {
    id: message.id,
    ...persistedAsyncMetadata(message as unknown as Record<string, unknown>),
    role: message.role,
    ...(message.role === 'tool' && transcriptInternalEvent(message.internalEvent) ? { internalEvent: transcriptInternalEvent(message.internalEvent)! } : {}),
    text,
    ...(cachedNotice ? { cachedNotice: true as const } : {}),
    ...(runFailure ? { runFailure } : {}),
    ...(message.role === 'run' && message.runAborted === true ? { runAborted: true as const } : {}),
    ...(message.role !== 'run' && message.runStillActive === true ? { runStillActive: true as const } : {}),
    ...transcriptVoiceAttribution(message),
    ...(inputQueueState ? { inputQueueState } : {}),
    ...(inputQueueState && message.inputPendingId ? { inputPendingId: message.inputPendingId } : {}),
    ...(message.timestamp ? { timestamp: message.timestamp } : {}),
    ...(message.state && message.state !== 'streaming' ? { state: message.state } : {}),
    ...(message.runId ? { runId: message.runId } : {}),
    ...(message.sessionKey ? { sessionKey: message.sessionKey } : {}),
    ...(message.source ? { source: message.source } : {}),
    ...(message.transcriptSessionId ? { transcriptSessionId: message.transcriptSessionId } : {}),
    ...(message.narrationItemId ? { narrationItemId: message.narrationItemId } : {}),
    ...(message.role === 'user' && transcriptInputAcceptedAt(message.inputAcceptedAtMs) !== undefined ? { inputAcceptedAtMs: message.inputAcceptedAtMs } : {}),
    ...(message.role === 'user' && transcriptInputAcceptedAt(message.inputRecordedAtMs) !== undefined ? { inputRecordedAtMs: message.inputRecordedAtMs } : {}),
    ...(message.role === 'user' && transcriptInputReceiptRunId(message.inputReceiptRunId) ? { inputReceiptRunId: message.inputReceiptRunId } : {}),
    ...(message.role === 'user' && transcriptSteerTargetRunId(message.steerTargetRunId) ? { steerTargetRunId: message.steerTargetRunId } : {}),
    ...(message.displayPosition ? { displayPosition: message.displayPosition } : {}),
    ...(cliProvenance ? { cliProvenance } : {}),
    ...(deliveryProvenance ? { deliveryProvenance } : {}),
    ...(cliProvenance?.kind === 'claude-native' && message.cliEndTurn === true ? { cliEndTurn: true as const } : {}),
    ...(cliProvenance?.kind === 'claude-native' && message.cliToolUse === true ? { cliToolUse: true as const } : {}),
    ...(historyOmission ? { historyOmission } : {}),
    ...(message.stagedImagePlaceholder === true && message.role === 'user' && cliProvenance?.kind === 'claude-native' ? { stagedImagePlaceholder: true as const } : {}),
    ...(message.role === 'user' && message.stagedImageCounterpartId ? { stagedImageCounterpartId: message.stagedImageCounterpartId } : {}),
    ...(message.source === 'live' && message.steerSealed ? { steerSealed: true, ...(message.sealText ? { sealText: message.sealText } : {}) } : {}),
    ...(message.source === 'live' && message.role === 'assistant' && message.claudeNativeFullText
      && message.claudeNativeFullText.length <= textLimit ? { claudeNativeFullText: message.claudeNativeFullText } : {}),
    ...(message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : {}),
    ...(absorbedLiveIdentity ? { absorbedLiveIdentity } : {}),
    ...(message.tool ? { tool: message.tool } : {}),
    ...(attachments?.length ? { attachments } : {}),
    ...(message.omittedAttachments?.length ? { omittedAttachments: message.omittedAttachments } : {}),
    ...(recovery ? { recovery } : {}),
  };
}

function parsedMessage(value: unknown): WorkspaceMessage[] {
  if (!record(value) || typeof value.id !== 'string' || typeof value.role !== 'string' || !roles.has(value.role as WorkspaceMessageRole) || typeof value.text !== 'string') return [];
  const attachments = value.role === 'tool' ? [] : Array.isArray(value.attachments) ? value.attachments.flatMap(parsedAttachment) : [];
  const omittedAttachments = value.role === 'assistant' ? parsedOmittedAttachments(value.omittedAttachments) : [];
  const state = value.state === 'complete' || value.state === 'error' ? value.state : undefined;
  const source = value.source === 'history' || value.source === 'local' || value.source === 'live' ? value.source : undefined;
  const tool = parsedTool(value.tool);
  const recovery = parsedRecovery(value.recovery);
  const transcriptSessionId = transcriptSessionIdentity(value.transcriptSessionId);
  const displayPosition = transcriptDisplayPosition(value.displayPosition);
  const cliProvenance = transcriptCliProvenance(value.cliProvenance);
  const deliveryProvenance = transcriptDeliveryProvenance(value.deliveryProvenance);
  const historyOmission = validatedHistoryOmission(value.historyOmission, value.id);
  const runFailure = cachedRunFailure(value);
  const message: WorkspaceMessage = {
    id: value.id,
    ...persistedAsyncMetadata(value),
    role: value.role as WorkspaceMessageRole,
    ...(value.role === 'tool' && transcriptInternalEvent(value.internalEvent) ? { internalEvent: transcriptInternalEvent(value.internalEvent)! } : {}),
    text: value.text,
    ...(isCachedTranscriptNotice({ role: value.role as WorkspaceMessageRole, text: value.text, ...(value.cachedNotice === true ? { cachedNotice: true } : {}) }) ? { cachedNotice: true as const } : {}),
    ...(runFailure ? { runFailure } : {}),
    ...(value.role === 'run' && value.runAborted === true ? { runAborted: true as const } : {}),
    ...(value.role !== 'run' && value.runStillActive === true ? { runStillActive: true as const } : {}),
    ...transcriptVoiceAttribution(value),
    ...(typeof value.timestamp === 'string' ? { timestamp: value.timestamp } : {}),
    ...(state ? { state } : {}),
    ...(typeof value.runId === 'string' ? { runId: value.runId } : {}),
    ...(typeof value.sessionKey === 'string' ? { sessionKey: value.sessionKey } : {}),
    ...(source ? { source } : {}),
    ...(transcriptSessionId ? { transcriptSessionId } : {}),
    ...(value.role === 'narration' && typeof value.narrationItemId === 'string' && value.narrationItemId.length > 0 && value.narrationItemId.length <= 256 ? { narrationItemId: value.narrationItemId } : {}),
    ...(value.role === 'user' && transcriptInputAcceptedAt(value.inputAcceptedAtMs) !== undefined ? { inputAcceptedAtMs: value.inputAcceptedAtMs as number } : {}),
    ...(value.role === 'user' && transcriptInputAcceptedAt(value.inputRecordedAtMs) !== undefined ? { inputRecordedAtMs: value.inputRecordedAtMs as number } : {}),
    ...(value.role === 'user' && transcriptInputReceiptRunId(value.inputReceiptRunId) ? { inputReceiptRunId: value.inputReceiptRunId as string } : {}),
    ...(value.role === 'user' && transcriptSteerTargetRunId(value.steerTargetRunId) ? { steerTargetRunId: value.steerTargetRunId as string } : {}),
    ...(displayPosition ? { displayPosition } : {}),
    ...(cliProvenance ? { cliProvenance } : {}),
    ...(deliveryProvenance ? { deliveryProvenance } : {}),
    ...(cliProvenance?.kind === 'claude-native' && value.cliEndTurn === true ? { cliEndTurn: true as const } : {}),
    ...(cliProvenance?.kind === 'claude-native' && value.cliToolUse === true ? { cliToolUse: true as const } : {}),
    ...(historyOmission ? { historyOmission } : {}),
    ...(value.stagedImagePlaceholder === true && value.role === 'user' && cliProvenance?.kind === 'claude-native' ? { stagedImagePlaceholder: true as const } : {}),
    ...(value.role === 'user' && typeof value.stagedImageCounterpartId === 'string' && value.stagedImageCounterpartId.length <= 2048 ? { stagedImageCounterpartId: value.stagedImageCounterpartId } : {}),
    ...(source === 'live' && value.steerSealed === true ? { steerSealed: true, ...cachedSealText(value.sealText, value.text) } : {}),
    ...(source === 'live' && value.role === 'assistant' && typeof value.claudeNativeFullText === 'string'
      && value.claudeNativeFullText.length <= CACHE_TEXT_LIMIT && value.claudeNativeFullText.endsWith(value.text)
      ? { claudeNativeFullText: value.claudeNativeFullText } : {}),
    ...(typeof value.idempotencyKey === 'string' ? { idempotencyKey: value.idempotencyKey } : {}),
    ...(tool ? { tool } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(omittedAttachments.length ? { omittedAttachments } : {}),
    ...(recovery ? { recovery } : {}),
  };
  const absorbedLiveIdentity = validatedAbsorbedLiveIdentity(value.absorbedLiveIdentity, message);
  if (absorbedLiveIdentity) message.absorbedLiveIdentity = absorbedLiveIdentity;
  // A saved custody snapshot is not current queue authority after relaunch.
  const queueCandidate: WorkspaceMessage = { ...message, ...(typeof value.inputPendingId === 'string' ? { inputPendingId: value.inputPendingId } : {}),
    ...(value.inputQueueState === 'queued' || value.inputQueueState === 'unknown' ? { inputQueueState: value.inputQueueState } : {}) };
  if (cachedInputQueueState(queueCandidate)) {
    message.inputQueueState = 'unknown';
    if (queueCandidate.inputPendingId) message.inputPendingId = queueCandidate.inputPendingId;
  }
  return [repairedCachedMarkdownImages(message)];
}

function cachedRunFailure(value: { role?: unknown; runId?: unknown; sessionKey?: unknown; runFailure?: unknown }) {
  return value.role === 'error' && typeof value.runId === 'string' && value.runId.trim().length > 0 && value.runId.length <= 256
    && typeof value.sessionKey === 'string' && value.sessionKey.trim().length > 0 && value.sessionKey.length <= 2048
    ? validatedRunFailureKind(value.runFailure) : undefined;
}

function cachedInputQueueState(message: WorkspaceMessage) {
  return remoteQueuedInputScope(message) ? message.inputQueueState : undefined;
}

function parsedRecovery(value: unknown): WorkspaceMessage['recovery'] | undefined {
  if (!record(value) || typeof value.sourceMessageId !== 'string' || !['available', 'loading', 'failed', 'unavailable', 'recovered'].includes(String(value.state))) return undefined;
  return inactiveMessageRecovery({ sourceMessageId: value.sourceMessageId, state: value.state as NonNullable<WorkspaceMessage['recovery']>['state'], ...(typeof value.detail === 'string' ? { detail: value.detail } : {}) });
}

function parsedTool(value: unknown) {
  if (!record(value) || typeof value.name !== 'string' || typeof value.summary !== 'string') return undefined;
  return { name: value.name, summary: value.summary, ...(validSkillName(value.skillName) ? { skillName: value.skillName } : {}), ...(value.resultSucceeded === true ? { resultSucceeded: true as const } : {}), ...(typeof value.resultOf === 'string' && value.resultOf.length > 0 && value.resultOf.length <= 256 ? { resultOf: value.resultOf } : {}), ...(validatedMessageToolSend(value.messageSend) ? { messageSend: validatedMessageToolSend(value.messageSend)! } : {}), ...(typeof value.durationMs === 'number' ? { durationMs: value.durationMs } : {}) };
}

function parsedAttachment(value: unknown): WorkspaceAttachment[] {
  if (!record(value) || typeof value.id !== 'string' || typeof value.filename !== 'string' || typeof value.mimeType !== 'string') return [];
  return [{ id: value.id,
    ...persistedAsyncMetadata(value), filename: value.filename, mimeType: value.mimeType,
    ...(typeof value.byteCount === 'number' ? { byteCount: value.byteCount } : {}),
    ...(typeof value.uri === 'string' ? { uri: value.uri } : {}),
    ...(typeof value.artifactId === 'string' && value.artifactId.length > 0 && value.artifactId.length <= 512 ? { artifactId: value.artifactId } : {}),
    ...(typeof value.artifactSessionKey === 'string' && value.artifactSessionKey.length > 0 && value.artifactSessionKey.length <= 512 ? { artifactSessionKey: value.artifactSessionKey } : {}),
    ...(typeof value.projectImageSessionKey === 'string' && value.projectImageSessionKey.length > 0 && value.projectImageSessionKey.length <= 512 ? { projectImageSessionKey: value.projectImageSessionKey } : {}),
    ...(typeof value.pixelWidth === 'number' && value.pixelWidth > 0 && Number.isFinite(value.pixelWidth) ? { pixelWidth: value.pixelWidth } : {}),
    ...(typeof value.pixelHeight === 'number' && value.pixelHeight > 0 && Number.isFinite(value.pixelHeight) ? { pixelHeight: value.pixelHeight } : {}),
  }];
}

function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function positiveBound(value: number | undefined, fallback: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** Only a truncated seal needs its digest; a seal holding its whole text is compared directly. */
function cachedSealText(value: unknown, text: unknown) {
  const digest = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
  const valid = (field: unknown): field is number => Number.isSafeInteger(field) && (field as number) >= 0;
  return typeof text === 'string' && text.endsWith(CACHED_PREVIEW_NOTICE) && valid(digest.length) && valid(digest.hash) && valid(digest.check)
    ? { sealText: { length: digest.length, hash: digest.hash, check: digest.check } } : {};
}

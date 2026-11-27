import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { convergedTranscriptRepresentation } from './transcriptIdentityWall';
import { acceptedRequestFinalIndex } from './acceptedRequestFinal';

export function sameRunAssistant(left: WorkspaceMessage, right: WorkspaceMessage) {
  if (!compatibleTurnOwners(left, right)) return false;
  if (left.asyncMessage || right.asyncMessage || left.asyncQuestion || right.asyncQuestion) return Boolean(left.asyncQuestion && left.asyncQuestion.itemId === right.asyncQuestion?.itemId);
  return Boolean(left.runId && right.runId && left.runId === right.runId && left.role === 'assistant' && right.role === 'assistant');
}

export function richerLiveAssistant(candidate: WorkspaceMessage, liveRows: WorkspaceMessage[], placements: Map<WorkspaceMessage, WorkspaceMessage>) {
  const live = candidate.state !== 'complete' && candidate.state !== 'error'
    && liveRows.find(row => sameRunAssistant(candidate, row) && row.text.length > candidate.text.length);
  if (live) placements.set(live, withCanonicalAssistantPlacement(placements.get(live) ?? live, candidate));
  return live;
}

/** The reverse of history-after-live correlation. A typed saved CLI result
 * directly owns the same run's final frame. Legacy answers still require the
 * explicit prompt binding, and equal untyped answers remain ambiguous. */
export function canonicalIndexForFirstLiveFinal(messages: WorkspaceMessage[], live: WorkspaceMessage) {
  if (live.role !== 'assistant' || live.source !== 'live' || live.state !== 'complete'
    || !live.sessionKey || !live.runId || live.id !== `live-chat-${live.runId}` || !live.text) return -1;
  const accepted = acceptedRequestFinalIndex(messages, live);
  if (accepted >= 0) return accepted;
  const results = messages.flatMap((row, index) => row.source === 'history' && row.role === 'assistant'
    && row.deliveryProvenance?.kind === 'cli-result' && row.deliveryProvenance.runId === live.runId
    && row.runId === live.runId && row.sessionKey === live.sessionKey ? [index] : []);
  if (results.length === 1) {
    const result = messages[results[0]!]!;
    // Current chat frames omit sessionId. Only a unique saved result for the
    // explicit run may supply that missing generation, never selected state.
    if (result.transcriptSessionId && (!live.transcriptSessionId || result.transcriptSessionId === live.transcriptSessionId)
      && result.text === live.text && [result, live].every(row => !row.attachments?.length && !row.recovery
      && !row.asyncMessage && !row.asyncQuestion && !row.asyncQuestionReplyToId
      && !row.asyncQuestionRestartRecovery && !row.internalEvent)
      && result.state !== 'streaming' && result.state !== 'error' && !result.absorbedLiveIdentity) return results[0]!;
  }
  // A prompt must not override a rejected typed result or ambiguous run.
  if (results.length) return -1;
  let promptOwnsRun = false;
  let match = -1;
  for (let index = 0; index < messages.length; index += 1) {
    const candidate = messages[index]!;
    if (candidate.role === 'boundary') promptOwnsRun = false;
    if (candidate.role === 'user') {
      promptOwnsRun = candidate.sessionKey === live.sessionKey
        && (!candidate.runId || candidate.runId === live.runId)
        && (candidate.runId === live.runId || candidate.idempotencyKey === `${live.runId}:user`);
    }
    if (!promptOwnsRun || candidate.role !== 'assistant' || candidate.source !== 'history'
      || candidate.sessionKey !== live.sessionKey || candidate.text !== live.text
      || candidate.state && candidate.state !== 'complete'
      || candidate.runId && candidate.runId !== live.runId
      || candidate.absorbedLiveIdentity) continue;
    if (match >= 0) return -1;
    match = index;
  }
  return match;
}

export function correlateLiveAssistantsToCanonicalTurns(
  canonical: WorkspaceMessage[],
  live: WorkspaceMessage[],
  previous: WorkspaceMessage[],
) {
  const accepted = correlateAcceptedRequestFinals(canonical, live);
  const consumed = accepted.consumed;
  const messages = accepted.messages.map((candidate, canonicalIndex) => {
    if (candidate.role !== 'assistant' || candidate !== canonical[canonicalIndex]) return candidate;
    const canonicalPrompt = precedingUser(canonical, canonicalIndex);
    if (!canonicalPrompt) return candidate;
    const match = live
      .filter((message) => !consumed.has(message) && assistantRepresentationsOverlap(candidate, message))
      .map((message) => ({ message, index: previous.indexOf(message) }))
      .filter(({ index }) => index >= 0 && sameTurnUser(canonicalPrompt, precedingUser(previous, index)))
      .sort((left, right) => right.message.text.length - left.message.text.length)[0]?.message;
    if (!match) return candidate;
    consumed.add(match);
    // A lagging page must not take the active row's ID: the next cumulative
    // frame still addresses that live ID. Defer this proven turn handoff until
    // history advances or completion establishes canonical authority.
    if (match.state === 'streaming' && candidate.state !== 'complete' && candidate.state !== 'error'
      && match.text.startsWith(candidate.text)) return withCanonicalAssistantPlacement(match, candidate);
    return convergedCanonicalAssistant(candidate, match);
  });
  return { messages, consumed };
}

export function correlateAcceptedRequestFinals(canonical: WorkspaceMessage[], live: WorkspaceMessage[]) {
  const consumed = new Set<WorkspaceMessage>();
  // An accepted-request alias is proven by exact saved identity, not by the
  // display-adjacent prompt, which interleaving runs can legitimately change.
  // Its one-to-one proof comes from saved prompts, never from which live
  // finals happen to be present in this batch.
  const accepted = new Map(live.map(row => [acceptedRequestFinalIndex(canonical, row), row] as const).filter(([index]) => index >= 0));
  const messages = canonical.map((candidate, canonicalIndex) => {
    if (candidate.role !== 'assistant') return candidate;
    const acceptedMatch = accepted.get(canonicalIndex);
    if (acceptedMatch && !consumed.has(acceptedMatch)) {
      consumed.add(acceptedMatch);
      return convergedCanonicalAssistant(candidate, acceptedMatch);
    }
    return candidate;
  });
  return { messages, consumed };
}

/** The matching owner has proven one final. Retain the accepted request alias
 * without replacing native execution/lifecycle authority with the receipt run. */
export function convergedCanonicalAssistant(canonical: WorkspaceMessage, live: WorkspaceMessage) {
  return canonical.runId && live.runId && canonical.runId !== live.runId && canonical.transcriptSessionId
    ? { ...canonical, state: 'complete' as const, absorbedLiveIdentity: { messageId: live.id, runId: live.runId,
      canonicalRunId: canonical.runId, transcriptSessionId: canonical.transcriptSessionId } } : convergedTranscriptRepresentation(canonical, live);
}

/** Keep canonical continuity proof on the retained live row, never in a separate cache. */
export function withCanonicalAssistantPlacement(live: WorkspaceMessage, canonical: WorkspaceMessage): WorkspaceMessage {
  if (canonical.source !== 'history' || !canonical.transcriptSessionId || !canonical.displayPosition
    || !compatibleTurnOwners(live, canonical)) return live;
  if (live.displayPosition && (live.displayPosition.source !== canonical.displayPosition.source
    || live.displayPosition.rawSeq >= canonical.displayPosition.rawSeq)) return live;
  return { ...live, transcriptSessionId: canonical.transcriptSessionId, displayPosition: canonical.displayPosition };
}

export function liveAssistantHistoryPlacement(
  message: WorkspaceMessage,
  previous: WorkspaceMessage[],
  previousIndex: number,
  authoritativeLatest: WorkspaceMessage[],
  result: WorkspaceMessage[],
) {
  const timestamp = embeddedTimestampMilliseconds(message.timestamp);
  if (timestamp !== null) return { retain: true, timestamp, runBoundaryIndex: null };
  if (!untimestampedLiveAssistantHasPlacementAuthority(message, previous, previousIndex, authoritativeLatest)) {
    return { retain: false, timestamp: null, runBoundaryIndex: null };
  }
  return {
    retain: true,
    timestamp: null,
    runBoundaryIndex: ownedRunAssistantBoundaryIndex(result, message),
  };
}

export function embeddedTimestampMilliseconds(value: string | undefined) {
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function precedingUser(messages: WorkspaceMessage[], beforeIndex: number) {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') return messages[index];
  }
  return undefined;
}

function sameTurnUser(left: WorkspaceMessage, right: WorkspaceMessage | undefined) {
  if (!right || !compatibleTurnOwners(left, right)) return false;
  if (left.id === right.id) return true;
  return Boolean(left.idempotencyKey && right.idempotencyKey
    && submissionBase(left.idempotencyKey) === submissionBase(right.idempotencyKey));
}

function compatibleTurnOwners(left: WorkspaceMessage, right: WorkspaceMessage) {
  return left.sessionKey === right.sessionKey
    && (!left.transcriptSessionId || !right.transcriptSessionId || left.transcriptSessionId === right.transcriptSessionId)
    && (!left.runId || !right.runId || left.runId === right.runId);
}

function submissionBase(value: string) {
  return value.replace(/:(?:user|assistant)$/i, '');
}

function assistantRepresentationsOverlap(left: WorkspaceMessage, right: WorkspaceMessage) {
  if (right.role !== 'assistant' || !compatibleTurnOwners(left, right)) return false;
  if (left.asyncMessage || right.asyncMessage || left.asyncQuestion || right.asyncQuestion) return Boolean(left.sessionKey === right.sessionKey && left.asyncQuestion && left.asyncQuestion.itemId === right.asyncQuestion?.itemId);
  if (left.text === right.text) return true;
  const shorter = left.text.length <= right.text.length ? left.text : right.text;
  const longer = shorter === left.text ? right.text : left.text;
  return shorter.length > 0 && longer.startsWith(shorter);
}

function untimestampedLiveAssistantHasPlacementAuthority(
  message: WorkspaceMessage,
  previous: WorkspaceMessage[],
  previousIndex: number,
  authoritativeLatest: WorkspaceMessage[],
) {
  if (message.runId && authoritativeLatest.some((candidate) => candidate.runId === message.runId
    && (candidate.role === 'user' || candidate.role === 'assistant' || candidate.role === 'run'))) return true;
  for (let index = previousIndex - 1; index >= 0; index -= 1) {
    const role = previous[index]?.role;
    if (role === 'user') return true;
    if (role === 'assistant' || role === 'boundary') return false;
  }
  return true;
}

function ownedRunAssistantBoundaryIndex(result: WorkspaceMessage[], message: WorkspaceMessage) {
  if (!message.runId) return null;
  let promptIndex = -1;
  for (let index = 0; index < result.length; index += 1) {
    const candidate = result[index]!;
    if (candidate.role === 'user' && candidate.runId === message.runId) promptIndex = index;
  }
  if (promptIndex < 0) return null;
  let insertionIndex = promptIndex + 1;
  while (insertionIndex < result.length) {
    const candidate = result[insertionIndex]!;
    if (candidate.role === 'assistant' || candidate.role === 'user' || candidate.role === 'boundary') break;
    insertionIndex += 1;
  }
  return insertionIndex;
}

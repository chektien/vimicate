import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/**
 * A queued chat.send is acknowledged under its receipt run while the native
 * Codex turn records a different execution run. The saved prompt is the only
 * bridge: Gateway persists it under the receipt's exact submission key and the
 * native execution run. Equal prose alone never crosses two explicit runs, and
 * display adjacency is not proof because other runs and prompts interleave.
 *
 * The mapping must also be one-to-one in saved evidence. Another saved prompt
 * that the same execution could be answering makes the final ambiguous no
 * matter which live finals have arrived so far, so arrival order never picks.
 */
export function acceptedRequestFinalIndex(messages: WorkspaceMessage[], live: WorkspaceMessage) {
  if (live.role !== 'assistant' || live.source !== 'live' || live.state !== 'complete'
    || !live.sessionKey || !live.runId || live.id !== `live-chat-${live.runId}` || !plainReply(live)) return -1;
  const prompts = messages.filter(row => acceptedPrompt(row, live));
  if (prompts.length !== 1) return -1;
  const index = uniqueNativeFinalIndex(messages, prompts[0]!, live);
  return index >= 0 && !messages[index]!.absorbedLiveIdentity ? index : -1;
}

/**
 * Newly loaded saved evidence (an older page or a refreshed window) can make a
 * previously unique receipt alias ambiguous. Retire such an alias instead of
 * keeping an arrival-order choice. Absence of the original prompt is not
 * contrary evidence: the window may simply have evicted it.
 */
export function withoutAmbiguousAcceptedAliases(messages: WorkspaceMessage[]) {
  let changed = false;
  const result = messages.map((row, index) => {
    const alias = row.absorbedLiveIdentity;
    if (!alias?.canonicalRunId || row.source !== 'history' || row.role !== 'assistant') return row;
    const own = `${alias.runId}:user`;
    const prompts = messages.filter(candidate => candidate.role === 'user' && candidate.source === 'history'
      && candidate.sessionKey === row.sessionKey && candidate.idempotencyKey === own);
    // Reuse the original proof against the canonical row's current content.
    // Corrections may change that content, but must not change its ownership.
    const live: WorkspaceMessage = { ...row, source: 'live', id: alias.messageId, runId: alias.runId };
    const ambiguous = messages.some(candidate => candidate.idempotencyKey !== own && competingSavedPrompt(candidate, row))
      || prompts.length > 1 || prompts.length === 1 && (!acceptedPrompt(prompts[0]!, live)
        || uniqueNativeFinalIndex(messages, prompts[0]!, live) !== index);
    if (!ambiguous) return row;
    changed = true;
    const retired = { ...row };
    delete retired.absorbedLiveIdentity;
    return retired;
  });
  return changed ? result : messages;
}

function uniqueNativeFinalIndex(messages: WorkspaceMessage[], prompt: WorkspaceMessage, live: WorkspaceMessage) {
  const finals = messages.flatMap((row, index) => nativeFinalForPrompt(row, prompt, live) ? [index] : []);
  if (finals.length !== 1) return -1;
  const final = messages[finals[0]!]!;
  return messages.some(row => row !== prompt && competingSavedPrompt(row, final)) ? -1 : finals[0]!;
}

function acceptedPrompt(row: WorkspaceMessage, live: WorkspaceMessage) {
  return row.role === 'user' && row.source === 'history' && row.sessionKey === live.sessionKey
    && row.idempotencyKey === `${live.runId}:user`
    && Boolean(row.runId) && row.runId !== live.runId
    // Client receipt lineage is optional; when present it must agree.
    && (row.inputReceiptRunId === undefined || row.inputReceiptRunId === live.runId)
    && row.inputAcceptedAtMs !== undefined && Boolean(row.transcriptSessionId)
    && (!live.transcriptSessionId || live.transcriptSessionId === row.transcriptSessionId)
    && Boolean(row.displayPosition) && !row.displayPosition?.activity;
}

function nativeFinalForPrompt(row: WorkspaceMessage, prompt: WorkspaceMessage, live: WorkspaceMessage) {
  return row.role === 'assistant' && row.source === 'history' && plainReply(row)
    && row.runId === prompt.runId && row.text === live.text
    && row.sessionKey === prompt.sessionKey && row.transcriptSessionId === prompt.transcriptSessionId
    && Boolean(row.idempotencyKey?.startsWith('codex-app-server:') && row.idempotencyKey.endsWith(':assistant'))
    && Boolean(row.displayPosition) && !row.displayPosition?.activity
    && row.displayPosition?.source === prompt.displayPosition?.source
    && row.displayPosition!.rawSeq > prompt.displayPosition!.rawSeq;
}

/** Any other saved input of the same execution and generation that is not
 * provably after the final could own it. A missing or foreign native position
 * cannot be ordered, so it also counts. */
function competingSavedPrompt(row: WorkspaceMessage, final: WorkspaceMessage) {
  if (row.role !== 'user' || row.source !== 'history' || row.sessionKey !== final.sessionKey
    || row.transcriptSessionId !== final.transcriptSessionId || !row.runId || row.runId !== final.runId) return false;
  const position = row.displayPosition;
  return !position || position.activity || position.source !== final.displayPosition?.source
    || position.rawSeq < final.displayPosition.rawSeq;
}

function plainReply(row: WorkspaceMessage) {
  return Boolean(row.text.trim()) && row.state !== 'streaming' && row.state !== 'error'
    && !row.attachments?.length && !row.recovery && !row.asyncMessage && !row.asyncQuestion
    && !row.asyncQuestionReplyToId && !row.asyncQuestionRestartRecovery && !row.internalEvent;
}

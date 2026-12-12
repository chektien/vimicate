import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { runFailureNoticeText } from './promptDeliveryNotice';
import { timestamp as messageTimeMs } from '../transcript/claudePostSendRecap';
import { isScheduledRunInput } from '../workspace/transcriptMetadata';

export function runElapsedDescription(elapsedMs: number) {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60); const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60); const remainingMinutes = minutes % 60;
  return remainingMinutes === 0 ? `${hours}h` : `${hours}h ${remainingMinutes}m`;
}

const PENDING_FINAL_TEXT = '… run completed · final answer pending';

export function runLifecycleMessageID(sessionKey: string, runId: string) {
  return `live-run-${runId || `session-${stableHash(sessionKey)}`}`;
}

export function completedRunMessage(sessionKey: string, runId: string, elapsedMs: number): WorkspaceMessage {
  return { id: runLifecycleMessageID(sessionKey, runId), role: 'run', text: `✓ done in ${runElapsedDescription(elapsedMs)}`, state: 'complete', runId, sessionKey, source: 'live', asyncQuestionRunOutcome: 'successful' };
}

export function pendingFinalRunMessage(sessionKey: string, runId: string): WorkspaceMessage {
  return { id: runLifecycleMessageID(sessionKey, runId), role: 'run', text: PENDING_FINAL_TEXT, state: 'streaming', runId, sessionKey, source: 'live' };
}

/** Pending-final UI belongs only to the session's currently tracked run. */
export function reconcileOwnedPendingFinal(messages: WorkspaceMessage[], sessionKey: string, runId: string, ownsRun: boolean) {
  const pending = pendingFinalRunMessage(sessionKey, runId);
  if (ownsRun) return reconcileCompletedRunMessage(messages, pending);
  // Retire a stale pending notice, never a verified completion from an older run.
  return messages.filter(message => !(message.id === pending.id && message.sessionKey === sessionKey
    && message.state === 'streaming' && message.text === pending.text));
}

export function failedRunMessage(sessionKey: string, runId: string, elapsedMs: number, detail: string): WorkspaceMessage {
  const reason = detail.trim() || 'run failed';
  return {
    id: runLifecycleMessageID(sessionKey, runId),
    role: 'error',
    runFailure: 'runtime',
    text: runFailureNoticeText(reason, { label: `● failed after ${runElapsedDescription(elapsedMs)}`, background: runId.startsWith('announce:'), runId }),
    state: 'error',
    runId,
    sessionKey,
    source: 'live',
  };
}

export function reconcileCompletedRunMessage(messages: WorkspaceMessage[], completion: WorkspaceMessage) {
  const index = messages.findIndex((message) => message.id === completion.id);
  if (index < 0) return [...messages, completion];
  return messages.map((message, candidateIndex) => candidateIndex === index ? runFooterFromEnd(message, completion) : message);
}

/**
 * A run's witnessed end on its own lifecycle row. The projection shows a plain
 * end as a run row and an end that carries a reason as an error row, both in
 * state `complete`. A failure or incomplete notice is in state `error`, and a
 * start, other phase or pending-final footer is streaming, so none is an end.
 */
export function isWitnessedRunEnd(row: WorkspaceMessage) {
  return Boolean(row.runId) && row.id === `live-run-${row.runId}` && row.state === 'complete'
    && (row.role === 'run' || row.role === 'error' && row.text.startsWith('end · '));
}

/** A run's pending-final footer, whose time and generation came from its end. */
export function isPendingFinalFooter(row: WorkspaceMessage) {
  return row.role === 'run' && row.state === 'streaming' && row.text === PENDING_FINAL_TEXT;
}

/**
 * Builds the formatted footer that replaces a run's lifecycle row. When that
 * row is this run's witnessed end, with or without a reason, the footer keeps
 * every field later readers prove from: the end time, the generation, the
 * abort veto and the terminal reply. A pending-final footer built from an end
 * carries them on to the eventual completion. A start or any other row of the
 * run is no end, so its time and generation never reach the footer. Another
 * thread's row lends nothing, not even its terminal reply.
 */
export function runFooterFromEnd(previous: WorkspaceMessage, completion: WorkspaceMessage): WorkspaceMessage {
  const ownRun = previous.id === completion.id && Boolean(previous.runId) && previous.runId === completion.runId
    && previous.sessionKey === completion.sessionKey;
  const end = ownRun && (isWitnessedRunEnd(previous) || isPendingFinalFooter(previous));
  const reply = ownRun ? previous.terminalReplyText : undefined;
  return { ...completion, ...(reply ? { terminalReplyText: reply } : {}),
    ...((end || reply) && previous.transcriptSessionId ? { transcriptSessionId: previous.transcriptSessionId } : {}),
    ...(end && previous.timestamp ? { timestamp: previous.timestamp } : {}),
    ...(end && previous.runAborted ? { runAborted: true as const } : {}) };
}

export function reconcileAuthoritativeActiveRunLifecycle(messages: WorkspaceMessage[], sessionKey: string, activeRunId: string) {
  if (!sessionKey || !activeRunId) return messages;
  const retained = messages.filter((message) => !(
    message.source === 'live'
    && message.sessionKey === sessionKey
    && message.runId
    && message.runId !== activeRunId
    && message.id === runLifecycleMessageID(sessionKey, message.runId)
    && (message.text === '… run completed · final answer pending'
      || /^● incomplete after .* · run finished without a final answer$/.test(message.text))
  ));
  return retained.length === messages.length ? messages : retained;
}

export function removeUnansweredRunLifecycle(messages: WorkspaceMessage[], sessionKey: string, runId: string) {
  const id = runLifecycleMessageID(sessionKey, runId);
  return messages.filter((message) => message.id !== id);
}

/**
 * Gateway history does not consistently retain runId on its durable assistant
 * row. Accept that canonical final only when it is structurally inside the
 * turn opened by this run's accepted prompt. This deliberately refuses an
 * older answer, an answer beyond a newer prompt/boundary or any other row that
 * opens a turn, and progress-only narration/tool rows. The Gateway can save
 * that prompt with only its submission key `<run>:user`, which names the run
 * unless a runId disagrees. Such a prompt, and any queued one, keeps its
 * accepted place while its run takes it later, so a predecessor's reply can
 * sort after it. Its reply must then be stamped no earlier than the run took
 * the prompt, less a 2 s clock skew, and a row without that time is refused.
 */
export function hasRenderedAssistantFinalForRun(messages: WorkspaceMessage[], runId: string) {
  if (messages.some((message) => hasFinalAssistantContent(message) && (!runId || message.runId === runId))) return true;
  if (!runId) return false;
  const promptIndex = messages.findLastIndex(message => isRunPrompt(message, runId));
  if (promptIndex < 0) return false;
  const taken = replyFloorMs(messages[promptIndex]!);
  for (let index = promptIndex + 1; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (opensAnotherTurn(message, runId)) return false;
    if (!message.runId && hasFinalAssistantContent(message) && stampedAfter(message, taken)) return true;
  }
  return false;
}

const CLOCK_SKEW_MS = 2_000;

/** A key-only or queued prompt's reply floor: the time the run took it, `null` when unknown. A run-tagged prompt has none. */
function replyFloorMs(prompt: WorkspaceMessage) {
  return !prompt.runId || prompt.inputRecordedAtMs !== undefined ? promptTakenAtMs(prompt) : undefined;
}

function stampedAfter(message: WorkspaceMessage, floor: number | null | undefined) {
  if (floor === undefined) return true;
  const at = messageTimeMs(message);
  return floor !== null && at !== null && at >= floor - CLOCK_SKEW_MS;
}

/** The accepted prompt of this run, by its run or, without one, its submission key. */
export function isRunPrompt(message: WorkspaceMessage, runId: string) {
  return Boolean(runId) && message.role === 'user'
    && (message.runId ? message.runId === runId : message.idempotencyKey === `${runId}:user`);
}

/**
 * The row that answers this run: the last assistant row that settles it, not
 * the first. A page can hold an earlier message of the same run, or a reply
 * without a run inside its still-open turn, before the run's final message.
 */
export function runFinalRow(messages: WorkspaceMessage[], runId: string) {
  const first = messages.findIndex((_message, index) => hasRenderedAssistantFinalForRun(messages.slice(0, index + 1), runId));
  if (first < 0) return undefined;
  let final = messages[first]!;
  // A reply without a run belongs to the run only inside the turn its prompt opened, closed by any
  // later turn even before the run's own message, and stamped no earlier than a queued prompt was taken.
  let open = false; let floor: number | null | undefined;
  for (const [index, message] of messages.entries()) {
    const later = index > first && hasFinalAssistantContent(message);
    if (isRunPrompt(message, runId)) { open = true; floor = replyFloorMs(message); }
    else if (message.runId === runId) { if (later) final = message; }
    else if (opensAnotherTurn(message, runId)) open = false;
    else if (later && open && !message.runId && stampedAfter(message, floor)) final = message;
  }
  return final;
}

/** Whether a row after this run's prompt opens another turn, so no later reply without a run is its final. */
export function runTurnClosed(messages: WorkspaceMessage[], runId: string) {
  const promptIndex = messages.findLastIndex(message => isRunPrompt(message, runId));
  return promptIndex >= 0 && messages.slice(promptIndex + 1).some(message => opensAnotherTurn(message, runId));
}

/**
 * A prompt or a boundary, another submission's `<run>:user` key, or an input
 * row not of this run. Exec and inter-session wakes are each the input of the
 * turn they open, with or without a run. A system row opens a turn when the
 * Gateway committed it as one: a run, a position, a submission key, restart
 * recovery or the scheduler headline. Claude CLI harness context is imported
 * with none of those, so a mid-turn summary is read through.
 */
function opensAnotherTurn(message: WorkspaceMessage, runId: string) {
  if (message.role === 'user' || message.role === 'boundary') return true;
  const key = message.idempotencyKey ?? '';
  if (key.endsWith(':user') && key !== `${runId}:user`) return true;
  if (message.runId ? message.runId === runId : key === `${runId}:user`) return false;
  if (message.internalEvent) return true;
  return message.role === 'system' && Boolean(message.runId || message.displayPosition || key
    || message.asyncQuestionRestartRecovery || isScheduledRunInput(message));
}

function promptTakenAtMs(prompt: WorkspaceMessage) {
  const accepted = messageTimeMs(prompt);
  return accepted === null ? null : Math.max(accepted, prompt.inputRecordedAtMs ?? accepted);
}

function hasFinalAssistantContent(message: WorkspaceMessage) {
  // Run completion can precede its final chat frame. A visible cumulative
  // fragment must not retire the owner still confirming that missing final.
  return message.role === 'assistant' && !message.asyncMessage && !message.asyncQuestion && message.state !== 'streaming'
    && Boolean(message.text.trim() || message.attachments?.length || message.omittedAttachments?.length);
}

function stableHash(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 0x01000193); }
  return (hash >>> 0).toString(36);
}

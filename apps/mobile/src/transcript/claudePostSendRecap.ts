import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/** Claude writes its own end_turn text seconds after a final send. */
const RECAP_WINDOW_MS = 300_000;

/** Once a final send is the run's delivered reply, OpenClaw replaces the CLI's
 * visible final text with it and never delivers Claude's own end_turn text.
 * Only that undelivered text qualifies: exactly one plain native end_turn of
 * the sending CLI session, inside the uninterrupted mirror-to-result window,
 * with no run or position of its own. Anything else stays a reply. */
export function postSendNativeRecap(messages: WorkspaceMessage[], mirror: WorkspaceMessage, result: WorkspaceMessage) {
  const start = timestamp(mirror), end = timestamp(result);
  if (start === null || end === null || end <= start || end - start > RECAP_WINDOW_MS) return undefined;
  const between = windowRows(messages, mirror, result, start, end);
  if (between.some(row => row.role === 'user' || row.role === 'boundary')) return undefined;
  const replies = between.filter(row => row.role === 'assistant');
  const recap = replies.length === 1 ? replies[0]! : undefined;
  if (!recap || !nativeRecap(recap, mirror, start, end)) return undefined;
  return soleFinalSend(messages, mirror, recap, start, false) ? recap : undefined;
}

/** A delivered final send can leave no CLI result row at all, so nothing
 * from the CLI closes the turn. For a mirror without a delivery descriptor,
 * the native call must have said `final: true` itself, and the run needs an
 * independent closing boundary on the page: a later positioned prompt of a
 * different admitted run, or the run's own witnessed live completion. The
 * history footer is no evidence, since it is built from this very end_turn. */
export function unresultedPostSendRecap(messages: WorkspaceMessage[], mirrors: WorkspaceMessage[]) {
  const mirror = mirrors.length === 1 ? mirrors[0]! : undefined;
  const runId = mirror?.runId, start = mirror ? timestamp(mirror) : null;
  // A descriptor that says final:true waits for its own receipt proof, and one
  // that says false is a progress send. Only a mirror projection marked as
  // descriptor-less qualifies. A cached copy without that mark never does.
  if (!mirror || !runId || start === null || mirror.role !== 'assistant' || !mirror.displayPosition
    || mirror.deliveryProvenance?.kind !== 'message-tool' || mirror.deliveryProvenance.descriptorAbsent !== true
    || mirror.deliveryProvenance.final !== undefined
    || !plainDelivery(mirror) || !mirror.idempotencyKey?.startsWith(`${runId}:message-tool:`)) return undefined;
  const thread = (row: WorkspaceMessage) => !row.sessionKey || row.sessionKey === mirror.sessionKey;
  // Any other saved delivery of the run (a result of any text, another
  // mirror), or a run that failed, was aborted or is still going, refuses.
  if (messages.some(row => row !== mirror && thread(row) && (
    row.deliveryProvenance?.runId === runId
    || row.cliProvenance?.kind === 'claude-aggregate' && row.cliProvenance.runId === runId
    || row.idempotencyKey?.startsWith(`${runId}:message-tool:`)
    || row.runId === runId && (row.role === 'error' || row.state === 'error' || row.state === 'streaming' || Boolean(row.runFailure || row.runAborted))))) return undefined;
  const { prompt, footer } = closingBoundaries(messages, mirror, runId);
  // A refresh drops the run's streaming footer but keeps this mark on the
  // mirror. Only the run's own witnessed completion lifts it.
  if (mirror.runStillActive && !footer) return undefined;
  for (const close of [...prompt, ...footer ? [footer] : []]) {
    const end = timestamp(close);
    if (end === null || end <= start) continue;
    const between = windowRows(messages, mirror, close, start, end);
    const replies = between.filter(row => row.role === 'assistant');
    const recap = replies.length === 1 ? replies[0]! : undefined;
    // Anything another turn wrote fences the window: a prompt, boundary,
    // failure or internal wake input (cron, exec completion or inter-session,
    // with or without a run), a row of another run, a footer not of this run
    // (other than the one history derives from this very recap), or another
    // delivery. A woken turn's reply is never this recap.
    if (!recap || between.some(row => row.role === 'user' || row.role === 'boundary' || row.role === 'error' || row.role === 'system' || row.internalEvent
      || row.runId && row.runId !== runId || row.role === 'run' && row.runId !== runId && row.id !== `history-run-${recap.id}`
      || row.idempotencyKey?.includes(':message-tool:') || row.deliveryProvenance)) continue;
    if (recap.sessionKey !== mirror.sessionKey
      || !nativeRecap(recap, mirror, start, Math.min(end, start + RECAP_WINDOW_MS))) continue;
    if (soleFinalSend(messages, mirror, recap, start, true)) return recap;
  }
  return undefined;
}

/** The next positioned prompt of the same thread and generation, when an
 * admitted different run took it (never a queued or steered input for this
 * run), and this run's witnessed live completion footer. A prompt's run is
 * the prefix of its `<run>:user` key, since history rows of positioned
 * prompts carry no run of their own. Any steer is input to a running turn,
 * never an independent admitted run, so a prompt with a steer target refuses
 * even when it also carries a run and key of its own. */
function closingBoundaries(messages: WorkspaceMessage[], mirror: WorkspaceMessage, runId: string) {
  const position = mirror.displayPosition!;
  const next = messages.filter(row => row.role === 'user' && row.source === 'history' && row.sessionKey === mirror.sessionKey
    && row.transcriptSessionId === mirror.transcriptSessionId && row.displayPosition?.source === position.source
    && row.displayPosition.rawSeq > position.rawSeq)
    .reduce<WorkspaceMessage | undefined>((first, row) => !first || row.displayPosition!.rawSeq < first.displayPosition!.rawSeq ? row : first, undefined);
  const key = next?.idempotencyKey ?? '', run = key.endsWith(':user') ? key.slice(0, -':user'.length) : '';
  const prompt = next && run && run !== runId && (!next.runId || next.runId === run) && !next.steerTargetRunId
    && !next.inputQueueState && !next.inputPendingId && !next.inputReceiptRunId ? [next] : [];
  // The live completion must name the mirror's generation, and an aborted end is never a close.
  const footers = messages.filter(row => row.id === `live-run-${runId}` && row.role === 'run' && row.state === 'complete'
    && row.runId === runId && row.sessionKey === mirror.sessionKey && !row.runAborted
    && Boolean(mirror.transcriptSessionId) && row.transcriptSessionId === mirror.transcriptSessionId);
  return { prompt, footer: footers.length === 1 ? footers[0] : undefined };
}

/** Rows that may share the thread, after the mirror and up to the closing
 * row, by time or by loaded order. An unscoped row, such as an optimistic
 * prompt, may belong to this thread. */
function windowRows(messages: WorkspaceMessage[], mirror: WorkspaceMessage, close: WorkspaceMessage, start: number, end: number) {
  const from = messages.indexOf(mirror), to = messages.indexOf(close);
  return messages.filter((row, index) => {
    if (row === mirror || row === close || row.sessionKey && row.sessionKey !== mirror.sessionKey) return false;
    const time = timestamp(row);
    return time !== null && time > start && time <= end || index > from && index < to;
  });
}

/** A plain history end_turn with native identity and no run or position of
 * its own, in the mirror's generation, strictly after the mirror. */
function nativeRecap(recap: WorkspaceMessage, mirror: WorkspaceMessage, start: number, latest: number) {
  const native = recap.cliProvenance, time = timestamp(recap);
  return native?.kind === 'claude-native' && Boolean(recap.cliEndTurn) && recap.source === 'history'
    && recap.transcriptSessionId === mirror.transcriptSessionId && !recap.runId && !recap.displayPosition
    && recap.id === native.externalId && time !== null && time > start && time <= latest && plainDelivery(recap)
    && recap.text.trim() !== mirror.text.trim();
}

/** The thread's native CLI sessions sent the mirror's text exactly once in
 * this turn, after its latest prompt or boundary and at most five minutes
 * before the mirror, and that one send was the recap session's own and final.
 * Every send of the text counts first, from any session, final or not, so a
 * failed final retried as progress is two sends. `explicit` demands the
 * call's own `final: true` argument. Any failed result of the recap's session
 * from the send to the recap refuses, paired or not, since a saved call row
 * carries no call id to pair it with its own result. */
function soleFinalSend(messages: WorkspaceMessage[], mirror: WorkspaceMessage, recap: WorkspaceMessage, start: number, explicit: boolean) {
  const native = recap.cliProvenance;
  if (native?.kind !== 'claude-native') return false;
  const opened = Math.max(start - RECAP_WINDOW_MS, ...messages.flatMap(row => {
    const time = timestamp(row);
    return (row.role === 'user' || row.role === 'boundary') && (!row.sessionKey || row.sessionKey === mirror.sessionKey)
      && time !== null && time <= start ? [time] : [];
  }));
  const threadNative = (row: WorkspaceMessage) => row.cliProvenance?.kind === 'claude-native' && (!row.sessionKey || row.sessionKey === mirror.sessionKey);
  const own = (row: WorkspaceMessage) => threadNative(row) && row.cliProvenance?.kind === 'claude-native' && row.cliProvenance.sessionId === native.sessionId;
  const sends = messages.filter(row => {
    const time = timestamp(row);
    return threadNative(row) && row.tool?.messageSend?.text === mirror.text.trim() && (time === null || time > opened && time <= start);
  });
  const send = sends.length === 1 ? sends[0]! : undefined, args = send?.tool?.messageSend, sentAt = send ? timestamp(send) : null;
  if (!send || !args || sentAt === null || !own(send) || send.role !== 'tool' || send.source !== 'history' || send.sessionKey !== mirror.sessionKey
    || send.transcriptSessionId !== mirror.transcriptSessionId || args.final !== true || explicit && args.explicitFinal !== true) return false;
  const latest = timestamp(recap)!;
  return !messages.some(row => {
    const time = timestamp(row);
    return own(row) && row.role === 'tool' && row.state === 'error' && (time === null || time >= sentAt && time <= latest);
  });
}

export function plainDelivery(row: WorkspaceMessage, ownMedia = false) {
  return Boolean(row.text.trim()) && (ownMedia || !row.attachments?.length) && !row.recovery
    && row.state !== 'streaming' && row.state !== 'error'
    && !row.asyncQuestion && !row.asyncMessage && !row.asyncQuestionReplyToId
    && !row.asyncQuestionAnswerText && !row.asyncQuestionRestartRecovery && !row.internalEvent;
}

export function timestamp(row: WorkspaceMessage) {
  if (!row.timestamp) return null;
  const value = Number(row.timestamp);
  if (Number.isFinite(value)) return value >= 0 ? value : null;
  const parsed = Date.parse(row.timestamp);
  return Number.isFinite(parsed) ? parsed : null;
}

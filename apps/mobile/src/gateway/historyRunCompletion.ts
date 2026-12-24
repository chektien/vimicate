import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { runElapsedDescription } from './runCompletionMessage';

/**
 * Canonical chat history has timestamped user/assistant boundaries but does
 * not persist Vimicate's transient lifecycle row. Reconstruct the native-like
 * completion footer from those authoritative timestamps and discard orphaned
 * live `start` rows that survived a relaunch.
 */
export function withHistoryRunCompletions(input: WorkspaceMessage[], previous: readonly WorkspaceMessage[] = []) {
  const messages = withRunStillActive(input, previous).filter((message) => !(message.role === 'run' && message.state === 'streaming'));
  const output: WorkspaceMessage[] = [];
  let index = 0;
  while (index < messages.length) {
    const first = messages[index]!;
    if (first.role !== 'user') {
      output.push(first); index += 1;
      // The turn's prompt gave the footer its time. Once that left the window,
      // only the footer shown before can say it.
      const footer = first.role === 'assistant' && turnEnds(messages, index) ? previous.find(row => row.id === `history-run-${first.id}`
        && row.sessionKey === first.sessionKey && row.transcriptSessionId === first.transcriptSessionId) : undefined;
      if (footer && !output.some(row => row.role === 'user')) output.push(footer);
      continue;
    }
    let end = index + 1;
    let sessionKey = first.sessionKey;
    let generation = first.transcriptSessionId;
    while (end < messages.length) {
      const next = messages[end]!;
      if (next.role === 'user' || next.role === 'boundary'
        || sessionKey && next.sessionKey && sessionKey !== next.sessionKey
        || generation && next.transcriptSessionId && generation !== next.transcriptSessionId) break;
      sessionKey ||= next.sessionKey;
      generation ||= next.transcriptSessionId;
      end += 1;
    }
    const turn = messages.slice(index, end);
    output.push(...turn);
    const final = [...turn].reverse().find((message) => message.role !== 'run' && !carriesNoAnswer(message));
    const alreadyCompleted = turn.some((message) => message.role === 'run' && message.state === 'complete');
    const startedAt = timestampMilliseconds(first.timestamp);
    const endedAt = final?.role === 'assistant' ? timestampMilliseconds(final.timestamp) : null;
    // A still-streaming live answer is not a finished turn: windows merge live
    // rows, and a mid-run first-words row once produced "✓ done in 18s".
    if (!alreadyCompleted && final?.role === 'assistant' && final.state !== 'streaming' && !final.asyncMessage && !final.asyncQuestion
      && (final.cliProvenance?.kind !== 'claude-native' || final.cliEndTurn === true)
      && startedAt !== null && endedAt !== null && endedAt >= startedAt) {
      output.push({
        id: `history-run-${final.id}`,
        role: 'run',
        text: `✓ done in ${runElapsedDescription(endedAt - startedAt)}`,
        state: 'complete',
        source: 'history',
        ...(final.sessionKey || first.sessionKey ? { sessionKey: final.sessionKey || first.sessionKey } : {}),
        ...(generation ? { transcriptSessionId: generation } : {}),
        ...(final.runId ? { runId: final.runId } : {}),
        ...(final.timestamp ? { timestamp: final.timestamp } : {}),
      });
    }
    index = end;
  }
  return output;
}

/**
 * Dropping a streaming lifecycle row would erase the only transcript witness
 * that its run is still going. Each message-tool mirror of that run keeps the
 * witness instead, carried from the rows a merge replaced, until the run's own
 * witnessed live completion in the mirror's generation (never an aborted end).
 * The cache serializer writes it too, since a restore drops the streaming row.
 */
export function withRunStillActive(input: WorkspaceMessage[], previous: readonly WorkspaceMessage[]) {
  const key = (row: WorkspaceMessage) => `${row.sessionKey ?? ''}\u0000${row.runId}`;
  const running = new Set([...input.filter(row => row.role === 'run' && row.state === 'streaming' && row.runId),
    ...[...previous, ...input].filter(row => row.runStillActive && row.runId)].map(key));
  if (!running.size) return input;
  return input.map((row) => {
    if (row.source !== 'history' || !row.runId || !row.idempotencyKey?.startsWith(`${row.runId}:message-tool:`)) return row;
    const finished = input.some(other => other.id === `live-run-${row.runId}` && other.role === 'run' && other.state === 'complete'
      && other.runId === row.runId && other.sessionKey === row.sessionKey && !other.runAborted
      && Boolean(row.transcriptSessionId) && other.transcriptSessionId === row.transcriptSessionId);
    const active = running.has(key(row)) && !finished;
    if (active === Boolean(row.runStillActive)) return row;
    if (active) return { ...row, runStillActive: true as const };
    const { runStillActive: _active, ...settled } = row;
    return settled;
  });
}

function turnEnds(messages: WorkspaceMessage[], index: number) {
  const next = messages[index]?.role;
  return next === undefined || next === 'user' || next === 'boundary';
}

/** A settled assistant row with nothing to read, such as one whose only content was reasoning. */
function carriesNoAnswer(message: WorkspaceMessage) {
  return message.role === 'assistant' && message.state !== 'streaming' && !message.asyncMessage && !message.asyncQuestion
    && !message.text.trim() && !message.attachments?.length && !message.omittedAttachments?.length;
}

function timestampMilliseconds(value: string | undefined) {
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric < 100_000_000_000 ? numeric * 1000 : numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

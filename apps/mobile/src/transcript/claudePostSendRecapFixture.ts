import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { projectRegisteredGatewayEvent } from '../gateway/gatewayEventProjection';
import { flushBufferedLiveMessages, LiveMessagePublicationBuffer } from '../gateway/liveMessagePublication';
import { reconcileLiveRunTerminal } from '../gateway/runCompletionPublication';
import { latestPresentationWindow } from '../gateway/historyWindow';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Synthetic copy of the legacy shape with no CLI result row: a native Claude
// step sends the reply with an explicit final:true, Gateway mirrors it at seq
// N, Claude writes its own end_turn text seconds later, and the next
// positioned prompt (seq N+1) belongs to a different run. As in live history,
// positioned prompts carry no run of their own, only a `<run>:user` key.
export const sessionKey = 'agent:main:dashboard:unresulted-fixture';
export const sessionId = '12121212-1212-4212-8212-121212121212';
export const cliSessionId = '34343434-3434-4434-8434-343434343434';
export const otherGeneration = '78787878-7878-4878-8878-787878787878';
export const runId = 'unresulted-run', nextRun = 'unresulted-next-run';
export const answer = 'The draft is saved in the shared folder and the reviewer has the link.';
export const recap = 'I told the user where the draft is and that the reviewer can open it.';
export const at = 1_794_100_000_000;
export type Raw = Record<string, unknown> & { content: unknown; __openclaw: Record<string, unknown> };
export type Options = { final?: boolean | null; descriptor?: boolean; next?: boolean; recapAt?: number; nextRunId?: boolean };

export function turn(options: Options = {}): Raw[] {
  const args = { action: 'send', message: answer, ...(options.final === null ? {} : { final: options.final ?? true }) };
  return [
    { role: 'user', content: [{ type: 'text', text: 'Save the draft and share it.' }], timestamp: at - 20_000, idempotencyKey: `${runId}:user`,
      __openclaw: { id: 'prompt', transcriptPosition: { source: 'fixture-source', rawSeq: 237 }, seq: 237 } },
    { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason: 'tool_use', timestamp: at,
      content: [
        { type: 'toolcall', id: 'toolu', name: 'mcp__openclaw__message', arguments: args },
        { type: 'tool_result', tool_use_id: 'toolu', name: 'mcp__openclaw__message', content: [{ type: 'text', text: 'Sent visible reply.' }] },
      ],
      __openclaw: { id: 'native-send', importedFrom: 'claude-cli', cliSessionId, externalId: 'native-send' } },
    { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', model: 'delivery-mirror', stopReason: 'stop', timestamp: at + 42,
      content: [{ type: 'text', text: answer }], idempotencyKey: `${runId}:message-tool:fingerprint:mcp-request`,
      ...(options.descriptor ? { openclawDeliveryMirror: { kind: 'message-tool-source-reply', final: options.final ?? true } } : {}),
      __openclaw: { id: 'mirror', runId, recordTimestampMs: at + 45, transcriptPosition: { source: 'fixture-source', rawSeq: 238 }, seq: 238 } },
    { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason: 'end_turn', timestamp: options.recapAt ?? at + 2_311,
      content: [{ type: 'text', text: recap }],
      __openclaw: { id: 'native-end', importedFrom: 'claude-cli', cliSessionId, externalId: 'native-end' } },
    ...(options.next === false ? [] : [
      { role: 'user', content: [{ type: 'text', text: 'Thanks. Next, the summary.' }], timestamp: at + 37_924_000, idempotencyKey: `${nextRun}:user`,
        __openclaw: { id: 'next-prompt', ...(options.nextRunId ? { runId: nextRun } : {}), transcriptPosition: { source: 'fixture-source', rawSeq: 239 }, seq: 239 } },
    ]),
  ];
}

export const project = (raw: unknown[] = turn()) => messagesFromPayload({ sessionKey, sessionId, messages: raw });
export const replies = (rows: WorkspaceMessage[]) => projectTranscriptDisplayGroups(rows)
  .filter(row => row.role === 'assistant' || row.role === 'narration').map(row => `${row.role}:${row.text}`);
export const rendered = (rows: WorkspaceMessage[]) => [...new Map(buildVisibleTranscriptRenderRows(projectTranscriptDisplayGroups(rows), new Set())
  .filter(row => row.message.role === 'assistant' || row.message.role === 'narration').map(row => [row.message.id, `${row.message.role}:${row.message.text}`])).values()];
export const restore = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));
export const demoted = [`assistant:${answer}`, `narration:${recap}`];
export const doubled = [`assistant:${answer}`, `assistant:${recap}`];
export const withoutNext = (rows: WorkspaceMessage[]) => rows.filter(row => row.id !== 'next-prompt');
export const replaceAt = (raw: Raw[], index: number, patch: (row: Raw) => Raw) => raw.map((row, i) => i === index ? patch(row) : row);
export const meta = (row: Raw, patch: Record<string, unknown>) => ({ ...row, __openclaw: { ...row.__openclaw, ...patch } });
export const lifecycle = (phase: string, ts: number, extra: Record<string, unknown> = {}) => ({ stream: 'lifecycle', ts, data: { phase, ...extra } });

/** Publishes one Gateway event through the real live publication owners. */
export function receive(rows: WorkspaceMessage[], payload: Record<string, unknown>, run = runId, event = 'agent') {
  const projected = projectRegisteredGatewayEvent({ event, payload: { sessionKey, sessionId, runId: run, ...payload } }, [{ sessionKey, path: '', agentRuntime: 'claude-cli' }]);
  if (!projected) throw new Error(`unprojected ${event} event`);
  const buffer = new LiveMessagePublicationBuffer(); buffer.enqueue(projected.message);
  flushBufferedLiveMessages(buffer, (_key, action) => { rows = action(rows); });
  return rows;
}

/** The workspace's terminal settlement after a live end is published: the
 * same updater step that writes the formatted footer over the projected end. */
export function settle(rows: WorkspaceMessage[], run = runId, state: { unanswered?: boolean; ownsRun?: boolean } = {}) {
  return latestPresentationWindow(reconcileLiveRunTerminal(rows, sessionKey, run,
    { phase: 'completed', incomplete: false, unanswered: state.unanswered ?? false, ownsRun: state.ownsRun ?? true, elapsedMs: 22_500 }));
}

/** Display ids whose presented role differs from the stored one. */
export function changedRoles(rows: WorkspaceMessage[]) {
  const roles = new Map(rows.map(row => [row.id, row.role]));
  return projectTranscriptDisplayGroups(rows).filter(row => roles.has(row.id) && roles.get(row.id) !== row.role).map(row => row.id);
}

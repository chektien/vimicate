import { describe, expect, it } from 'vitest';
import { projectGatewayEvent, upsertLiveMessage } from '../gateway/gatewayEventProjection';
import { mergeLatestHistory } from '../gateway/historyPagination';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// A redacted replay of the frame sequence captured from live Live Voice probes on
// 2026.11.7 (GLM and Opus probe threads, consult runs only): ids, text and
// timestamps are synthetic, and no other session's frames are included. The
// embedded consult reports tool work as `item` frames, not `tool` frames.
const KEY = 'agent:main:live-voice-probe-example';
const SESSION = '00000000-0000-4000-8000-0000000000aa';
const RUN = 'talk-realtime-relay-consult-00000000-0000-4000-8000-000000000001';
const CALL = 'call_example_date';
const NESTED = 'tool_call:call_example_outer:0000:exec:1';

const agent = (seq: number, stream: string, data: Record<string, unknown>, runId = RUN) => ({ event: 'agent', payload: { runId, sessionKey: KEY, sessionId: SESSION, agentId: 'main', stream, data, seq, ts: 1_795_000_000_000 + seq } });
const chat = (seq: number, state: string, extra: Record<string, unknown>) => ({ event: 'chat', payload: { runId: RUN, sessionKey: KEY, agentId: 'main', seq, state, ...extra } });
const item = (seq: number, callId: string, phase: string, status: string, meta: string, extra: Record<string, unknown> = {}) =>
  agent(seq, 'item', { itemId: `tool:${callId}`, toolCallId: callId, name: 'exec', kind: 'tool', phase, title: `Exec ${meta}`, status, meta, commandBearing: true, ...extra });

const frames = [
  agent(1, 'lifecycle', { phase: 'start', startedAt: 1_795_000_000_001 }),
  agent(2, 'lifecycle', { phase: 'model', provider: 'opencode', model: 'glm-5.3' }),
  agent(3, 'thinking', { text: 'Run', delta: 'Run', itemId: 'thinking-1' }),
  item(4, CALL, 'start', 'running', 'Get current date and time', { startedAt: 1_795_000_000_100 }),
  item(5, NESTED, 'start', 'running', 'date', { startedAt: 1_795_000_000_110 }),
  item(6, CALL, 'update', 'running', 'Get current date and time'),
  agent(7, 'command_output', { itemId: `command:${CALL}`, phase: 'delta', title: 'command Get current date and time', toolCallId: CALL, name: 'exec', output: 'Thu Jan 1 00:00:00 UTC 2026', status: 'running' }),
  // A client with tool events can also receive the same call as a `tool` frame.
  agent(8, 'tool', { phase: 'start', name: 'exec', toolCallId: CALL, args: { command: 'date' } }),
  item(9, NESTED, 'end', 'completed', 'date', { startedAt: 1_795_000_000_110, endedAt: 1_795_000_000_450 }),
  item(10, CALL, 'end', 'completed', 'Get current date and time', { startedAt: 1_795_000_000_100, endedAt: 1_795_000_000_480 }),
  agent(11, 'tool', { phase: 'result', name: 'exec', toolCallId: CALL, result: { content: [{ type: 'text', text: 'Thu Jan 1 00:00:00 UTC 2026' }] } }),
  agent(12, 'assistant', { text: 'The date', delta: 'The date', itemId: 'answer:2' }),
  chat(13, 'delta', { deltaText: 'The date', message: { role: 'assistant', content: [{ type: 'text', text: 'The date' }] } }),
  chat(14, 'delta', { deltaText: ' is January 1.' }),
  agent(15, 'lifecycle', { phase: 'end', stopReason: 'stop', aborted: false }),
  chat(16, 'final', { stopReason: 'stop', message: { role: 'assistant', content: [{ type: 'text', text: 'The date is January 1.' }] } }),
];

function replay() {
  let rows: WorkspaceMessage[] = [];
  for (const frame of frames) {
    const projected = projectGatewayEvent(frame, KEY);
    if (projected?.message) rows = upsertLiveMessage(rows, projected.message);
  }
  return rows;
}

describe('Live Voice consult progress', () => {
  it('shows each consult tool call once, settled, beside the answer', () => {
    const rows = replay();
    const tools = rows.filter(row => row.role === 'tool');
    expect(tools.map(row => row.id).sort()).toEqual([`live-tool-${RUN}-${CALL}`, `live-tool-${RUN}-${NESTED}`].sort());
    expect(tools.every(row => row.state === 'complete' && row.tool?.name === 'exec' && row.runId === RUN)).toBe(true);
    expect(tools.find(row => row.id.endsWith(NESTED))?.tool?.durationMs).toBe(340);
    expect(rows.filter(row => row.role === 'assistant').map(row => row.text)).toEqual(['The date is January 1.']);
  });

  it('marks a failed consult tool call as failed', () => {
    const projected = projectGatewayEvent(item(20, CALL, 'end', 'failed', 'Get current date and time'), KEY);
    expect(projected?.message).toMatchObject({ role: 'tool', state: 'error' });
  });

  it('leaves item tool frames of ordinary runs as they were', () => {
    const typed = agent(21, 'item', { itemId: `tool:${CALL}`, toolCallId: CALL, name: 'exec', kind: 'tool', phase: 'start', status: 'running', meta: 'date' }, 'run-typed-1');
    expect(projectGatewayEvent(typed, KEY)).toBeNull();
  });

  it('retires the live tool rows once history saves their results', () => {
    const live = replay();
    const history = messagesFromPayload({ sessionKey: KEY, sessionId: SESSION, messages: [
      { role: 'assistant', content: [{ type: 'toolCall', id: CALL, name: 'exec', arguments: { command: 'date' } }], api: 'openai-completions', provider: 'opencode', model: 'glm-5.3',
        stopReason: 'toolUse', timestamp: 1_795_000_000_100, __openclaw: { id: 'h-1', seq: 1, runId: RUN } },
      // The display shape the app's history tests use for saved tool results.
      { role: 'toolResult', content: [{ type: 'toolResult', toolCallId: CALL, name: 'exec', text: 'Thu Jan 1 00:00:00 UTC 2026' }],
        timestamp: 1_795_000_000_480, __openclaw: { id: 'h-2', seq: 2, runId: RUN } },
      { role: 'toolResult', content: [{ type: 'toolResult', toolCallId: NESTED, name: 'exec', text: 'Thu Jan 1 00:00:00 UTC 2026' }],
        timestamp: 1_795_000_000_450, __openclaw: { id: 'h-3', seq: 3, runId: RUN } },
      { role: 'assistant', content: [{ type: 'text', text: 'The date is January 1.' }], api: 'openai-completions', provider: 'opencode', model: 'glm-5.3',
        stopReason: 'stop', timestamp: 1_795_000_000_600, __openclaw: { id: 'h-4', seq: 4, runId: RUN } },
    ] });
    const merged = mergeLatestHistory(history, live, KEY);
    expect(merged.filter(row => row.source === 'live' && row.role === 'tool')).toEqual([]);
    expect(merged.filter(row => row.role === 'assistant' && row.text === 'The date is January 1.')).toHaveLength(1);
  });
});

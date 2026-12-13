import { describe, expect, it } from 'vitest';
import { ChatStreamAccumulator } from './chatStreamAccumulator';
import { projectGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import { runLifecycleSignalForGatewayFrame } from './runLifecycleProjection';
import { progressDeltaToolActivity } from './progressToolDelta';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Shapes read from OpenClaw 2026.12.7 for an Antigravity (acpx) thread whose
// prompt was queued as a follow-up while another Neon turn ran (11 Dec).
// chat.send's late-reply owner publishes each acpx tool summary
// (`<title> (<status>): <detail>`) with broadcastChatDelta: a replace delta
// whose display message has no timestamp. Agent-projected assistant deltas
// carry a timestamp. The shared per-run counter then raises `seq gap`.
const sessionKey = 'agent:main:dashboard:acp-fixture';
const runId = 'run-acp-followup';
const command = 'set -e\ncd /tmp/fixture\ngit worktree prune\ngit worktree list';
const completedSummary = `${command} (completed): Command exited with code 0.\nCommand output:\n/tmp/fixture  abc123 [main]`;

const chat = (payload: Record<string, unknown>) => ({ type: 'event', event: 'chat', payload: { sessionKey, runId, ...payload } });
const progress = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, replace: true, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const assistant = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_796_961_700_000 + seq } });
const assistantDelta = (deltaText: string, seq: number) => chat({ seq, state: 'delta', deltaText });

function replay(frames: ReturnType<typeof chat>[], agentRuntime = '') {
  const streams = new ChatStreamAccumulator();
  let rows: WorkspaceMessage[] = [];
  for (const frame of frames) {
    const projected = projectGatewayEvent(streams.normalize(frame), sessionKey, '', agentRuntime);
    if (projected) rows = upsertLiveMessage(rows, projected.message);
  }
  return rows;
}

// Run with no runtime and as an ACP harness session, so the ACP-only paths are exercised too.
describe.each(['', 'acp-antigravity'])('ACP tool summaries published as queued follow-up progress (runtime %j)', (agentRuntime) => {
  it('shows a tool summary as one tool row, never as assistant text', () => {
    const rows = replay([
      progress(`${command} (in_progress)`, 1),
      progress(completedSummary, 2),
    ], agentRuntime);
    expect(rows.filter(row => row.role === 'assistant')).toEqual([]);
    const tools = rows.filter(row => row.role === 'tool');
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ role: 'tool', state: 'complete', runId });
    expect(tools[0]!.tool?.summary).toMatch(/^tool · /);
    expect(tools[0]!.text).toContain('Command exited with code 0.');
  });

  it('keeps the assistant text continuous across tool summaries', () => {
    const rows = replay([
      assistant('Checking the worktrees', 1),
      progress(completedSummary, 2),
      assistantDelta(' now.', 3),
      progress(`${command} (failed): Command exited with code 1.`, 4),
      assistantDelta(' Done.', 5),
    ], agentRuntime);
    const answers = rows.filter(row => row.role === 'assistant');
    expect(answers).toHaveLength(1);
    expect(answers[0]!.text).toBe('Checking the worktrees now. Done.');
    expect(rows.some(row => row.role === 'assistant' && /Command (?:exited|output)/.test(row.text))).toBe(false);
    expect(rows.filter(row => row.role === 'tool').map(row => row.state)).toEqual(['error']);
  });

  it('leaves authored text alone, including text that resembles a summary', () => {
    expect(progressDeltaToolActivity(assistant('Step 1 (completed): tests pass', 1).payload)).toBeNull();
    expect(progressDeltaToolActivity({ ...assistant('Step 1 (completed): tests pass', 1).payload, replace: true })).toBeNull();
    expect(progressDeltaToolActivity(progress('Queued behind the current task.', 1).payload)).toBeNull();
    expect(progressDeltaToolActivity(chat({ state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: completedSummary }] } }).payload)).toBeNull();
    const rows = replay([assistant('Step 1 (completed): tests pass', 1)], agentRuntime);
    expect(rows.map(row => row.role)).toEqual(['assistant']);
  });

  it('keeps a slash-command status list as text', () => {
    for (const text of [
      'Jobs:\n- worker-1 (completed)\n- worker-2 idle',
      'Jobs:\n- worker-1 (completed)\n- worker-2 (in_progress)',
      'Jobs:\n- worker-1 (completed)\n- worker-2 (failed)\n',
    ]) {
      expect(progressDeltaToolActivity(progress(text, 1).payload)).toBeNull();
      expect(replay([progress(text, 1)], agentRuntime).map(row => row.role)).toEqual(['assistant']);
    }
  });

  it('does not split a multi-line command at an earlier line ending in a status', () => {
    const multiLine = 'set -e\n# retry the step that ended (failed)\nrg "task (failed):" src/\nmake check';
    const activity = progressDeltaToolActivity(progress(`${multiLine} (completed): Command exited with code 0.`, 1).payload);
    expect(activity).toMatchObject({ kind: 'result', status: 'ok' });
    expect(activity?.detail).toBe(`${multiLine}\nCommand exited with code 0.`);
    // acpx gives a starting call its command as the detail.
    const running = progressDeltaToolActivity(progress(`${multiLine} (in_progress): ${multiLine.split('\n')[0]}`, 2).payload);
    expect(running).toMatchObject({ kind: 'call', status: 'running', callId: activity?.callId });
  });

  it('reads the acpx shapes, with and without detail', () => {
    expect(progressDeltaToolActivity(progress('Read file (pending)', 1).payload)).toMatchObject({ kind: 'call', status: 'running', detail: 'Read file' });
    expect(progressDeltaToolActivity(progress(`${command} (in_progress)\n`, 1).payload)).toMatchObject({ kind: 'call', detail: command });
    expect(progressDeltaToolActivity(progress('Read file (completed): /tmp/fixture/a.ts', 1).payload)).toMatchObject({ kind: 'result', status: 'ok', detail: 'Read file\n/tmp/fixture/a.ts' });
    expect(progressDeltaToolActivity(progress(completedSummary.replace(/\n/g, '\r\n'), 1).payload)).toMatchObject({ kind: 'result', status: 'ok' });
    expect(progressDeltaToolActivity(progress(`${command} (failed): Command exited with code 1.\nCommand output:\nfatal`, 1).payload)).toMatchObject({ kind: 'result', status: 'failed' });
  });
});

describe('the Gateway seq-gap diagnostic', () => {
  // 12.7 emits this frame without its own seq. The chat broadcast advances the
  // shared counter, so the agent frame that follows arrives below the count.
  const gap = { type: 'event', event: 'agent', payload: { sessionKey, runId, stream: 'error', ts: 1_796_961_800_000, data: { reason: 'seq gap', expected: 10, received: 8 } } };

  it('neither shows an error row nor fails the run', () => {
    expect(projectGatewayEvent(gap, sessionKey)).toBeNull();
    expect(runLifecycleSignalForGatewayFrame(gap)).toBeNull();
  });

  it('still reports a real agent stream error', () => {
    for (const data of [{ reason: 'provider overloaded' }, { reason: 'seq gap' }, { reason: 'seq gap', expected: '10', received: '8' }]) {
      const failure = { ...gap, payload: { ...gap.payload, data } };
      expect(projectGatewayEvent(failure, sessionKey)?.message).toMatchObject({ role: 'error', runFailure: 'runtime' });
      expect(runLifecycleSignalForGatewayFrame(failure)).toMatchObject({ phase: 'failed', runId });
    }
  });
});

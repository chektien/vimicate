import { describe, expect, it } from 'vitest';
import { ChatStreamAccumulator } from './chatStreamAccumulator';
import { projectRegisteredGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// OpenClaw 2026.12.7
// chat-broadcast `broadcastChatFrame` gives every `delta` it builds the same
// snapshot shape (deltaText, replace: true, message without timestamp). Three
// producers use it: the late-reply tool progress, `onCommandBlock` (a slash
// command's reply block) and `broadcastChatQueueNotice` (sent to clients that
// do not declare `chat-queue-status`, which this app does not). The last two
// are not tool output on any runtime.
const sessionKey = 'agent:main:dashboard:acp-fixture';
const runId = 'run-acp-notice';
const projects = [{ sessionKey, path: '', agentRuntime: 'acp-antigravity' }];
const NOTICE = 'Your message is queued for a new turn after the current turn finishes. It hasn’t changed the work already in progress.';
const chat = (payload: Record<string, unknown>) => ({ type: 'event', event: 'chat', payload: { sessionKey, runId, ...payload } });
const progress = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, replace: true, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const firstAnswer = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_797_044_000_000 + seq } });
const terminal = (state: 'final' | 'aborted', text: string, seq: number) => chat({ seq, state, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_797_044_300_000 } });
function replay(frames: ReturnType<typeof chat>[]) {
  const streams = new ChatStreamAccumulator();
  let rows: WorkspaceMessage[] = [];
  return frames.map(frame => {
    const projected = projectRegisteredGatewayEvent(streams.normalize(frame), projects);
    if (projected) rows = upsertLiveMessage(rows, projected.message);
    return rows;
  });
}

describe('snapshots on an ACP session that are not tool output', () => {
  it('shows the queue notice as text and leaves no tool row for it', () => {
    const steps = replay([progress(NOTICE, 1), progress('Read file (in_progress)', 2), progress('Read file (completed): ok', 3), firstAnswer('Still building.', 4), terminal('final', 'Still building.', 5)]);
    expect(steps[0]!.map(row => [row.role, row.text])).toEqual([['assistant', NOTICE]]);
    expect(steps.at(-1)!.filter(row => row.role === 'tool').map(row => row.tool?.summary)).toEqual(['tool · Read file']);
    expect(steps.at(-1)!.filter(row => row.role === 'assistant').map(row => row.text)).toEqual(['Still building.']);
  });

  it('shows a slash command reply once, with no tool row', () => {
    const block = 'Session status: idle.\nModel: fixture';
    const steps = replay([progress(block, 1), terminal('final', block, 2)]);
    expect(steps.at(-1)!.map(row => [row.role, row.text])).toEqual([['assistant', block]]);
  });
});

describe('guards on the ACP progress fold', () => {
  it('keeps the partial answer of a run aborted after a tool summary', () => {
    const steps = replay([progress('Read file (in_progress)', 1), firstAnswer('Partial answer.', 2), terminal('aborted', 'Partial answer.', 3)]);
    expect(steps.at(-1)!.filter(row => row.role === 'assistant').map(row => [row.text, row.state])).toEqual([['Partial answer.', 'complete']]);
  });

  it('keeps one bounded generic row per run for unread snapshots', () => {
    const steps = replay([firstAnswer('Working.', 1), progress(`first unread\n${'x'.repeat(9_000)}`, 2), progress('second unread', 3), progress(`third unread\n${'y'.repeat(9_000)}`, 4)]);
    const tools = steps.at(-1)!.filter(row => row.role === 'tool');
    expect(tools.map(row => row.tool?.summary)).toEqual(['tool · third unread']);
    expect(tools[0]!.text.length).toBeLessThanOrEqual(4_000 + 'tool · third unread\n'.length);
  });
  it('folds an unread snapshot after a parsed tool summary even before any answer text', () => {
    const steps = replay([progress('Read file (in_progress)', 1), progress('Searching the workspace for stale locks', 2)]);
    expect(steps.at(-1)!.map(row => row.role)).toEqual(['tool', 'tool']);
  });

  it('forgets a run\'s activity at its terminal frame', () => {
    const block = 'Session status: idle.';
    const steps = replay([firstAnswer('Done.', 1), terminal('final', 'Done.', 2), progress(block, 3)]);
    expect(steps.at(-1)!.filter(row => row.role === 'tool')).toEqual([]);
  });
});

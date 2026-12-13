import { describe, expect, it } from 'vitest';
import { ChatStreamAccumulator } from './chatStreamAccumulator';
import { projectRegisteredGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// The two edges of the activity gate: activity belongs to one run, not to the
// session, and the fold applies on an ACP runtime only.
const sessionKey = 'agent:main:dashboard:acp-fixture';
const NOTICE = 'Your message is queued for a new turn after the current turn finishes. It hasn’t changed the work already in progress.';
const chat = (runId: string, payload: Record<string, unknown>) => ({ type: 'event', event: 'chat', payload: { sessionKey, runId, ...payload } });
const progress = (runId: string, text: string, seq: number) => chat(runId, { seq, state: 'delta', deltaText: text, replace: true, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const firstAnswer = (runId: string, text: string, seq: number) => chat(runId, { seq, state: 'delta', deltaText: text, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_797_044_000_000 + seq } });
const delta = (runId: string, deltaText: string, seq: number) => chat(runId, { seq, state: 'delta', deltaText });
function replay(frames: ReturnType<typeof chat>[], agentRuntime: string) {
  const projects = [{ sessionKey, path: '', agentRuntime }];
  const streams = new ChatStreamAccumulator();
  let rows: WorkspaceMessage[] = [];
  return frames.map(frame => {
    const projected = projectRegisteredGatewayEvent(streams.normalize(frame), projects);
    if (projected) rows = upsertLiveMessage(rows, projected.message);
    return rows;
  });
}

describe('the activity gate for unread ACP snapshots', () => {
  it('keeps the queue notice of a queued run as text while an earlier run on the session is still streaming', () => {
    // Production order: the notice is published under the queued prompt's own
    // run id at admission, while the run it waits behind is active.
    const steps = replay([
      firstAnswer('run-active', 'Still on the first task.', 1),
      progress('run-active', 'Read file (in_progress)', 2),
      progress('run-queued', NOTICE, 1),
      delta('run-active', ' Nearly done.', 3),
    ], 'acp-antigravity');
    expect(steps.at(-1)!.filter(row => row.runId === 'run-queued').map(row => [row.role, row.text])).toEqual([['assistant', NOTICE]]);
    expect(steps.at(-1)!.filter(row => row.runId === 'run-active' && row.role === 'assistant').map(row => row.text)).toEqual(['Still on the first task. Nearly done.']);
  });

  it('keeps an unread snapshot as text on a non-ACP runtime even after the run has shown an answer', () => {
    // A compaction notice or command block in mid answer on Codex or Claude.
    const steps = replay([firstAnswer('run-direct', 'One.', 1), progress('run-direct', 'Compacting context.', 2), delta('run-direct', ' Two.', 3)], 'codex');
    expect(steps[1]!.map(row => [row.role, row.text])).toEqual([['assistant', 'Compacting context.']]);
    expect(steps.at(-1)!.map(row => [row.role, row.text])).toEqual([['assistant', 'One. Two.']]);
  });
});

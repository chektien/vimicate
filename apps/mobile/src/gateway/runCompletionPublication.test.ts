import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { incompleteApprovalRunMessage } from './approvalFinalization';
import { reconcileLiveRunTerminal } from './runCompletionPublication';

const sessionKey = 'one', runId = 'run-1';
const end: WorkspaceMessage = { id: `live-run-${runId}`, role: 'run', text: 'end', state: 'complete', runId, sessionKey, source: 'live',
  timestamp: '2000', transcriptSessionId: 'generation', runAborted: true };
const tool: WorkspaceMessage = { id: 'exec', role: 'tool', text: 'exec', sessionKey, runId, source: 'live', state: 'streaming', tool: { name: 'exec', summary: 'exec' } };
const answer: WorkspaceMessage = { id: 'answer', role: 'assistant', text: 'Done.', sessionKey, runId, source: 'live', state: 'complete' };
const state = { incomplete: false, unanswered: false, ownsRun: true, elapsedMs: 5_000 };

describe('live run terminal settlement', () => {
  it('settles tools and writes a footer built from the witnessed end', () => {
    const rows = reconcileLiveRunTerminal([tool, answer, end], sessionKey, runId, { ...state, phase: 'completed' });
    expect(rows[0]?.state).toBe('complete');
    expect(rows[2]).toMatchObject({ text: '✓ done in 5s', state: 'complete', timestamp: '2000', transcriptSessionId: 'generation', runAborted: true });
  });

  it('only settles tools on a failed phase and writes the incomplete notice over the end', () => {
    const failed = reconcileLiveRunTerminal([tool, answer, end], sessionKey, runId, { ...state, phase: 'failed' });
    expect(failed[0]?.state).toBe('error');
    expect(failed[2]).toBe(end);
    const incomplete = reconcileLiveRunTerminal([tool, end], sessionKey, runId, { ...state, phase: 'failed', incomplete: true });
    expect(incomplete[1]).toMatchObject({ ...incompleteApprovalRunMessage(sessionKey, runId, 5_000), runAborted: true, timestamp: '2000' });
  });

  it('retires an unanswered end and keeps a pending-final footer for an owned unanswered run', () => {
    expect(reconcileLiveRunTerminal([end], sessionKey, runId, { ...state, phase: 'completed', unanswered: true })).toEqual([]);
    expect(reconcileLiveRunTerminal([end], sessionKey, runId, { ...state, phase: 'completed' })[0])
      .toMatchObject({ state: 'streaming', text: '… run completed · final answer pending', timestamp: '2000', runAborted: true });
  });
});

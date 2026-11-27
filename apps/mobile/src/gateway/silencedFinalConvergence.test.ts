import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { projectGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import { withoutCoveredSilencedFinals } from './silencedFinalConvergence';
import { mergeSharedNarration } from './sharedNarration';

const sessionKey = 'agent:main:project';
const narration = (id: string, text: string, runId = 'run-1'): WorkspaceMessage => ({ id, role: 'narration', text, state: 'complete', runId, sessionKey, source: 'live' });
const finalFrame = (text: string, runId = 'run-1') => projectGatewayEvent({ event: 'chat', payload: { sessionKey, runId, state: 'final', message: { role: 'assistant', content: [{ type: 'text', text }] } } }, sessionKey)!.message;
const visibleText = (rows: WorkspaceMessage[]) => rows.filter(row => row.role === 'assistant' || row.role === 'narration').map(row => `${row.role}:${row.text}`);

describe('silenced final convergence', () => {
  it('drops a silenced final that only repeats narration from the same run', () => {
    const rows = [narration('live-item-run-1-a', 'Draft needs one more layout pass. Sending it back to the worker.')];
    const next = upsertLiveMessage(rows, finalFrame('Draft needs one more layout pass. Sending it back to the worker.\nNO_REPLY'));
    expect(visibleText(next)).toEqual(['narration:Draft needs one more layout pass. Sending it back to the worker.']);
  });

  it('drops a silenced final that joins every narration block of the run', () => {
    const rows = [narration('live-item-run-1-a', 'Reading the review notes.'), narration('live-item-run-1-b', 'Queued the follow-up pass.')];
    const next = upsertLiveMessage(rows, finalFrame('Reading the review notes.\nQueued the follow-up pass.\nNO_REPLY'));
    expect(visibleText(next)).toEqual(['narration:Reading the review notes.', 'narration:Queued the follow-up pass.']);
  });

  it('keeps silenced text that narration does not cover, without the sentinel', () => {
    const rows = [narration('live-item-run-1-a', 'Reading the review notes.')];
    const next = upsertLiveMessage(rows, finalFrame('The follow-up pass is running.\nNO_REPLY'));
    expect(visibleText(next)).toEqual(['narration:Reading the review notes.', 'assistant:The follow-up pass is running.']);
  });

  it('drops a silenced final when matching narration arrives after it', () => {
    const final = upsertLiveMessage([], finalFrame('Done.\nNO_REPLY'));
    expect(visibleText(final)).toEqual(['assistant:Done.']);
    expect(visibleText(upsertLiveMessage(final, narration('live-item-run-1-a', 'Done.')))).toEqual(['narration:Done.']);
    const saved = { ...narration('history-narration-1', 'Done.'), source: 'history' as const };
    expect(visibleText(withoutCoveredSilencedFinals([saved, ...final]))).toEqual(['narration:Done.']);
  });

  it('drops a silenced final when hydrated shared narration covers it', () => {
    const final = upsertLiveMessage([], finalFrame('Done.\nNO_REPLY'));
    const shared: WorkspaceMessage = { ...narration('shared-narration-1', 'Done.'), source: 'history', transcriptSessionId: 'transcript-1', narrationItemId: 'item-1', timestamp: '2026-11-15T09:00:00.000Z' };
    expect(visibleText(mergeSharedNarration(final, [shared]))).toEqual(['narration:Done.']);
  });

  it('never drops an async question delivery', () => {
    const question = { ...finalFrame('Done.\nNO_REPLY'), id: 'live-async-run-1-item', asyncQuestion: { itemId: 'item', questions: [{ title: 'Which?', options: ['One', 'Two'] }] } } as WorkspaceMessage;
    const rows = [narration('live-item-run-1-a', 'Done.'), question];
    expect(withoutCoveredSilencedFinals(rows)).toBe(rows);
  });

  it('keeps a repeated final from another run or without a sentinel', () => {
    const rows = [narration('live-item-run-0-a', 'Done.', 'run-0'), narration('live-item-run-1-a', 'Done.')];
    expect(visibleText(upsertLiveMessage([rows[0]!], finalFrame('Done.\nNO_REPLY')))).toContain('assistant:Done.');
    expect(visibleText(upsertLiveMessage([rows[1]!], finalFrame('Done.')))).toContain('assistant:Done.');
  });
});

import { describe, expect, it } from 'vitest';
import { latestHistoryWindow } from '../gateway/historyWindow';
import { serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { reconcileVisibleRunCompletion } from '../gateway/runCompletionPublication';
import { incompleteApprovalRunMessage } from '../gateway/approvalFinalization';
import { convergedLiveMessage } from '../gateway/liveMessageConvergence';
import { completedRunMessage, failedRunMessage, isWitnessedRunEnd, pendingFinalRunMessage, reconcileCompletedRunMessage, reconcileOwnedPendingFinal, runFooterFromEnd } from '../gateway/runCompletionMessage';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { at, demoted, lifecycle, project, recap, receive, rendered, replies, restore, runId, sessionId, sessionKey, settle, turn } from './claudePostSendRecapFixture';

const footerId = `live-run-${runId}`;
const footer = (rows: WorkspaceMessage[]) => rows.find(row => row.id === footerId);
const mark = (rows: WorkspaceMessage[]) => rows.find(row => row.id === 'mirror')?.runStillActive;
const cachedMark = (rows: WorkspaceMessage[]) => JSON.parse(serializedTranscriptCache(rows)).messages.find((row: { id: string }) => row.id === 'mirror').runStillActive;
const kept = (rows: WorkspaceMessage[]) => {
  expect(replies(rows)).toContain(`assistant:${recap}`);
  expect(replies(rows)).not.toContain(`narration:${recap}`);
};
const end = (extra: Record<string, unknown> = {}) => lifecycle('end', at + 2_700, extra);
// Each owner that writes a formatted footer over a witnessed end: the live
// lifecycle terminal, the visible-completion settlement and the final-answer
// recovery that completes a pending-final footer.
const routes: Array<[string, (rows: WorkspaceMessage[]) => WorkspaceMessage[]]> = [
  ['live terminal', rows => settle(rows)],
  ['visible completion', rows => reconcileVisibleRunCompletion(rows, sessionKey, runId, { incomplete: false, awaitingFinal: false, ownsRun: true, elapsedMs: 22_500 })],
  ['pending final then recovery', rows => reconcileCompletedRunMessage(reconcileOwnedPendingFinal(rows, sessionKey, runId, true), completedRunMessage(sessionKey, runId, 22_500))],
];

describe('Claude end_turn recap after a send with no CLI result row, terminal settlement', () => {
  it.each(routes)('the %s footer keeps the end’s time, generation and abort veto without changing its text', (_name, publish) => {
    const published = publish(receive(project(turn({ next: false })), end({ aborted: true })));
    expect(footer(published)).toMatchObject({ role: 'run', state: 'complete', text: '✓ done in 22s', runId, sessionKey,
      timestamp: String(at + 2_700), transcriptSessionId: sessionId, runAborted: true });
    const completed = footer(publish(receive(project(turn({ next: false })), end())));
    expect(completed).toMatchObject({ text: '✓ done in 22s', timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(completed?.runAborted).toBeUndefined();
  });

  it.each(routes)('an aborted run stays a reply after %s, a later prompt, a cache round trip and relaunch', (_name, publish) => {
    const published = publish(receive(project(turn({ next: false })), end({ aborted: true })));
    kept(published);
    const later = latestHistoryWindow(project(), published, sessionKey);
    expect(footer(later)).toMatchObject({ runAborted: true });
    kept(later);
    const restored = restore(later);
    expect(footer(restored)).toMatchObject({ runAborted: true, text: '✓ done in 22s' });
    kept(restored);
    const relaunched = latestHistoryWindow(project(), restored, sessionKey);
    kept(relaunched);
    kept(latestHistoryWindow(project(), restore(relaunched), sessionKey));
  });

  it.each(routes)('an aborted run after a mid-run refresh stays marked and a reply after %s', (_name, publish) => {
    let rows = latestHistoryWindow(project(turn({ next: false })), receive(project([turn()[0]!]), lifecycle('start', at - 19_000)), sessionKey);
    expect(mark(rows)).toBe(true);
    rows = publish(receive(rows, end({ aborted: true })));
    rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(mark(rows)).toBe(true);
    kept(rows);
    kept(restore(rows));
    kept(latestHistoryWindow(project(), restore(rows), sessionKey));
  });

  it.each(routes)('a witnessed completion demotes the recap after %s with no later prompt', (_name, publish) => {
    const projected = receive(project(turn({ next: false })), end());
    expect(rendered(projected)).toEqual(demoted);
    const published = publish(projected);
    expect(rendered(published)).toEqual(demoted);
    expect(rendered(restore(published))).toEqual(demoted);
  });

  it.each(routes)('a completion after a mid-run refresh clears the mark after %s, a later prompt, a cache round trip and relaunch', (_name, publish) => {
    let rows = latestHistoryWindow(project(turn({ next: false })), receive(project([turn()[0]!]), lifecycle('start', at - 19_000)), sessionKey);
    expect(mark(rows)).toBe(true);
    kept(rows);
    rows = publish(receive(rows, end()));
    expect(rendered(rows)).toEqual(demoted);
    rows = latestHistoryWindow(project(turn({ next: false })), rows, sessionKey);
    expect(mark(rows)).toBeUndefined();
    expect(rendered(rows)).toEqual(demoted);
    rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(mark(rows)).toBeUndefined();
    expect(rendered(rows)).toEqual(demoted);
    expect(cachedMark(rows)).toBeUndefined();
    const restored = restore(rows);
    expect(mark(restored)).toBeUndefined();
    expect(rendered(restored)).toEqual(demoted);
    const relaunched = latestHistoryWindow(project(), restored, sessionKey);
    expect(mark(relaunched)).toBeUndefined();
    expect(rendered(relaunched)).toEqual(demoted);
    expect(rendered(latestHistoryWindow(project(), restore(relaunched), sessionKey))).toEqual(demoted);
  });

  it.each(routes)('an unscoped end settled by %s never lifts the mark', (_name, publish) => {
    let rows = latestHistoryWindow(project(turn({ next: false })), receive(project([turn()[0]!]), lifecycle('start', at - 19_000)), sessionKey);
    rows = publish(receive(rows, { ...end(), sessionId: undefined }));
    expect(footer(rows)?.transcriptSessionId).toBeUndefined();
    rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(mark(rows)).toBe(true);
    kept(rows);
    kept(latestHistoryWindow(project(), restore(rows), sessionKey));
  });

  it.each(routes)('an unscoped end over a scoped start still on screen never borrows its generation after %s', (_name, publish) => {
    const started = receive(project(turn({ next: false })), lifecycle('start', at - 19_000));
    expect(footer(started)).toMatchObject({ state: 'streaming', transcriptSessionId: sessionId });
    const ended = receive(started, { ...end(), sessionId: undefined });
    expect(footer(ended)).toMatchObject({ role: 'run', state: 'complete', text: 'end', timestamp: String(at + 2_700) });
    expect(footer(ended)?.transcriptSessionId).toBeUndefined();
    const published = publish(ended);
    expect(footer(published)?.transcriptSessionId).toBeUndefined();
    kept(published);
    kept(restore(published));
    kept(latestHistoryWindow(project(turn({ next: false })), restore(published), sessionKey));
    // A scoped end over an unscoped start names its own generation and closes.
    const scoped = publish(receive(receive(project(turn({ next: false })), { ...lifecycle('start', at - 19_000), sessionId: undefined }), end()));
    expect(footer(scoped)).toMatchObject({ transcriptSessionId: sessionId, timestamp: String(at + 2_700) });
    expect(rendered(restore(scoped))).toEqual(demoted);
  });

  it.each(routes)('an aborted end with a reason keeps its abort veto after %s, a later prompt, a cache round trip and relaunch', (_name, publish) => {
    const ended = receive(project(turn({ next: false })), end({ aborted: true, reason: 'Stopped by user' }));
    // The projected end still shows its reason as an error row.
    expect(footer(ended)).toMatchObject({ role: 'error', state: 'complete', text: 'end · Stopped by user', runAborted: true });
    kept(ended);
    const published = publish(ended);
    expect(footer(published)).toMatchObject({ role: 'run', state: 'complete', text: '✓ done in 22s', runAborted: true,
      timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    kept(published);
    const later = latestHistoryWindow(project(), published, sessionKey);
    kept(later);
    const restored = restore(later);
    expect(footer(restored)).toMatchObject({ runAborted: true });
    kept(restored);
    kept(latestHistoryWindow(project(), restored, sessionKey));
  });

  it.each(routes)('a normal end with a reason keeps its time and generation after %s and demotes the recap', (_name, publish) => {
    const ended = receive(project(turn({ next: false })), end({ reasonSummary: 'Finished' }));
    expect(footer(ended)).toMatchObject({ role: 'error', state: 'complete', text: 'end · Finished' });
    const published = publish(ended);
    expect(footer(published)).toMatchObject({ role: 'run', text: '✓ done in 22s', timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(footer(published)?.runAborted).toBeUndefined();
    expect(rendered(published)).toEqual(demoted);
    expect(rendered(restore(published))).toEqual(demoted);
    expect(rendered(latestHistoryWindow(project(), restore(published), sessionKey))).toEqual(demoted);
  });

  it.each(routes)('a sessionless repeat of a settled end keeps the end’s generation after %s, a cache round trip and relaunch', (_name, publish) => {
    const once = publish(receive(project(turn({ next: false })), end()));
    expect(rendered(restore(once))).toEqual(demoted);
    // The same end again at the same time, without its generation.
    const repeated = receive(once, { ...end(), sessionId: undefined });
    expect(footer(repeated)).toMatchObject({ state: 'complete', timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(rendered(repeated)).toEqual(demoted);
    const twice = publish(repeated);
    expect(footer(twice)).toMatchObject({ role: 'run', text: '✓ done in 22s', timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(rendered(twice)).toEqual(demoted);
    expect(rendered(restore(twice))).toEqual(demoted);
    const relaunched = latestHistoryWindow(project(turn({ next: false })), restore(twice), sessionKey);
    expect(rendered(relaunched)).toEqual(demoted);
    expect(rendered(restore(relaunched))).toEqual(demoted);
    // A later repeat keeps the first end’s time too.
    const later = receive(once, { ...lifecycle('end', at + 9_000), sessionId: undefined });
    expect(footer(later)).toMatchObject({ timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(rendered(restore(publish(later)))).toEqual(demoted);
  });

  it.each(routes)('a repeat end never lifts an abort after %s, a later prompt, a cache round trip and relaunch', (_name, publish) => {
    for (const [first, second] of [[{ aborted: true }, {}], [{}, { aborted: true }]] as const) {
      const once = publish(receive(project(turn({ next: false })), end(first)));
      const twice = publish(receive(once, { ...end(second), sessionId: undefined }));
      expect(footer(twice)).toMatchObject({ runAborted: true, transcriptSessionId: sessionId, timestamp: String(at + 2_700) });
      kept(twice);
      const later = latestHistoryWindow(project(), twice, sessionKey);
      kept(later);
      kept(restore(later));
      kept(latestHistoryWindow(project(), restore(later), sessionKey));
    }
  });

  it('a sessionless repeat of an end keeps only what an end of the same thread established', () => {
    // The pending-final footer built from the end carries its time, and a repeat keeps both.
    const pending = settle(receive(project(turn({ next: false }).slice(0, 2)), end()));
    expect(footer(pending)).toMatchObject({ state: 'streaming', timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(footer(receive(pending, { ...end(), sessionId: undefined }))).toMatchObject({ state: 'complete',
      timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    const witnessed: WorkspaceMessage = { id: footerId, role: 'run', text: 'end', state: 'complete', runId, sessionKey, source: 'live',
      timestamp: String(at + 2_700), transcriptSessionId: sessionId };
    const { transcriptSessionId: _generation, ...unscopedEnd } = witnessed;
    const { timestamp: _time, ...untimedEnd } = witnessed;
    const repeat: WorkspaceMessage = { ...unscopedEnd, timestamp: String(at + 9_000) };
    expect(convergedLiveMessage(witnessed, repeat)).toMatchObject({ timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(convergedLiveMessage({ ...witnessed, role: 'error', text: 'end · Finished' }, repeat))
      .toMatchObject({ timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    // A start, an error notice, a pending-final footer without the end’s time
    // (one built over a start that lent a terminal reply) or another thread’s
    // end establishes nothing, so the sessionless end names no generation.
    for (const other of [{ ...witnessed, state: 'streaming' as const, text: 'start' },
      { ...failedRunMessage(sessionKey, runId, 22_500, 'Stopped by user'), timestamp: '1', transcriptSessionId: sessionId },
      { ...pendingFinalRunMessage(sessionKey, runId), transcriptSessionId: sessionId, terminalReplyText: 'Reply.' },
      { ...witnessed, sessionKey: 'agent:main:dashboard:other-thread' }]) {
      const converged = convergedLiveMessage(other, repeat);
      expect(converged.transcriptSessionId).toBeUndefined();
      expect(converged.timestamp).toBe(String(at + 9_000));
    }
    // An end with no generation or no time lends neither, and the repeat keeps its own time.
    expect('transcriptSessionId' in convergedLiveMessage(unscopedEnd, repeat)).toBe(false);
    expect(convergedLiveMessage(untimedEnd, repeat))
      .toMatchObject({ timestamp: String(at + 9_000), transcriptSessionId: sessionId });
    // A scoped repeat still names its own generation.
    expect(convergedLiveMessage(witnessed, { ...repeat, transcriptSessionId: 'g2' })).toMatchObject({ transcriptSessionId: 'g2' });
  });

  it('an end with a reason stays final after a late frame of its run', () => {
    let rows = receive(receive(project(turn({ next: false })), lifecycle('start', at - 19_000)), end({ reasonSummary: 'Finished' }));
    rows = receive(rows, { stream: 'lifecycle', ts: at + 3_000, data: { phase: 'fallback', reason: 'Rate limited' } });
    expect(footer(rows)).toMatchObject({ role: 'error', state: 'complete', text: 'end · Finished', timestamp: String(at + 2_700) });
    rows = receive(rows, lifecycle('start', at + 3_000));
    expect(footer(rows)).toMatchObject({ role: 'error', state: 'complete', text: 'end · Finished' });
    expect(rendered(restore(settle(rows)))).toEqual(demoted);
  });

  it('a completion of another thread with the same run id borrows nothing, not even the terminal reply', () => {
    const ended = receive(project(turn({ next: false })), end({ aborted: true, terminalReply: { disposition: 'visible', text: 'Thread A reply' } }));
    const pending = reconcileOwnedPendingFinal(ended, sessionKey, runId, true);
    expect(footer(pending)).toMatchObject({ terminalReplyText: 'Thread A reply', transcriptSessionId: sessionId, runAborted: true });
    const foreign = completedRunMessage('agent:main:dashboard:other-thread', runId, 5_400);
    expect(footer(reconcileCompletedRunMessage(pending, foreign))).toEqual(foreign);
    expect(footer(reconcileCompletedRunMessage(ended, foreign))).toEqual(foreign);
    // The same thread keeps the reply and its generation.
    expect(footer(reconcileCompletedRunMessage(pending, completedRunMessage(sessionKey, runId, 5_400))))
      .toMatchObject({ terminalReplyText: 'Thread A reply', transcriptSessionId: sessionId, runAborted: true });
  });

  it('a footer written over a start or another run row borrows none of its fields', () => {
    const started = receive(project(turn({ next: false })), lifecycle('start', at - 19_000));
    expect(footer(started)).toMatchObject({ state: 'streaming', timestamp: String(at - 19_000), transcriptSessionId: sessionId });
    // A completion that never witnessed the end, such as final-answer recovery over the start row.
    const synthetic = reconcileCompletedRunMessage(started, completedRunMessage(sessionKey, runId, 22_500));
    expect(footer(synthetic)?.timestamp).toBeUndefined();
    expect(footer(synthetic)?.transcriptSessionId).toBeUndefined();
    kept(synthetic);
    kept(latestHistoryWindow(project(turn({ next: false })), latestHistoryWindow(project(turn({ next: false })), started, sessionKey), sessionKey));
    // A pending-final footer over the start carries nothing on to the completion either.
    const pending = reconcileOwnedPendingFinal(started, sessionKey, runId, true);
    expect(footer(pending)?.timestamp).toBeUndefined();
    expect(footer(reconcileCompletedRunMessage(pending, completedRunMessage(sessionKey, runId, 22_500)))?.transcriptSessionId).toBeUndefined();
    // The builder itself needs the same run, thread and id, and a complete end or a pending-final footer.
    const witnessed: WorkspaceMessage = { id: footerId, role: 'run', text: 'end', state: 'complete', runId, sessionKey, source: 'live',
      timestamp: String(at + 2_700), transcriptSessionId: sessionId, runAborted: true };
    const completion = completedRunMessage(sessionKey, runId, 22_500);
    expect(runFooterFromEnd(witnessed, completion)).toEqual({ ...completion, timestamp: String(at + 2_700), transcriptSessionId: sessionId, runAborted: true });
    expect(runFooterFromEnd({ ...pendingFinalRunMessage(sessionKey, runId), timestamp: '1', transcriptSessionId: sessionId }, completion))
      .toEqual({ ...completion, timestamp: '1', transcriptSessionId: sessionId });
    // An end with a reason, shown as an error row, is the same witnessed end.
    expect(runFooterFromEnd({ ...witnessed, role: 'error', text: 'end · Stopped by user' }, completion))
      .toEqual({ ...completion, timestamp: String(at + 2_700), transcriptSessionId: sessionId, runAborted: true });
    // A failure or incomplete notice, or an error row of another phase, is no end.
    for (const other of [{ ...witnessed, state: 'streaming' as const }, { ...witnessed, role: 'error' as const },
      { ...witnessed, role: 'error' as const, text: 'end · Stopped by user', state: 'error' as const },
      { ...witnessed, role: 'error' as const, text: 'fallback · Rate limited' },
      { ...failedRunMessage(sessionKey, runId, 22_500, 'Stopped by user'), timestamp: '1', transcriptSessionId: sessionId, runAborted: true as const },
      { ...incompleteApprovalRunMessage(sessionKey, runId, 22_500), timestamp: '1', transcriptSessionId: sessionId },
      { ...witnessed, runId: 'other' },
      { ...witnessed, sessionKey: 'agent:main:dashboard:other-thread' }, { ...witnessed, id: 'live-run-other' }, (({ runId: _run, ...rest }) => rest)(witnessed)]) {
      expect(runFooterFromEnd(other, completion)).toEqual(completion);
    }
    // A run-less lifecycle row is no witnessed end of any run, even beside a run-less completion.
    const runless = completedRunMessage(sessionKey, '', 22_500);
    expect(runFooterFromEnd({ ...witnessed, id: runless.id, runId: '' }, runless)).toEqual(runless);
    // A terminal reply keeps its own text and generation, as before, but only in its own thread and run.
    expect(runFooterFromEnd({ ...witnessed, state: 'streaming', terminalReplyText: 'Reply.' }, completion))
      .toEqual({ ...completion, terminalReplyText: 'Reply.', transcriptSessionId: sessionId });
    for (const foreign of [{ sessionKey: 'agent:main:dashboard:other-thread' }, { runId: 'other' }, { id: 'live-run-other' }]) {
      expect(runFooterFromEnd({ ...witnessed, state: 'streaming', terminalReplyText: 'Reply.', ...foreign }, completion)).toEqual(completion);
    }
    expect(runFooterFromEnd({ ...witnessed, id: runless.id, runId: '', terminalReplyText: 'Reply.' }, runless)).toEqual(runless);
    // Only the run's own pending-final footer carries an end's fields on.
    expect(runFooterFromEnd({ ...pendingFinalRunMessage(sessionKey, runId), role: 'error', timestamp: '1', transcriptSessionId: sessionId }, completion))
      .toEqual(completion);
  });

  it('only a run row or an end with a reason on the run’s own live lifecycle row is a witnessed end', () => {
    const row: WorkspaceMessage = { id: footerId, role: 'run', text: 'end', state: 'complete', runId, sessionKey, source: 'live' };
    expect(isWitnessedRunEnd(row)).toBe(true);
    expect(isWitnessedRunEnd({ ...row, role: 'error', text: 'end · Finished' })).toBe(true);
    for (const other of [{ ...row, id: `history-run-${runId}` }, { ...row, id: 'live-run-', runId: '' }, { ...row, state: 'streaming' as const },
      { ...row, role: 'error' as const }, { ...row, role: 'error' as const, text: 'endpoint · Finished' }, { ...row, role: 'assistant' as const }]) {
      expect(isWitnessedRunEnd(other)).toBe(false);
    }
  });

  it('an unanswered or foreign settlement keeps its earlier behaviour', () => {
    const projected = receive(project(turn({ next: false }).slice(0, 2)), end());
    expect(footer(settle(projected, runId, { unanswered: true }))).toBeUndefined();
    expect(footer(settle(projected))).toMatchObject({ state: 'streaming', text: '… run completed · final answer pending',
      timestamp: String(at + 2_700), transcriptSessionId: sessionId });
    expect(footer(settle(projected, runId, { ownsRun: false }))).toMatchObject({ state: 'complete', text: 'end' });
  });
});

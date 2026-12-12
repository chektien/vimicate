import { describe, expect, it } from 'vitest';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { latestHistoryWindow, olderHistoryWindow } from '../gateway/historyWindow';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { answer, at, cliSessionId, demoted, doubled, lifecycle, nextRun, project, recap, receive, rendered, replies, restore, runId, sessionKey, turn } from './claudePostSendRecapFixture';

describe('Claude end_turn text after a final send that left no CLI result row', () => {
  it('presents the recap as narration once a later run’s prompt closes the turn, without changing stored history', () => {
    const rows = project();
    const snapshot = JSON.stringify(rows);
    const next = rows.find(row => row.id === 'next-prompt')!;
    expect(next.runId).toBeUndefined();
    expect(next.idempotencyKey).toBe(`${nextRun}:user`);
    expect(rows.some(row => row.deliveryProvenance?.kind === 'cli-result')).toBe(false);
    expect(replies(rows)).toEqual(demoted);
    expect(rendered(rows)).toEqual(demoted);
    const shown = projectTranscriptDisplayGroups(rows).find(row => row.text === recap)!;
    const stored = rows.find(row => row.text === recap)!;
    expect(shown).toEqual({ ...stored, role: 'narration' });
    expect(stored).toMatchObject({ role: 'assistant', cliEndTurn: true, cliProvenance: { kind: 'claude-native', sessionId: cliSessionId } });
    expect(JSON.stringify(rows)).toBe(snapshot);
  });

  it('also accepts a closing prompt whose own run matches its key', () => {
    const rows = project(turn({ nextRunId: true }));
    expect(rows.find(row => row.id === 'next-prompt')).toMatchObject({ runId: nextRun, idempotencyKey: `${nextRun}:user` });
    expect(rendered(rows)).toEqual(demoted);
    expect(rendered(restore(rows))).toEqual(demoted);
  });

  it('ignores another thread’s rows that reuse the run id', () => {
    const other = { sessionKey: 'agent:main:other', source: 'history' as const, runId };
    const rows = [...project(), { ...other, id: 'other-error', role: 'error' as const, text: 'Failed.', state: 'error' as const },
      { ...other, id: 'other-mirror', role: 'assistant' as const, text: 'Other.', deliveryProvenance: { kind: 'message-tool' as const, runId } }];
    expect(rendered(rows)).toEqual(expect.arrayContaining(demoted));
    expect(replies(rows)).toContain(`narration:${recap}`);
  });

  it('keeps the recap a reply on the newest turn and demotes it once the next prompt loads late', () => {
    let rows = latestHistoryWindow(project(turn({ next: false })), [], sessionKey);
    expect(replies(rows)).toEqual(doubled);
    rows = restore(rows);
    expect(replies(rows)).toEqual(doubled);
    rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(rendered(rows)).toEqual(demoted);
  });

  it('accepts the run’s witnessed live completion as the closing boundary, through cache and relaunch refreshes', () => {
    let rows = latestHistoryWindow(project(turn({ next: false })), [], sessionKey);
    rows = receive(rows, lifecycle('start', at - 19_000));
    expect(replies(rows)).toEqual(doubled);
    rows = receive(rows, lifecycle('end', at + 2_700));
    expect(rendered(rows)).toEqual(demoted);
    rows = restore(rows);
    expect(rendered(rows)).toEqual(demoted);
    for (let refresh = 0; refresh < 3; refresh++) rows = latestHistoryWindow(project(turn({ next: false })), rows, sessionKey);
    expect(rendered(rows)).toEqual(demoted);
  });

  it('demotes in a live-first session once the live final folds into the mirror and the run ends', () => {
    let rows = receive([], { state: 'final', message: { content: answer, timestamp: at + 50 } }, runId, 'chat');
    rows = latestHistoryWindow(project(turn({ next: false })), rows, sessionKey);
    expect(rows.filter(row => row.text === answer).map(row => row.id)).toEqual(['mirror']);
    expect(replies(rows)).toEqual(doubled);
    rows = receive(rows, lifecycle('end', at + 2_700));
    expect(rendered(rows)).toEqual(demoted);
  });

  it.each([1, 2, 3, 4])('demotes only once every proof row is loaded across a page cut at %i, through older, latest and cache', cut => {
    const raw = turn(); const before = project(raw.slice(0, cut)); const after = project(raw.slice(cut));
    expect(replies(before).filter(row => row === `narration:${recap}`)).toEqual([]);
    for (const merged of [olderHistoryWindow(before, after, sessionKey), latestHistoryWindow(after, before, sessionKey),
      latestHistoryWindow(restore(after), restore(before), sessionKey)]) {
      expect(rendered(merged)).toEqual(demoted);
      expect(rendered(restore(merged))).toEqual(demoted);
      expect(rendered(latestHistoryWindow(project(), merged, sessionKey))).toEqual(demoted);
    }
  });

  it('needs the native send’s own explicit final, so an old cache that normalized it stays a reply until history refreshes', () => {
    const rows = project();
    const old = JSON.parse(serializedTranscriptCache(rows), (key, value) => key === 'explicitFinal' ? undefined : value);
    const restored = parsedTranscriptCache(JSON.stringify(old));
    expect(restored.find(row => row.tool?.messageSend)?.tool?.messageSend).toEqual({ text: answer, final: true });
    expect(replies(restored)).toEqual(doubled);
    expect(rendered(latestHistoryWindow(project(), restored, sessionKey))).toEqual(demoted);
    expect(rows.find(row => row.tool?.messageSend)?.tool?.messageSend).toEqual({ text: answer, final: true, explicitFinal: true });
  });

  it('carries a mirror’s validated descriptor or its affirmed absence through cache, and refuses a malformed one', () => {
    const mirror = (rows: WorkspaceMessage[]) => rows.find(row => row.id === 'mirror')?.deliveryProvenance;
    const absent = { kind: 'message-tool', runId, descriptorAbsent: true };
    expect(mirror(project())).toEqual(absent);
    expect(mirror(restore(project()))).toEqual(absent);
    expect(mirror(project(turn({ descriptor: true })))).toEqual({ kind: 'message-tool', runId, final: true });
    expect(mirror(restore(project(turn({ descriptor: true }))))).toEqual({ kind: 'message-tool', runId, final: true });
    for (const final of ['yes', 'true', null, 1]) {
      const cached = JSON.parse(serializedTranscriptCache(project()), (key, value) => key === 'deliveryProvenance' ? { ...value, final } : value);
      const malformed = parsedTranscriptCache(JSON.stringify(cached));
      expect(mirror(malformed)).toEqual({ kind: 'message-tool', runId });
      expect(replies(malformed)).toEqual(doubled);
    }
    const progress = JSON.parse(serializedTranscriptCache(project()), (key, value) => key === 'deliveryProvenance' ? { ...value, final: false } : value);
    const vetoed = parsedTranscriptCache(JSON.stringify(progress));
    expect(mirror(vetoed)).toEqual({ kind: 'message-tool', runId, final: false });
    expect(replies(vetoed)).toEqual(doubled);
  });

  it('leaves an ordinary end_turn without a send unchanged', () => {
    expect(replies(project([turn()[3]!, turn()[4]!]))).toEqual([`assistant:${recap}`]);
  });
});

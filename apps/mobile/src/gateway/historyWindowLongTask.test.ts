import { describe, expect, it } from 'vitest';
import { latestHistoryWindow, latestPresentationWindow } from './historyWindow';
import { historyBoundary, reconcileHistoryCursor, recordHistoryTransport } from './historyTransport';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const row = (id: string, role: WorkspaceMessage['role'], text = id): WorkspaceMessage => ({ id, role, text, sessionKey: 'route', source: 'history', transcriptSessionId: 'generation' });
const live = (id: string): WorkspaceMessage => ({ id, role: 'tool', text: id, sessionKey: 'route', source: 'live' });
const task = (count: number) => [row('task', 'user'), ...Array.from({ length: count }, (_, index) => row(`tool-${index}`, 'tool'))];
const ids = (messages: WorkspaceMessage[]) => messages.map(message => message.id);

describe('a message sent during a long task', () => {
  it.each([['message', row('new', 'user')], ['compaction marker', row('new', 'boundary', '--- compaction ---')]])('keeps the newest rows on screen beside a new %s', (_name, added) => {
    const shown = latestPresentationWindow(task(700));
    expect(shown).toHaveLength(480);
    const next = latestPresentationWindow([...shown, added]);
    // This cut 480 rows to one. The rows are consecutive, so no gap needs a mark
    // and loading older history continues from the first of them.
    expect(ids(next)).toEqual([...Array.from({ length: 479 }, (_, index) => `tool-${index + 221}`), 'new']);
    expect(next.some(message => message.historyOmission)).toBe(false);
    expect(historyBoundary(next, 'route')?.id).toBe('tool-221');
  });
  it('stays consecutive when the newest page is read again', () => {
    const all = [...task(700), row('new', 'user')].map((message, index) => ({ ...message, displayPosition: { source: 'sqlite', rawSeq: index } }));
    let shown = latestPresentationWindow([...latestPresentationWindow(all.slice(0, -1)), all.at(-1)!]);
    for (let read = 0; read < 3; read += 1) shown = latestHistoryWindow(all.slice(-80), shown, 'route');
    expect(ids(shown)).toEqual(ids(all.slice(-480)));
    expect(shown.some(message => message.historyOmission)).toBe(false);
  });
  it('lets the finished part go once the newer rows fill a quarter of the window', () => {
    let shown = latestPresentationWindow([...task(700), row('new', 'user')]);
    const sizes: number[] = [];
    for (let index = 0; index < 200; index += 1) { shown = latestPresentationWindow([...shown, row(`later-${index}`, 'tool')]); sizes.push(shown.length); }
    expect(Math.min(...sizes)).toBe(120);
    expect(shown[0]?.id).toBe('new');
  });
  it('still leaves the old conversation when a new one starts', () => {
    const reset = row('reset', 'boundary', '──────  new conversation  ──────');
    const shown = latestPresentationWindow(task(700));
    expect(ids(latestPresentationWindow([...shown, reset]))).toEqual(['reset']);
    expect(ids(latestPresentationWindow([...shown, row('steer', 'user'), row('more', 'tool'), reset, row('hello', 'user')]))).toEqual(['steer', 'more', 'reset', 'hello']);
    const hello = { ...row('hello', 'user'), transcriptSessionId: 'next-generation' };
    expect(ids(latestPresentationWindow([...shown, hello]))).toEqual(['hello']);
    // Live rows carry no generation, so the task's own prompt has to tell.
    expect(ids(latestPresentationWindow([row('task', 'user'), ...Array.from({ length: 600 }, (_, index) => live(`live-${index}`)), hello]))).toEqual(['hello']);
  });
  it('drops a row stranded above an earlier gap instead of hiding the gap', () => {
    const shown = latestPresentationWindow([row('task', 'user', 'Two\nlines'), ...task(600).slice(1)]);
    expect(shown[1]).toMatchObject({ id: 'tool-122', historyOmission: { promptMessageId: 'task' } });
    // Early progress is placed by its time, between the prompt and the gap.
    const early: WorkspaceMessage = { ...row('live-item-run-0', 'narration'), narrationItemId: '0' };
    const next = latestPresentationWindow([shown[0]!, early, ...shown.slice(1), row('new', 'user')]);
    expect(ids(next)).toEqual([...ids(shown.slice(1)), 'new']);
    expect(next.some(message => message.historyOmission)).toBe(false);
    expect(historyBoundary(next, 'route')?.id).toBe('tool-122');
  });
  it.each([
    ['after a compaction marker', [row('task', 'user'), row('compact', 'boundary', '--- compaction ---')]],
    ['without a known prompt', [row('early', 'tool')]],
  ])('notices a new generation %s when the rows between carry none', (_name, before) => {
    const rows = [...before, ...Array.from({ length: 600 }, (_, index) => live(`live-${index}`))];
    expect(ids(latestPresentationWindow([...rows, { ...row('hello', 'user'), transcriptSessionId: 'next-generation' }]))).toEqual(['hello']);
    expect(latestPresentationWindow([...rows, row('hello', 'user')])).toHaveLength(480);
  });
  it('does not count a conversation that ended above the window', () => {
    const old = { ...row('old', 'tool'), transcriptSessionId: 'previous-generation' };
    const rows = [old, row('reset', 'boundary', 'new conversation'), ...Array.from({ length: 600 }, (_, index) => live(`live-${index}`)), row('hello', 'user')];
    expect(latestPresentationWindow(rows)).toHaveLength(480);
  });
  it('loads older history from a saved row before a progress record history pages do not hold', () => {
    const progress: WorkspaceMessage = { ...row('live-item-run-1', 'narration'), narrationItemId: '1' };
    expect(historyBoundary([progress, row('tool-5', 'tool')], 'route')?.id).toBe('tool-5');
    // A queued message leaves the queue under another id, so it is no anchor either.
    expect(historyBoundary([progress, row('pending-input:q1', 'user'), row('tool-5', 'tool')], 'route')?.id).toBe('tool-5');
    // With nothing better on screen there is no anchor, and paging starts from the newest page.
    expect(historyBoundary([progress, live('live-1')], 'route')).toBeUndefined();
    const placed: WorkspaceMessage = { ...progress, displayPosition: { source: 'sqlite', rawSeq: 4 } };
    expect(historyBoundary([placed, row('tool-5', 'tool')], 'route')?.id).toBe('live-item-run-1');
  });
  it('keeps paging from a progress row an older Gateway saved without a position', () => {
    const saved: WorkspaceMessage = { ...row('native-narration:generation:i1', 'narration'), narrationItemId: 'i1' };
    const newest = [row('m1', 'tool'), row('m2', 'tool')];
    const first = recordHistoryTransport({ sessionKey: 'route', nextOffset: 2, hasMore: true, totalMessages: 9 }, 0, newest, { sessionId: 'generation' });
    const older = recordHistoryTransport({ sessionKey: 'route', nextOffset: 3, hasMore: true, totalMessages: 9 }, 2, [saved], { sessionId: 'generation' }, first);
    expect(historyBoundary([saved, ...newest], 'route')?.id).toBe(saved.id);
    expect(reconcileHistoryCursor(older, [saved, ...newest], 'route')).toMatchObject({ nextOffset: 3, hasMore: true });
  });
  it('ignores an earlier generation when the first kept row names its own', () => {
    const old = { ...row('old', 'tool'), transcriptSessionId: 'previous-generation' };
    expect(latestPresentationWindow([old, ...task(479).slice(1), row('new', 'user')])).toHaveLength(480);
  });
});

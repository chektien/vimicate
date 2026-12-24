import { describe, expect, it } from 'vitest';
import { latestHistoryRefreshAction, olderPageHistoryPublication } from './historyReviewPublication';
import { latestHistoryWindow, latestPresentationWindow } from './historyWindow';
import { reconcileHistoryOmissions } from './historyOmission';
import { continueHistoryScan, historyBoundary, reconcileHistoryCursor, recordHistoryTransport } from './historyTransport';
import { settledQuestionsInWindow } from './gatewayQuestions';
import { newerHistoryWindow } from './newerHistoryWindow';
import { aboveLaterSavedTools, olderRowsAmongLive } from './olderHistoryPlacement';
import { loadVisibleOlderHistoryBatch } from './loadVisibleOlderHistoryBatch';
import type { HistoryCursor } from './historyPagination';
import type { OpenClawClient } from './OpenClawClient';
import type { QuestionRecord } from '../questions/questionTypes';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const sessionKey = 'route'; const sessionId = '00000000-0000-4000-8000-000000000343';
const at = (seq: number) => 1_798_000_000_000 + seq * 1000;
const base = (id: string, role: WorkspaceMessage['role'], seq: number): WorkspaceMessage => ({ id, role, text: id, sessionKey, timestamp: String(at(seq)) });
const saved = (seq: number, role: WorkspaceMessage['role'] = 'tool', id = `saved-${seq}`): WorkspaceMessage => ({ ...base(id, role, seq), source: 'history', transcriptSessionId: sessionId, displayPosition: { source: 'sqlite', rawSeq: seq },
  ...(role === 'tool' ? { runId: 'run', tool: { name: 'exec', summary: '', resultOf: `call-${seq}` } } : {}) });
const live = (seq: number): WorkspaceMessage => ({ ...base(`live-tool-run-call-${seq}`, 'tool', seq), source: 'live', runId: 'run' });
const range = <T,>(first: number, last: number, make: (seq: number) => T) => Array.from({ length: last - first + 1 }, (_, index) => make(first + index));
const seqs = (rows: WorkspaceMessage[]) => rows.map(row => (Number(row.timestamp) - at(0)) / 1000);
const marks = (rows: WorkspaceMessage[]) => rows.flatMap(row => row.historyOmission ? [row.id] : []);

describe('the omitted-content mark', () => {
  const wide = (seq: number) => ({ ...saved(seq, 'assistant'), text: Array.from({ length: 24 }, (_, line) => `${seq} ${line}`).join('\n') });
  const thread = [saved(0, 'user', 'task'), ...range(1, 40, wide)];
  it('survives a newest page that repeats the first kept row', () => {
    const shown = latestPresentationWindow(thread);
    expect(marks(shown)).toEqual([shown[1]!.id]);
    const page = thread.slice(thread.findIndex(row => row.id === shown[1]!.id));
    const next = latestHistoryWindow(page, shown, sessionKey);
    expect(marks(next)).toEqual([shown[1]!.id]);
    expect(historyBoundary(next, sessionKey)?.id).toBe(shown[1]!.id);
  });
  it('goes once a page holds the prompt, also when the first kept row is live', () => {
    const shown = latestPresentationWindow([saved(0, 'user', 'task'), ...range(1, 600, live)]);
    expect(marks(shown)).toEqual([shown[1]!.id]);
    const all = [saved(0, 'user', 'task'), ...range(1, 130, seq => saved(seq))];
    expect(marks(reconcileHistoryOmissions(all, shown, all))).toEqual([]);
  });
  it('never lands on a prompt that replaced the one it named', () => {
    const local: WorkspaceMessage = { ...base('local', 'user', 0), source: 'local', idempotencyKey: 'sub' };
    const shown = latestPresentationWindow([local, ...range(1, 600, live)]);
    const canonical = { ...saved(0, 'user', 'gw'), idempotencyKey: 'sub:user' };
    expect(marks(latestHistoryWindow([canonical, saved(1), saved(2)], shown, sessionKey).slice(0, 1))).toEqual([]);
    expect(marks(reconcileHistoryOmissions([saved(590)], shown, [saved(590)]))).toEqual([]);
  });
  it('moves to the next row when a refresh drops the progress record holding it', () => {
    const progress: WorkspaceMessage = { ...base('live-item-r-1', 'narration', 222), source: 'history', transcriptSessionId: sessionId, narrationItemId: '1',
      historyOmission: { promptMessageId: 'task', firstTailMessageId: 'live-item-r-1' } };
    const shown = [saved(0, 'user', 'task'), progress, ...range(223, 699, seq => saved(seq))];
    const next = latestHistoryRefreshAction(range(620, 699, seq => saved(seq)), sessionKey, () => shown)(shown);
    expect(marks(next)).toEqual(['saved-223']);
    expect(historyBoundary(next, sessionKey)?.id).toBe('saved-223');
  });
  it('goes with its prompt when the window moves past both', () => {
    const steer: WorkspaceMessage = { ...saved(1, 'user', 'steer'), historyOmission: { promptMessageId: 'task', firstTailMessageId: 'steer' } };
    expect(marks(latestPresentationWindow([saved(0, 'user', 'task'), steer, ...range(2, 480, seq => saved(seq))]))).toEqual([]);
  });
});

describe('loading older history below rows that are still live', () => {
  it('replaces live copies with their saved rows and keeps every row in order', () => {
    const shown = [...range(121, 520, live), ...range(521, 599, seq => saved(seq)), saved(600, 'user')];
    let visible = shown;
    for (const first of [441, 361, 281, 201, 121, 41]) {
      visible = olderPageHistoryPublication(visible, [], range(first, first + 79, seq => saved(seq)), sessionKey, [], true, 2048).visible;
      expect(seqs(visible)).toEqual(range(Math.min(121, first), 600, seq => seq));
    }
    expect(visible.some(row => row.source === 'live')).toBe(false);
  });
  it('shows a finished reply once', () => {
    const reply = (extra: Partial<WorkspaceMessage>): WorkspaceMessage => ({ ...saved(120, 'assistant'), text: 'All done.', runId: 'run', ...extra });
    const shown = [reply({ id: 'live-chat-run', source: 'live', state: 'complete', transcriptSessionId: undefined, displayPosition: undefined } as never), ...range(121, 130, live), saved(131)];
    const next = olderPageHistoryPublication(shown, [], [...range(61, 119, seq => saved(seq)), reply({})], sessionKey, [], true, 2048).visible;
    expect(next.filter(row => row.text === 'All done.')).toHaveLength(1);
    expect(seqs(next)).toEqual(range(61, 131, seq => seq));
  });
  it('keeps each older page of an earlier archived session above the last', () => {
    const archived = (seq: number, generation = 'g1'): WorkspaceMessage => ({ ...base(`archive:${generation}:${seq}`, 'assistant', seq), source: 'history', transcriptSessionId: generation, displayPosition: { source: generation, rawSeq: seq } });
    const current = range(200, 210, seq => saved(seq));
    const first = olderPageHistoryPublication(current, [], range(100, 199, seq => archived(seq)), sessionKey, [], true, 2048).visible;
    const second = olderPageHistoryPublication(first, [], range(0, 99, seq => archived(seq)), sessionKey, [], true, 2048).visible;
    expect(seqs(second)).toEqual(range(0, 210, seq => seq));
    const third = olderPageHistoryPublication(second, [], range(-50, -1, seq => archived(seq, 'g0')), sessionKey, [], true, 2048).visible;
    expect(seqs(third)).toEqual(range(-50, 210, seq => seq));
    expect(seqs(newerHistoryWindow(range(0, 99, seq => archived(seq)), [...range(100, 199, seq => archived(seq)), ...current], sessionKey, 'archive:g1:0'))).toEqual(range(0, 210, seq => seq));
  });
  it('puts an earlier generation above every row of the current one, whatever its kind', () => {
    const archived = range(0, 99, (seq): WorkspaceMessage => ({ ...base(`archive:g1:${seq}`, 'assistant', seq), source: 'history', transcriptSessionId: 'g1', displayPosition: { source: 'g1', rawSeq: seq } }));
    const activity: WorkspaceMessage = { ...saved(200), id: 'activity', displayPosition: { source: 'sqlite', rawSeq: 200, activity: { scopeId: 's', afterRawSeq: null, startOrder: 0 } } };
    const queued: WorkspaceMessage = { ...base('pending-input:q', 'user', 199), source: 'history', transcriptSessionId: sessionId };
    const progress: WorkspaceMessage = { ...base('live-item-r-i', 'narration', 198), source: 'history', transcriptSessionId: sessionId, narrationItemId: 'i' };
    for (const first of [activity, queued, progress]) expect(olderRowsAmongLive(archived, [first, saved(201)], sessionKey).map(row => row.id)).toEqual([...archived.map(row => row.id), first.id, 'saved-201']);
  });
  describe('beside rows the Gateway did not time', () => {
    const archived = range(0, 99, (seq): WorkspaceMessage => ({ ...base(`archive:g1:${seq}`, 'assistant', seq), source: 'history', transcriptSessionId: 'g1', displayPosition: { source: 'g1', rawSeq: seq } }));
    const local = (seq: number, id = 'task'): WorkspaceMessage => ({ ...base(id, 'user', seq), source: 'local', idempotencyKey: 'sub' });
    const placed = (older: WorkspaceMessage[], current: WorkspaceMessage[]) => olderRowsAmongLive(older, current, sessionKey).map(row => row.id);
    const marked = (prompt: WorkspaceMessage) => latestPresentationWindow([prompt, ...range(2001, 2600, live)]);
    it.each([['saved', saved(2000, 'user', 'task')], ['local', local(2000)]])('puts earlier conversations above a %s prompt and its own task below it', (_kind, prompt) => {
      const shown = marked(prompt);
      expect(placed(archived, shown).slice(0, 101)).toEqual([...archived.map(row => row.id), 'task']);
      const turn = [saved(100, 'user', 'u1'), saved(200, 'assistant', 'a1')];
      expect(placed(turn, shown).slice(0, 3)).toEqual(['u1', 'a1', 'task']);
      expect(placed([saved(2010)], shown)[0]).toBe('task');
      expect(placed([...archived, saved(2010)], shown).slice(99, 102)).toEqual(['archive:g1:99', 'task', 'saved-2010']);
    });
    it('is not misled by a device clock that is off, or by a row without a time', () => {
      const ahead = marked({ ...local(2005), runId: 'run' });
      expect(placed([saved(2001), saved(2002)], ahead)[0]).toBe('task');
      const untimed = { ...saved(201), timestamp: undefined } as unknown as WorkspaceMessage;
      expect(placed([saved(100, 'user', 'u1'), untimed], marked(local(2000))).slice(0, 3)).toEqual(['u1', 'saved-201', 'task']);
      const notice: WorkspaceMessage = { ...base('command-1', 'command', 151), source: 'live', state: 'complete' };
      const older = range(100, 200, seq => saved(seq));
      expect(placed(older, [notice, live(203), saved(204)])).toEqual([...older.map(row => row.id), 'command-1', live(203).id, 'saved-204']);
    });
    it('puts the turn before a local prompt above it when one page holds both', () => {
      const canonical = { ...saved(2002, 'user', 'gw'), idempotencyKey: 'sub:user' };
      const next = olderPageHistoryPublication(marked(local(2000)), [], [saved(1998, 'user', 'u1'), saved(1999, 'assistant', 'a1'), canonical, saved(2003)], sessionKey, [], true, 2048).visible;
      expect(next.filter(row => row.role !== 'tool' && row.role !== 'run').map(row => row.text)).toEqual(['u1', 'a1', 'task']);
    });
    it('keeps an untimed row, a reset and a new prompt below what came before them', () => {
      const untimed = { ...live(150), id: 'live-note', role: 'narration', timestamp: undefined } as unknown as WorkspaceMessage;
      const older = range(100, 200, seq => saved(seq));
      expect(placed(older, [untimed, saved(201)])).toEqual([...older.map(row => row.id), untimed.id, 'saved-201']);
      // The device clock runs behind, so both look earlier than the rows above them.
      const reset: WorkspaceMessage = { ...base('reset', 'boundary', 150), source: 'live' };
      for (const page of [older, archived.map(row => ({ ...row, timestamp: String(at(190)) }))]) {
        expect(placed(page, [reset, local(160, 'new'), live(203), saved(204)])).toEqual([...page.map(row => row.id), 'reset', 'new', live(203).id, 'saved-204']);
      }
    });
  });
  it('does not take the same words of another generation for a finished reply', () => {
    const reply = { ...base('live-chat-run', 'assistant', 120), source: 'live' as const, state: 'complete' as const, text: 'Done.', runId: 'run', transcriptSessionId: 'other' };
    expect(olderRowsAmongLive([{ ...saved(100, 'assistant'), text: 'Done.', runId: 'run' }], [reply, saved(121)], sessionKey).map(row => row.id)).toContain('live-chat-run');
  });
  it('keeps a live row without a saved copy at its own time', () => {
    const note: WorkspaceMessage = { ...base('live-item-run-a', 'narration', 100.5), source: 'live', runId: 'run' };
    const next = olderPageHistoryPublication([note, ...range(121, 130, live), saved(131)], [], range(61, 120, seq => saved(seq)), sessionKey, [], true, 2048).visible;
    expect(seqs(next)).toEqual([...range(61, 100, seq => seq), 100.5, ...range(101, 131, seq => seq)]);
  });
});

describe('paging from a window that holds no saved row', () => {
  const all = [saved(0, 'user', 'task'), ...range(1, 599, seq => saved(seq))];
  const wire = (row: WorkspaceMessage) => ({ role: row.role === 'tool' ? 'toolResult' : row.role, timestamp: Number(row.timestamp), toolCallId: `call-${row.displayPosition!.rawSeq}`, toolName: 'exec',
    ...(row.role === 'tool' ? { idempotencyKey: `codex-app-server:thread:turn:tool:call-${row.displayPosition!.rawSeq}:result` } : {}),
    content: [{ type: 'text', text: row.text }], __openclaw: { id: row.id, seq: row.displayPosition!.rawSeq, runId: 'run', transcriptPosition: { source: 'sqlite', rawSeq: row.displayPosition!.rawSeq } } });
  const history = async (_key: string, limit: number, offset: number) => { const end = all.length - offset; const page = all.slice(Math.max(0, end - limit), end);
    return { sessionKey, sessionId, offset, totalMessages: all.length, messages: page.map(wire), hasMore: end - limit > 0, ...(end - limit > 0 ? { nextOffset: offset + page.length } : {}) }; };
  const client = { history, decorateMessages: (rows: WorkspaceMessage[]) => rows } as unknown as OpenClawClient;
  it('starts again from the newest page and reaches the first message', async () => {
    const newest = range(520, 599, seq => saved(seq));
    const cursor = recordHistoryTransport({ sessionKey, nextOffset: 80, hasMore: true, totalMessages: 600 }, 0, newest, { sessionId });
    let visible = range(120, 599, live);
    let current: HistoryCursor | null = reconcileHistoryCursor(cursor, visible, sessionKey);
    expect(current).toMatchObject({ nextOffset: 0, hasMore: true });
    for (let load = 0; load < 8 && current?.hasMore; load += 1) {
      const batch = await loadVisibleOlderHistoryBatch({ client, sessionKey, path: '', visible, narration: [], cursor: current, archive: null, context: {}, owns: () => true });
      expect(batch.problem).toBeUndefined();
      visible = olderPageHistoryPublication(visible, [], batch.older, sessionKey, [], true, 2048).visible;
      current = reconcileHistoryCursor(batch.cursor, visible, sessionKey);
    }
    expect(seqs(visible)).toEqual(range(0, 599, seq => seq));
  });
  it('starts again when the row it was looking for has left the window too', () => {
    const stale: HistoryCursor = { sessionKey, nextOffset: 80, hasMore: true, totalMessages: 600, transport: { receipts: [], boundary: 'gone', scan: { offset: 80, revalidate: true } } };
    const next = reconcileHistoryCursor(stale, range(120, 599, live), sessionKey)!;
    expect(next).toMatchObject({ nextOffset: 0, transport: { scan: { offset: 0, revalidate: false } } });
    expect(next.transport?.boundary).toBeUndefined();
    // A scan without a boundary carries on from where it stopped.
    const going = { ...next, nextOffset: 160, transport: { receipts: [], scan: { offset: 160, revalidate: false } } };
    expect(reconcileHistoryCursor(going, range(120, 599, live), sessionKey)).toBe(going);
  });
  it.each([[true, 80], [false, null]])('starts again below a prompt whose task left only live rows (more history %s)', (hasMore, nextOffset) => {
    const page = [saved(0, 'user', 'task'), ...range(1, 79, seq => saved(seq))];
    const cursor = reconcileHistoryCursor(recordHistoryTransport({ sessionKey, nextOffset, hasMore, totalMessages: hasMore ? 200 : 80 }, 0, page, { sessionId }), page, sessionKey);
    const shown = latestPresentationWindow([...page, ...range(80, 700, live)]);
    expect(marks(shown)).toEqual([shown[1]!.id]); expect(shown.filter(row => row.source === 'history')).toHaveLength(1);
    expect(reconcileHistoryCursor(cursor, shown, sessionKey)).toMatchObject({ nextOffset: 0, hasMore: true, transport: { scan: { revalidate: false } } });
  });
  it('does not keep offering older history a thread does not have', async () => {
    const none = { ...client, history: async () => ({ sessionKey, sessionId, offset: 0, totalMessages: 0, messages: [], hasMore: false }) } as unknown as OpenClawClient;
    const shown = latestPresentationWindow([{ ...base('local', 'user', 0), source: 'local' }, ...range(1, 600, live)]); expect(marks(shown)).toHaveLength(1);
    const empty = recordHistoryTransport({ sessionKey, nextOffset: null, hasMore: false, totalMessages: 0 }, 0, [], { sessionId });
    expect(reconcileHistoryCursor(empty, shown, sessionKey)).toBe(empty);
    // Records were read before and are gone now: one scan settles it.
    const lost = reconcileHistoryCursor({ ...empty, transport: { receipts: [{ offset: 0, nextOffset: null, total: 1, sessionId, members: ['gone'] }] } }, shown, sessionKey)!;
    expect(lost.hasMore).toBe(true);
    const batch = await loadVisibleOlderHistoryBatch({ client: none, sessionKey, path: '', visible: shown, narration: [], cursor: lost, archive: null, context: {}, owns: () => true });
    expect(reconcileHistoryCursor(batch.cursor, shown, sessionKey)?.hasMore).toBe(false);
  });
  it('does not take a queued input or a progress record for a lost page', () => {
    const queued: WorkspaceMessage = { ...base('pending-input:q1', 'user', 1), source: 'history', transcriptSessionId: sessionId };
    const progress: WorkspaceMessage = { ...base('live-item-r-i', 'narration', 2), source: 'history', transcriptSessionId: sessionId };
    const cursor = recordHistoryTransport({ sessionKey, nextOffset: null, hasMore: false, totalMessages: 0 }, 0, [queued, progress], { sessionId });
    expect(reconcileHistoryCursor(cursor, [{ ...base('local', 'user', 1), source: 'local', idempotencyKey: 'sub' }], sessionKey)).toBe(cursor);
  });
  it('settles a scan that found nothing to anchor', () => {
    const lost: HistoryCursor = { sessionKey, nextOffset: null, hasMore: false, totalMessages: 1, transport: { receipts: [{ offset: 0, nextOffset: null, total: 1, sessionId, members: ['gone'] }] } };
    const rows = [live(1)]; expect(reconcileHistoryCursor(lost, rows, sessionKey)?.hasMore).toBe(true);
    const done = continueHistoryScan(lost, rows, false);
    expect(reconcileHistoryCursor(done, rows, sessionKey)).toBe(done);
  });
  it('leaves a complete short thread alone', () => {
    const cursor = recordHistoryTransport({ sessionKey, nextOffset: null, hasMore: false, totalMessages: 0 }, 0, [], { sessionId });
    expect(reconcileHistoryCursor(cursor, [live(1)], sessionKey)).toBe(cursor);
  });
});

it('places live tool rows above saved ones that happened later in the same run', () => {
  const shown = range(300, 475, live);
  const page = [...range(435, 475, seq => saved(seq)), { ...saved(476, 'assistant', 'final'), runId: 'run' }, ...range(477, 514, seq => ({ ...saved(seq), runId: 'next' }))];
  expect(seqs(latestHistoryWindow(page, shown, sessionKey))).toEqual([...range(300, 434, seq => seq), ...range(435, 514, seq => seq)]);
});

it('steps above later progress and steering of the same run, not above another run', () => {
  const note = (seq: number, runId: string): WorkspaceMessage => ({ ...saved(seq, 'narration'), runId, narrationItemId: `n${seq}` });
  const steer = { ...saved(471, 'user', 'steer'), runId: 'run' };
  const page = [...range(435, 439, seq => saved(seq)), note(440, 'run'), ...range(441, 470, seq => saved(seq)), steer, ...range(472, 475, seq => saved(seq)), { ...saved(476, 'assistant', 'final'), runId: 'run' }];
  expect(seqs(latestHistoryWindow(page, range(300, 434, live), sessionKey).filter(row => row.role !== 'run'))).toEqual(range(300, 476, seq => seq));
  expect(aboveLaterSavedTools([{ ...saved(10), runId: 'other' }, saved(11)], 2, live(5))).toBe(1);
});

it('keeps the footer of a finished run after its prompt leaves the window', () => {
  const done = saved(500, 'assistant', 'final');
  const shown = latestPresentationWindow(latestHistoryWindow([saved(0, 'user', 'task'), ...range(1, 60, seq => saved(seq)), done], [], sessionKey));
  expect(shown.at(-1)?.id).toBe('history-run-final');
  const later = [...shown.slice(1), saved(501, 'user', 'new')];
  const next = latestHistoryWindow([...range(40, 60, seq => saved(seq)), done, saved(501, 'user', 'new')], later, sessionKey);
  expect(next.slice(-3).map(row => row.id)).toEqual(['final', 'history-run-final', 'new']);
  expect(newerHistoryWindow(next, [saved(501, 'user', 'new'), saved(502)], sessionKey, next[0]!.id).map(row => row.id)).toContain('history-run-final');
  const foreign = next.map(row => row.id === 'history-run-final' ? { ...row, transcriptSessionId: 'other' } : row);
  expect(latestHistoryWindow([done, saved(501, 'user', 'new')], foreign, sessionKey).some(row => row.id === 'history-run-final')).toBe(false);
});

describe('settled questions above the loaded window', () => {
  const question = (status: QuestionRecord['status'], seq: number, extra: Partial<QuestionRecord> = {}): QuestionRecord => ({ id: `${status}-${seq}`, sessionKey, createdAtMs: at(seq), expiresAtMs: at(seq) + 1000, status,
    questions: [{ questionId: 'q', header: '', question: 'Go?', options: [{ label: 'Yes' }] }], ...extra });
  const rows = range(100, 110, seq => saved(seq));
  const kept = (records: QuestionRecord[], messages = rows) => settledQuestionsInWindow(messages, records).map(record => record.id);
  it('wait for their part of the history, unlike a question that still needs an answer', () => {
    expect(kept([question('expired', 10), question('answered', 20), question('cancelled', 30), question('pending', 40), question('answered', 105)])).toEqual(['pending-40', 'answered-105']);
    expect(kept([question('answered', 20)], [saved(5), ...rows])).toEqual(['answered-20']);
  });
  it('wait too when they belong to the omitted part of the task on screen', () => {
    const shown = latestPresentationWindow([{ ...saved(0, 'user', 'task'), runId: 'run' }, ...range(1, 600, seq => saved(seq))]);
    expect(kept([question('answered', 50, { runId: 'run' }), question('answered', 550, { runId: 'run' })], shown)).toEqual(['answered-550']);
  });
  it('stay when their answer is unconfirmed or the window has no time', () => {
    expect(kept([question('answered', 20, { answerDelivery: 'unconfirmed' })])).toEqual(['answered-20']);
    expect(kept([question('answered', 20)], [])).toEqual(['answered-20']);
  });
});

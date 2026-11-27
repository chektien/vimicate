import { describe, expect, it } from 'vitest';
import { questionMessages } from '../gateway/gatewayQuestions';
import type { QuestionRecord } from '../questions/questionTypes';
import { questionCardSearchText } from '../questions/questionSearchText';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { createTranscriptBuffer } from './transcriptBuffer';
import { nextTranscriptSearchCursor } from './transcriptMessageSearch';
import { applyTranscriptSearch, createTranscriptVimState } from './transcriptVim';

// Synthetic fixtures only.
const base: WorkspaceMessage[] = [
  { id: 'u1', role: 'user', text: 'Please review the synthetic layout', sessionKey: 's', timestamp: '1' },
  { id: 'a1', role: 'assistant', text: 'The synthetic layout is ready.\nSecond line mentions a badge.', sessionKey: 's', timestamp: '2' },
  { id: 'a2', role: 'assistant', text: 'Later reply about the badge again.', sessionKey: 's', timestamp: '9' },
];
const record = (extra: Partial<QuestionRecord> = {}): QuestionRecord => ({
  id: 'q1', sessionKey: 's', createdAtMs: 3, expiresAtMs: 99, status: 'answered',
  questions: [{ questionId: 'r', header: 'Layout check', question: 'Does the synthetic widget stay on one line?', options: [{ label: 'Approve layout', description: 'Widget fits' }, { label: 'Request tweaks' }] }],
  answers: { answers: { r: ['Approve layout'] } }, ...extra,
});
const at = (row: number, column = 0) => ({ row, column });

describe('transcript search reaches question card text', () => {
  it('lands on the card row for its header, prompt and answer', () => {
    const rows = questionMessages(base, [record()]);
    const buffer = createTranscriptBuffer(rows);
    const card = buffer.firstRowByMessage[rows.findIndex(row => row.question)]!;
    for (const query of ['layout check', 'stay on one line']) {
      expect(nextTranscriptSearchCursor(buffer, query, at(0), 1)).toEqual(at(card));
    }
    expect(nextTranscriptSearchCursor(buffer, 'approve layout', at(0), 1)?.row).toBe(card);
  });

  it('matches option labels and descriptions only while the card shows them', () => {
    const pendingRows = questionMessages(base, [record({ status: 'pending', answers: undefined })]);
    const pending = createTranscriptBuffer(pendingRows);
    const card = pending.firstRowByMessage[pendingRows.findIndex(row => row.question)]!;
    expect(nextTranscriptSearchCursor(pending, 'request tweaks', at(0), 1)).toEqual(at(card));
    expect(nextTranscriptSearchCursor(pending, 'widget fits', at(0), 1)).toEqual(at(card));
    const answered = createTranscriptBuffer(questionMessages(base, [record()]));
    expect(nextTranscriptSearchCursor(answered, 'request tweaks', at(0), 1)).toBeNull();
    expect(nextTranscriptSearchCursor(answered, 'widget fits', at(0), 1)).toBeNull();
  });

  it('finds the answered card and the pending card offering a response, never an answered card that only offered it', () => {
    const offered = (id: string, created: number, answer?: string): QuestionRecord => ({
      id, sessionKey: 's', createdAtMs: created, expiresAtMs: 99, status: answer ? 'answered' : 'pending',
      questions: [{ questionId: 'r', header: 'Review', question: `Synthetic review ${id}?`, options: [{ label: 'Looks good' }, { label: 'Needs changes' }, { label: 'Review later' }] }],
      ...(answer ? { answers: { answers: { r: [answer] } } } : {}) });
    const rows = questionMessages(base, [offered('one', 3, 'Looks good'), offered('two', 4, 'Review later'), offered('three', 5)]);
    const buffer = createTranscriptBuffer(rows);
    const row = (id: string) => buffer.firstRowByMessage[rows.findIndex(candidate => candidate.question?.id === id)]!;
    const hit = nextTranscriptSearchCursor(buffer, 'review la', at(0), 1)!;
    expect(hit.row).toBe(row('two'));
    expect(nextTranscriptSearchCursor(buffer, 'review la', hit, 1)).toEqual(at(row('three')));
    expect(nextTranscriptSearchCursor(buffer, 'review la', at(row('three')), 1)?.row).toBe(row('two'));
  });

  it('keeps ordinary matches in order around the card and repeats past it with n', () => {
    const rows = questionMessages(base, [record({ questions: [{ questionId: 'r', header: '', question: 'Is the badge right?', options: [{ label: 'Yes' }] }] })]);
    const buffer = createTranscriptBuffer(rows);
    const card = buffer.firstRowByMessage[rows.findIndex(row => row.question)]!;
    const first = nextTranscriptSearchCursor(buffer, 'badge', at(0), 1)!;
    expect(first.row).toBeLessThan(card);
    const second = nextTranscriptSearchCursor(buffer, 'badge', first, 1)!;
    expect(second).toEqual(at(card));
    const third = nextTranscriptSearchCursor(buffer, 'badge', second, 1)!;
    expect(third.row).toBeGreaterThan(card);
    expect(nextTranscriptSearchCursor(buffer, 'badge', third, -1)).toEqual(at(card));
  });

  it('moves the Vim cursor onto a pending card found by its prompt', () => {
    const rows = questionMessages(base, [record({ status: 'pending', answers: undefined })]);
    const buffer = createTranscriptBuffer(rows);
    const card = buffer.firstRowByMessage[rows.findIndex(row => row.question)]!;
    const result = applyTranscriptSearch(buffer, createTranscriptVimState(buffer), 'synthetic widget', 1);
    expect(result.matched).toBe(true);
    expect(result.state.cursor.row).toBe(card);
  });

  it('never indexes a secret answer, but keeps the visible prompt searchable', () => {
    const secret = record({ questions: [{ questionId: 'r', header: 'Token', question: 'Enter the synthetic access value', options: [], isSecret: true }], answers: { answers: { r: ['hunter-two-synthetic'] } } });
    expect(questionCardSearchText({ id: 'x', role: 'approval', text: '', question: secret })).not.toContain('hunter-two-synthetic');
    const buffer = createTranscriptBuffer(questionMessages(base, [secret]));
    expect(nextTranscriptSearchCursor(buffer, 'hunter-two', at(0), 1)).toBeNull();
    expect(nextTranscriptSearchCursor(buffer, 'synthetic access value', at(0), 1)).not.toBeNull();
  });

  it('finds async question cards by title, never by option or when private', () => {
    const asyncCard: WorkspaceMessage = { id: 'aq', role: 'assistant', text: 'Choose a synthetic option', sessionKey: 's', asyncQuestion: { itemId: 'i1', questions: [{ title: 'Pick the synthetic palette', options: ['Warm tones', 'Cool tones'] }] } };
    const buffer = createTranscriptBuffer([...base, asyncCard]);
    const card = buffer.firstRowByMessage[base.length]!;
    expect(nextTranscriptSearchCursor(buffer, 'synthetic palette', at(0), 1)).toEqual(at(card));
    expect(nextTranscriptSearchCursor(buffer, 'cool tones', at(0), 1)).toBeNull();
    const hidden = createTranscriptBuffer([...base, { ...asyncCard, asyncQuestionPrivate: true, text: 'Private input · Answer elsewhere in OpenClaw.' }]);
    expect(nextTranscriptSearchCursor(hidden, 'synthetic palette', at(0), 1)).toBeNull();
  });

  it('adds nothing to the transcript buffer, so rows, line numbers and yank are unchanged', () => {
    const rows = questionMessages(base, [record()]);
    const buffer = createTranscriptBuffer(rows);
    expect(buffer.lines.map(line => line.text)).toEqual(rows.flatMap(row => row.text.split('\n')));
    expect(buffer.lines.some(line => line.text.includes('stay on one line'))).toBe(false);
  });

  it('lands on the controls of an async question that follows prose, not on its first prose line', () => {
    const prose = Array.from({ length: 30 }, (_, index) => `Synthetic context line ${index}`).join('\n');
    const asyncCard: WorkspaceMessage = { id: 'aq', role: 'assistant', text: prose, sessionKey: 's',
      asyncQuestion: { itemId: 'i2', questions: [{ title: 'Pick a synthetic mode', options: ['Quiet mode', 'Loud mode'] }] } };
    const buffer = createTranscriptBuffer([...base, asyncCard]);
    const last = buffer.lastRowByMessage[base.length]!;
    expect(last).toBeGreaterThan(buffer.firstRowByMessage[base.length]!);
    expect(nextTranscriptSearchCursor(buffer, 'pick a synthetic mode', at(0), 1)).toEqual(at(last));
  });

  it('stops once on an answered card whose status line already matches', () => {
    const rows = questionMessages(base, [record()]);
    const buffer = createTranscriptBuffer(rows);
    const card = buffer.firstRowByMessage[rows.findIndex(row => row.question)]!;
    const first = nextTranscriptSearchCursor(buffer, 'approve layout', at(0), 1)!;
    expect(first.row).toBe(card);
    expect(first.column).toBeGreaterThan(0);
    expect(nextTranscriptSearchCursor(buffer, 'approve layout', first, 1)).toEqual(first);
  });

  it('still reaches the controls when the question title also appears in earlier prose', () => {
    const prose = ['Pick a synthetic mode before we continue.', ...Array.from({ length: 29 }, (_, index) => `Synthetic context line ${index}`)].join('\n');
    const asyncCard: WorkspaceMessage = { id: 'aq', role: 'assistant', text: prose, sessionKey: 's',
      asyncQuestion: { itemId: 'i3', questions: [{ title: 'Pick a synthetic mode', options: ['Quiet mode', 'Loud mode'] }] } };
    const buffer = createTranscriptBuffer([...base, asyncCard]);
    const first = buffer.firstRowByMessage[base.length]!; const last = buffer.lastRowByMessage[base.length]!;
    const prosehit = nextTranscriptSearchCursor(buffer, 'pick a synthetic mode', at(0), 1)!;
    expect(prosehit.row).toBe(first);
    expect(nextTranscriptSearchCursor(buffer, 'pick a synthetic mode', prosehit, 1)).toEqual(at(last));
  });
});

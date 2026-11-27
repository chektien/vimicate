import { expect, it } from 'vitest';
import { brokerPendingQuestionCounts, combinedPendingQuestionCounts, projectsWithPendingQuestions, pendingQuestionLabel, projectsWithQuestionDelivery, questionDeliveryMarker } from './pendingQuestionPresentation';
import type { QuestionRecord } from './questionTypes';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { presentWorkspaceProjects, visibleWorkspaceProjects } from '../workspace/workspacePresentation';

const project = (key: string, root?: string): WorkspaceProject => ({ id: key, sessionKey: key, name: key, path: '', branch: '', starred: false, threadCount: 1, state: 'idle', kind: root ? 'thread' : 'project', rootSessionKey: root ?? key });
const question = (sessionKey: string, id: string, status: QuestionRecord['status'] = 'pending'): QuestionRecord => ({ sessionKey, id, status, createdAtMs: 1, expiresAtMs: 9999999999999, questions: [{ questionId: 'pick', header: 'Pick', question: 'Which?', options: [{ label: 'A' }] }] });

it('counts distinct pending requests only, with no scope inferred from selection or prose', () => {
  const records = [question('a', 'one'), question('a', 'one'), question('a', 'two'), question('b', 'one'), question('a', 'done', 'answered'), question('a', 'cancel', 'cancelled'), question('b', 'expire', 'expired')];
  expect([...brokerPendingQuestionCounts(records)]).toEqual([['a', 2], ['b', 1]]);
});

it('rolls up child questions before folding without rolling up run or unread state', () => {
  const input = [project('root'), { ...project('a', 'root'), unread: true, runPhase: 'failed' as const }, project('b', 'root'), project('other')];
  const result = projectsWithPendingQuestions(input, new Map([['a', 2], ['b', 1], ['unregistered', 8]]));
  expect(result[0]?.pendingQuestions).toEqual({ own: 0, total: 3, threads: 2 });
  expect(pendingQuestionLabel(result[0]!, true)).toBe('Question pending in 2 threads');
  expect(pendingQuestionLabel(result[1]!, false)).toBe('2 questions pending');
  expect(result[0]?.unread).toBeUndefined(); expect(result[0]?.runPhase).toBeUndefined();
  expect(result[1]?.unread).toBe(true); expect(result[1]?.runPhase).toBe('failed');
  expect(result[3]).toBe(input[3]);
  const folded = visibleWorkspaceProjects(presentWorkspaceProjects(result, 'manual'), 'manual', new Set(['root']));
  expect(folded.some(row => row.kind === 'thread')).toBe(false);
  expect(folded.find(row => row.sessionKey === 'root')?.pendingQuestions?.total).toBe(3);
});

it('combines root and child counts, clears derived markers and does not double-count duplicate bindings', () => {
  const input = [project('root'), project('a', 'root'), project('a', 'root')];
  const result = projectsWithPendingQuestions(input, new Map([['root', 1], ['a', 2]]));
  expect(result[0]?.pendingQuestions).toEqual({ own: 1, total: 3, threads: 1 });
  expect(pendingQuestionLabel(result[0]!, true)).toBe('3 questions pending');
  expect(projectsWithPendingQuestions(result, new Map()).every(row => row.pendingQuestions === undefined)).toBe(true);
  const one = projectsWithPendingQuestions(input, new Map([['a', 1]]));
  expect(pendingQuestionLabel(one[0]!, true)).toBe('Question pending in 1 thread');
});

it('rolls up independent broker and async questions without replacing either source', () => {
  const broker = brokerPendingQuestionCounts([question('a', 'broker'), question('root', 'root-question')]);
  const counts = combinedPendingQuestionCounts(broker, new Map([['a', 1], ['b', 1]]));
  const result = projectsWithPendingQuestions([project('root'), project('a', 'root'), project('b', 'root')], counts);
  expect(result[0]?.pendingQuestions).toEqual({ own: 1, total: 4, threads: 2 });
  expect(result[1]?.pendingQuestions).toEqual({ own: 2, total: 2, threads: 0 });
  expect([...broker]).toEqual([['a', 1], ['root', 1]]);
});

it('marks only the owning session while child threads are shown, keeping the roll-up for a folded root', () => {
  const childOnly = projectsWithPendingQuestions([project('root'), project('a', 'root')], new Map([['a', 1]]));
  expect(pendingQuestionLabel(childOnly[0]!, false)).toBe('');
  expect(pendingQuestionLabel(childOnly[1]!, false)).toBe('Question pending');
  expect(pendingQuestionLabel(childOnly[0]!, true)).toBe('Question pending in 1 thread');
  const both = projectsWithPendingQuestions([project('root'), project('a', 'root'), project('b', 'root')], new Map([['root', 1], ['a', 2], ['b', 1]]));
  expect(pendingQuestionLabel(both[0]!, false)).toBe('Question pending');
  expect(pendingQuestionLabel(both[0]!, true)).toBe('4 questions pending');
  expect(pendingQuestionLabel(both[1]!, false)).toBe('2 questions pending');
});

const delivery = (sending: number, unconfirmed: number, failed: number) => ({ sending, unconfirmed, failed });

it('keeps own, total and per-state thread delivery counts across sources without double-counting a duplicate or unregistered thread', () => {
  const input = [project('root'), project('a', 'root'), project('a', 'root'), project('b', 'root'), project('orphan', 'gone')];
  const result = projectsWithQuestionDelivery(input, new Map([['root', delivery(1, 0, 0)], ['a', delivery(0, 1, 1)]]), new Map([['a', delivery(0, 0, 1)], ['b', delivery(1, 0, 0)], ['orphan', delivery(0, 0, 3)]]));
  expect(result[0]?.questionDelivery).toEqual({ own: delivery(1, 0, 0), total: delivery(2, 1, 2), threads: delivery(1, 1, 1) });
  expect(result[1]?.questionDelivery).toEqual({ own: delivery(0, 1, 2), total: delivery(0, 1, 2), threads: delivery(0, 0, 0) });
  expect(result[4]?.questionDelivery?.own).toEqual(delivery(0, 0, 3));
  expect(questionDeliveryMarker(result[0]!, false)).toEqual({ label: 'Sending answer', failed: false });
  expect(questionDeliveryMarker(result[0]!, true)).toEqual({ label: 'Sending answer, Answer not confirmed in 1 thread', failed: true });
  expect(questionDeliveryMarker(result[1]!, false)).toEqual({ label: '2 answers not confirmed. Open to retry', failed: true });
  expect(projectsWithQuestionDelivery(result).every(row => row.questionDelivery === undefined)).toBe(true);
});

it('names the thread count for each folded delivery state and stays silent for a root with no delivery', () => {
  const family = [project('root'), project('a', 'root'), project('b', 'root')];
  const two = projectsWithQuestionDelivery(family, new Map([['a', delivery(0, 0, 1)], ['b', delivery(1, 0, 1)]]))[0]!;
  expect(questionDeliveryMarker(two, true)).toEqual({ label: 'Answer not confirmed in 2 threads', failed: true });
  expect(questionDeliveryMarker(two, false)).toEqual({ label: '', failed: false });
  const waiting = projectsWithQuestionDelivery(family, new Map([['b', delivery(0, 2, 0)]]))[0]!;
  expect(questionDeliveryMarker(waiting, true)).toEqual({ label: 'Answer awaiting confirmation in 1 thread', failed: false });
  expect(questionDeliveryMarker(project('root'), true)).toEqual({ label: '', failed: false });
});

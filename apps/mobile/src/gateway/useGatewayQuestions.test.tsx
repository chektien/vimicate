// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useGatewayQuestions } from './useGatewayQuestions';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { OpenClawClient } from './OpenClawClient';
import type { QuestionRecord } from '../questions/questionTypes';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import { profileHasOperatorScope } from './gatewayAuthorization';
const record: QuestionRecord = { id: 'qa', sessionKey: 'qa', createdAtMs: 1, expiresAtMs: Date.now() + 90000, status: 'pending', questions: [{ questionId: 'pick', isOther: true, header: 'Pick', question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }] };
const noMessages: never[] = []; const noProjects: never[] = [];
function testOwner(request: ReturnType<typeof vi.fn>, messages: WorkspaceMessage[] = noMessages, projects: WorkspaceProject[] = noProjects, grantedScopes?: string[]) {
  let currentMessages = messages;
  let currentProjects = projects; let selectedKey = 'qa';
  const client = { status: 'connected', connectionRevision: 1, hasOperatorScope: (scope: string) => grantedScopes === undefined || profileHasOperatorScope({ endpoint: 'ws://qa.test', credential: 'synthetic', credentialKind: 'deviceToken', sessionKey: 'qa', scopes: grantedScopes }, scope), request } as unknown as OpenClawClient;
  const authority = { current: new HistoryPublicationAuthority(true) };
  let value!: ReturnType<typeof useGatewayQuestions>;
  const root = createRoot(document.createElement('div'));
  function Component() { value = useGatewayQuestions(client, client.status, authority, currentMessages, selectedKey, currentProjects); return null; }
  return { client, authority, root, setMessages: (next: WorkspaceMessage[]) => { currentMessages = next; }, setProjects: (next: WorkspaceProject[]) => { currentProjects = next; }, select: (key: string) => { selectedKey = key; }, render: () => act(async () => root.render(<Component />)), value: () => value };
}

it.each([
  { grant: 'admin', scopes: ['operator.read', 'operator.write', 'operator.approvals', 'operator.admin'], allowed: true },
  { grant: 'questions', scopes: ['operator.read', 'operator.write', 'operator.questions'], allowed: true },
  { grant: 'ordinary', scopes: ['operator.read', 'operator.write', 'operator.approvals'], allowed: false },
])('recovers a missed broker question after reconnect under $grant authority without answering it', async ({ scopes, allowed }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const base: WorkspaceProject = { id: 'root', sessionKey: 'root', name: 'root', path: '', branch: '', starred: true, threadCount: 1, state: 'idle', kind: 'project' };
  const child: WorkspaceProject = { ...base, id: 'qa', sessionKey: 'qa', name: 'qa', kind: 'thread', rootSessionKey: 'root' };
  let pending: QuestionRecord[] = [];
  const request = vi.fn(async (_method: string) => ({ questions: pending }));
  const test = testOwner(request, [], [base, child], scopes);
  try {
    await test.render(); expect(test.value().messages).toEqual([]);
    test.client.status = 'disconnected'; await test.render();
    pending = [record]; // Created while this client cannot receive the event.
    (test.client as unknown as { connectionRevision: number }).connectionRevision++;
    test.client.status = 'connected'; await test.render();
    expect(test.value().messages.filter(message => message.question?.status === 'pending')).toHaveLength(allowed ? 1 : 0);
    expect(test.value().projects[0]?.pendingQuestions?.total ?? 0).toBe(allowed ? 1 : 0);
    expect(test.value().projects[1]?.pendingQuestions?.own ?? 0).toBe(allowed ? 1 : 0);
    expect(request.mock.calls.map(call => call[0])).toEqual(allowed ? ['question.list', 'question.list'] : []);
    expect(Boolean(test.value().notice)).toBe(!allowed);
  } finally { await act(async () => test.root.unmount()); }
});

it('keeps a badged project that an unrelated census change left equal, and follows one whose badge or fields moved', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const base: WorkspaceProject = { id: 'root', sessionKey: 'root', name: 'root', path: '', branch: '', starred: true, threadCount: 1, state: 'idle', kind: 'project' };
  const child: WorkspaceProject = { ...base, id: 'qa', sessionKey: 'qa', name: 'qa', kind: 'thread', rootSessionKey: 'root' }; const other: WorkspaceProject = { ...base, id: 'other', sessionKey: 'other', name: 'other' };
  const test = testOwner(vi.fn(async () => ({ questions: [record] })), [], [base, child, other]);
  try {
    await test.render(); const before = test.value().projects; expect(before[1]?.pendingQuestions?.own).toBe(1);
    test.setProjects([base, child, { ...other, totalTokens: 9 }]); await test.render();
    expect(test.value().projects[0]).toBe(before[0]); expect(test.value().projects[1]).toBe(before[1]); expect(test.value().projects[2]).toMatchObject({ totalTokens: 9 });
    test.setProjects([base, { ...child, runPhase: 'running' }, other]); await test.render(); expect(test.value().projects[1]).toMatchObject({ runPhase: 'running', pendingQuestions: { own: 1 } });
    await act(async () => test.value().event({ event: 'question.resolved', payload: { id: record.id, status: 'answered', answers: { answers: { pick: ['A'] } } } }));
    expect(test.value().projects[1]?.pendingQuestions?.own ?? 0).toBe(0); expect(test.value().projects[0]?.pendingQuestions?.total ?? 0).toBe(0);
  } finally { await act(async () => test.root.unmount()); }
});

it('rolls up broker questions through answer failure, run changes, selection and reconnect reconciliation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const base: WorkspaceProject = { id: 'root', sessionKey: 'root', name: 'root', path: '', branch: '', starred: true, threadCount: 2, state: 'idle', kind: 'project' };
  const child: WorkspaceProject = { ...base, id: 'qa', sessionKey: 'qa', name: 'qa', kind: 'thread', rootSessionKey: 'root', runPhase: 'running', unread: false };
  const second = { ...record, id: 'second' };
  let pending = [record, second];
  const request = vi.fn(async (method: string) => { if (method === 'question.list') return { questions: pending }; throw new Error('offline answer'); });
  const test = testOwner(request, [], [base, child]);
  const count = () => test.value().projects[0]?.pendingQuestions?.total ?? 0;
  try {
    test.select('root'); await test.render(); expect(count()).toBe(2);
    expect(test.value().projects[1]).toMatchObject({ runPhase: 'running', unread: false });
    await act(async () => { test.value().ui.choose(record, 0, 0); });
    await act(async () => { await test.value().ui.resolve(record); });
    expect(test.value().ui.errors[record.id]).toContain('Answer not confirmed'); expect(count()).toBe(1); expect(test.value().projects[0]?.questionDelivery?.total.failed).toBe(1);
    test.setProjects([base, { ...child, runPhase: 'failed' }]); test.select('qa'); await test.render();
    expect(test.value().projects[1]).toMatchObject({ runPhase: 'failed', unread: false }); expect(count()).toBe(1);
    await act(async () => test.value().event({ event: 'question.resolved', payload: { id: record.id, status: 'answered', answers: { answers: { pick: ['A'] } } } }));
    expect(count()).toBe(1);
    pending = []; test.client.status = 'disconnected'; await test.render();
    (test.client as unknown as { connectionRevision: number }).connectionRevision++; test.client.status = 'connected'; await test.render();
    expect(count()).toBe(0); expect(test.value().projects[1]?.runPhase).toBe('failed');
    await act(async () => test.value().event({ event: 'question.requested', payload: second }));
    expect(count()).toBe(1); // Pending-only omission is not authoritative cancellation. A later live requested event may restore actionability.
    await act(async () => test.value().clear()); expect(count()).toBe(0);
  } finally { await act(async () => test.root.unmount()); }
});
it('requires Enter to interact and keeps navigation and Escape answer-neutral', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const test = testOwner(vi.fn(async () => ({ questions: [record] }))); await test.render();
  const press = async (key: string, expected = true) => act(async () => {
    expect(test.value().ui.handleKey(record, { key, shift: false, command: false, control: false, option: false })).toBe(expected);
  });
  await press('j', false); expect(test.value().ui.draft(record).selected).toEqual({});
  await press('enter'); await act(async () => test.value().ui.leave('another-question')); await press('j');
  expect(test.value().ui.draft(record)).toMatchObject({ cursor: 1, selected: {} });
  await press('escape'); await press('k', false);
  expect(test.value().messages[0]?.question?.status).toBe('pending');
  await act(async () => test.root.unmount());
});
it('sends the nested answer envelope once and waits for actual confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (value: unknown) => void;
  const request = vi.fn((method: string) => method === 'question.list' ? Promise.resolve({ questions: [record] }) : new Promise(resolve => { finish = resolve; }));
  const test = testOwner(request); await test.render();
  await act(async () => { test.value().ui.handleKey(record, { key: 'enter', shift: false, command: false, control: false, option: false }); });
  await act(async () => { expect(test.value().ui.handleKey(record, { key: 'o', shift: false, command: false, control: false, option: false })).toBe(true); });
  expect(test.value().ui.otherFocus).toMatchObject({ id: 'qa', question: 0 });
  await act(async () => { test.value().ui.choose(record, 0, 1); });
  let task!: Promise<void>;
  await act(async () => { task = test.value().ui.resolve(record); });
  await act(async () => { await test.value().ui.resolve(record); });
  expect(request).toHaveBeenCalledWith('question.resolve', { id: 'qa', answers: { answers: { pick: ['B'] } }, resolvedBy: 'Vimicate' });
  expect(request.mock.calls.filter(([method]) => method === 'question.resolve')).toHaveLength(1);
  expect(test.value().messages[0]?.question?.status).toBe('pending');
  request.mockImplementation(() => Promise.resolve({ questions: [] }));
  await act(async () => { finish({ status: 'answered', answers: { answers: { pick: ['B'] } } }); await task; });
  expect(test.value().messages[0]?.text).toContain('Question answered · B');
  await act(async () => test.root.unmount());
});
it('refuses secret input and suppresses retired connection hydration', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (value: unknown) => void;
  const request = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const test = testOwner(request); await test.render();
  (test.client as unknown as { connectionRevision: number }).connectionRevision++;
  await act(async () => finish({ questions: [record] }));
  expect(test.value().messages).toEqual([]);
  await act(async () => test.value().event({ event: 'question.requested', payload: { ...record, questions: [{ ...record.questions[0], isSecret: true }] } }));
  await act(async () => { await test.value().ui.resolve(record); });
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => test.root.unmount());
});
it('retires in-flight hydration when pairing clears the question owner without a transport change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (value: unknown) => void;
  const request = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const test = testOwner(request); await test.render();
  await act(async () => test.value().clear());
  await act(async () => finish({ questions: [record] }));
  expect(test.value().messages).toEqual([]);
  await act(async () => test.root.unmount());
});

it('retires connection permission notices when access returns or the owner is cleared', async () => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const test = testOwner(vi.fn(async () => ({ questions: [] })));
  test.client.hasOperatorScope = () => false;
  test.client.questionScopeNotice = 'Question cards await device approval. Normal chat still works.';
  try {
    await test.render(); expect(test.value().notice).toContain('await device approval');
    test.client.hasOperatorScope = () => true; test.client.questionScopeNotice = '';
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(test.value().notice).toBe('');
    test.client.hasOperatorScope = () => false; test.client.questionScopeNotice = 'Question cards unavailable';
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(test.value().notice).toBe('Question cards unavailable');
    await act(async () => test.value().clear()); expect(test.value().notice).toBe('');
  } finally { await act(async () => test.root.unmount()); vi.useRealTimers(); }
});
it('does not display connection permission notices while disconnected or erase question-list errors', async () => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const test = testOwner(vi.fn(async () => { throw new Error('list temporarily unavailable'); }));
  try {
    await test.render(); expect(test.value().notice).toContain('Question cards could not be loaded');
    test.client.questionScopeNotice = '';
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(test.value().notice).toContain('Question cards could not be loaded');
    test.client.status = 'disconnected'; await test.render(); expect(test.value().notice).toBe('');
  } finally { await act(async () => test.root.unmount()); vi.useRealTimers(); }
});


it('preserves the interacting question through older-window loading, resolution and stale reconnect hydration', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const createdAtMs = Date.now() - 1000;
  const pending = { ...record, runId: 'review-run', createdAtMs };
  const later: WorkspaceMessage = { id: 'later', role: 'assistant', text: 'Synthetic later continuation', sessionKey: 'qa', runId: 'review-run', timestamp: new Date(createdAtMs + 100).toISOString() };
  const review: WorkspaceMessage = { ...later, id: 'review', text: 'Synthetic supporting review', timestamp: String(createdAtMs - 100) };
  const request = vi.fn(async (method: string) => method === 'question.list' ? { questions: [pending, pending] }
    : { status: 'answered', answers: { answers: { pick: ['B'] } } });
  const test = testOwner(request, [later]);
  const key = (key: string) => ({ key, shift: false, command: false, control: false, option: false });
  try {
    await test.render();
    expect(test.value().messages.map(m => m.id)).toEqual(['question:qa:qa', 'later']);
    await act(async () => {
      expect(test.value().ui.handleKey(pending, key('j'))).toBe(false);
      expect(test.value().ui.handleKey(pending, key('enter'))).toBe(true);
    });
    await act(async () => { test.value().ui.handleKey(pending, key('j')); });
    expect(test.value().ui.draft(pending).cursor).toBe(1);
    test.setMessages([review, later]); await test.render();
    expect(test.value().messages.map(m => m.id)).toEqual(['review', 'question:qa:qa', 'later']);
    expect(test.value().ui.interaction).toBe('qa');
    await act(async () => { expect(test.value().ui.handleKey(pending, key('k'))).toBe(true); });
    expect(test.value().ui.draft(pending).cursor).toBe(0);
    await act(async () => test.value().ui.choose(pending, 0, 1));
    await act(async () => test.value().ui.resolve(pending));
    await act(async () => test.value().hydrate());
    expect(test.value().messages.map(m => m.id)).toEqual(['review', 'question:qa:qa', 'later']);
    expect(test.value().messages[1]?.question?.status).toBe('answered');
    expect(test.value().pendingSessions.size).toBe(0);
    expect(test.value().ui.handleKey(test.value().messages[1]!.question!, key('j'))).toBe(false);
    expect(request.mock.calls.filter(([method]) => method === 'question.resolve')).toHaveLength(1);
  } finally { await act(async () => test.root.unmount()); }
});

it('clears only the admitted broker marker while delivery is held and recovers scene-retired ack through bounded hydration', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root: WorkspaceProject = { id: 'root', sessionKey: 'root', name: 'Root', path: '', branch: '', starred: false, threadCount: 1, state: 'running', kind: 'project' };
  const child: WorkspaceProject = { ...root, id: 'qa', sessionKey: 'qa', name: 'Child', kind: 'thread', rootSessionKey: 'root' };
  const sibling = { ...record, id: 'sibling' };
  let finish!: (value: unknown) => void; let pending = [record, sibling];
  const request = vi.fn((method: string) => method === 'question.list' ? Promise.resolve({ questions: pending }) : new Promise(resolve => { finish = resolve; }));
  const test = testOwner(request, [], [root, child]);
  try {
    await test.render(); await act(async () => test.value().ui.choose(record, 0, 0));
    let task!: Promise<void>; await act(async () => { task = test.value().ui.resolve(record); });
    expect(test.value().projects[0]?.pendingQuestions?.total).toBe(1); expect(test.value().projects[0]?.questionDelivery?.total.sending).toBe(1);
    test.authority.current.suspend(); test.authority.current.resume(); pending = [sibling];
    await act(async () => { finish({ status: 'answered', answers: { answers: { pick: ['A'] } } }); await task; });
    expect(test.value().projects[0]?.pendingQuestions?.total).toBe(1); expect(test.value().projects[0]?.questionDelivery?.total.unconfirmed).toBe(1);
    const recovered = test.value().messages.find(m => m.question?.id === record.id)!;
    expect(recovered.question).toMatchObject({ status: 'pending', pendingOmitted: true, answerDelivery: 'unconfirmed' }); expect(recovered.text).not.toContain('elsewhere');
    expect(request.mock.calls.filter(([method]) => method === 'question.list')).toHaveLength(2);
    await act(async () => test.value().event({ event: 'question.resolved', payload: { id: record.id, status: 'answered', answers: { answers: { pick: ['A'] } } } }));
    expect(test.value().projects[0]?.questionDelivery).toBeUndefined(); expect(test.value().projects[0]?.pendingQuestions?.total).toBe(1);
    test.setProjects([root, { ...child, sessionId: 'generation-a' }]); await test.render();
    test.setProjects([root, { ...child, sessionId: 'generation-b' }]); await test.render();
    expect(test.value().projects[0]?.pendingQuestions).toBeUndefined(); await act(async () => test.value().hydrate()); expect(test.value().projects[0]?.pendingQuestions).toBeUndefined();
  } finally { await act(async () => test.root.unmount()); }
});
it('pending-only list omission reports unknown resolution, not cancellation or a remote answer', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let pending = [record]; const test = testOwner(vi.fn(async () => ({ questions: pending })));
  try { await test.render(); pending = []; await act(async () => test.value().hydrate()); expect(test.value().messages[0]?.text).toBe('Question no longer pending'); expect(test.value().messages[0]?.question?.status).toBe('pending'); }
  finally { await act(async () => test.root.unmount()); }
});

it('keeps one actions value across renders that change nothing it holds', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); const test = testOwner(vi.fn(async () => ({ questions: [record] })), [], []);
  try {
    await test.render(); await test.render(); const settled = test.value().ui; await test.render(); await test.render(); expect(test.value().ui).toBe(settled);
    await act(async () => test.value().ui.choose(record, 0, 0)); expect(test.value().ui).not.toBe(settled);
  } finally { await act(async () => test.root.unmount()); }
});

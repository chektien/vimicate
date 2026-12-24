// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { useGatewaySubmission } from './useGatewaySubmission';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import { AsyncQuestionProvider, useAsyncQuestionActions } from '../questions/AsyncQuestionContext';
vi.mock('expo-crypto', () => { let sequence = 0; return { randomUUID: () => `async-answer-${++sequence}` }; });
vi.mock('../storage/workspaceStore', () => ({ loadValue: vi.fn(async () => null), saveValue: vi.fn(async () => {}) }));
import { flushPacedWriters } from '../storage/pacedWrites';
import { loadValue, saveValue } from '../storage/workspaceStore';
import { useAsyncGatewayQuestions } from './useAsyncGatewayQuestions';
const message: WorkspaceMessage = { id: 'question', role: 'assistant', source: 'history', sessionKey: 'original', runId: 'run', text: 'Which?', asyncQuestion: { itemId: 'item', questions: [{ title: 'Which?', options: ['One', 'Two'] }, { title: 'Notes?' }] } };
const key = (key: string) => ({ key, shift: false, command: false, control: false, option: false });
function harness(sender: ReturnType<typeof vi.fn>, endpoint = 'ws://fixture:18789') {
  const root = createRoot(document.createElement('div')); let value!: ReturnType<typeof useAsyncGatewayQuestions>; let messages = [message]; let status: 'connected' | 'disconnected' = 'connected'; let address = endpoint;
  let provided: ReturnType<typeof useAsyncQuestionActions>;
  const authority = { current: new HistoryPublicationAuthority(true) }; const submit = { current: sender as unknown as ReturnType<typeof useGatewaySubmission> };
  function Consumer() { provided = useAsyncQuestionActions(); return null; }
  function Component() { value = useAsyncGatewayQuestions({ messages, endpoint: address, status, authority, submit }); return <AsyncQuestionProvider value={value}><Consumer /></AsyncQuestionProvider>; }
  const render = () => act(async () => root.render(<Component />));
  return { root, render, authority, value: () => value, provided: () => provided, history: (rows: WorkspaceMessage[]) => { messages = rows; }, status: (next: typeof status) => { status = next; }, endpoint: (next: string) => { address = next; } };
}
it('composes the native probe offline owner and provider without persistence or delivery', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.mocked(loadValue).mockClear(); vi.mocked(saveValue).mockClear();
  const sender = vi.fn(async () => false); const test = harness(sender, ''); test.status('disconnected');
  try {
    await test.render(); expect(test.provided()).toBe(test.value());
    const record = test.provided()!.view(message)!.record;
    await act(async () => test.provided()!.ui.text(record, 1, 'unsent offline draft'));
    test.history([]); await test.render(); test.history([message]); await test.render();
    expect(test.provided()!.ui.draft(record).text['1']).toBe('unsent offline draft');
    await act(async () => test.provided()!.ui.resolve(record));
    expect(test.provided()!.view(message)?.state).toBe('queued');
    expect(sender).not.toHaveBeenCalled(); expect(loadValue).not.toHaveBeenCalled(); expect(saveValue).not.toHaveBeenCalled();
  } finally { await act(async () => test.root.unmount()); }
});
it('hands reading keys back until Enter and exits on Escape without changing answers', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sender = vi.fn(); const test = harness(sender); await test.render();
  const record = test.value().view(message)!.record; const before = test.value().ui.draft(record);
  await act(async () => { expect(test.value().handleKey(message, key('j'))).toBe(false); });
  expect(test.value().ui.draft(record)).toEqual(before);
  await act(async () => { expect(test.value().handleKey(message, key('enter'))).toBe(true); });
  expect(sender).not.toHaveBeenCalled();
  await act(async () => test.value().ui.leave('another-question'));
  expect(test.value().ui.interaction).toBe(record.id);
  await act(async () => { expect(test.value().handleKey(message, key('j'))).toBe(true); });
  expect(test.value().ui.draft(record)).toMatchObject({ cursor: 1, selected: before.selected });
  await act(async () => { expect(test.value().handleKey(message, key('escape'))).toBe(true); });
  expect(test.value().view(message)?.collapsed).toBe(false);
  await act(async () => { expect(test.value().handleKey(message, key('k'))).toBe(false); });
  expect(sender).not.toHaveBeenCalled(); await act(async () => test.root.unmount());
});
it('uses the original session, preserves one durable outbox key and distinguishes ack from saved confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); let finish!: (result: boolean) => void;
  const sender = vi.fn((_text, _attachments, _session, _previews, delivery) => { delivery.onState('sending'); return new Promise<boolean>(resolve => { finish = result => { delivery.onState('accepted'); resolve(result); }; }); });
  const test = harness(sender); await test.render(); const view = test.value().view(message)!;
  await act(async () => { test.value().ui.choose(view.record, 0, 1); test.value().ui.text(view.record, 1, 'note'); });
  expect(sender).not.toHaveBeenCalled(); expect(test.value().ui.textEditing).toBeNull();
  await act(async () => { test.value().ui.activate(view.record, 2); test.value().handleKey(message, key('enter')); });
  const args = sender.mock.calls[0]!; expect(args[0]).toBe('> Which?\n\nTwo\n\n> Notes?\n\nnote'); expect(args[2]).toBe('original'); expect(args[4].replyToId).toBe('question');
  expect(test.value().view(message)?.state).toBe('sending'); expect(saveValue).toHaveBeenCalled();
  await act(async () => { test.value().handleKey(message, key('enter')); }); expect(sender).toHaveBeenCalledOnce();
  await act(async () => { finish(true); }); expect(test.value().view(message)?.state).toBe('unconfirmed');
  await act(async () => { test.value().action(view.record.id, 'retry'); }); expect(sender.mock.calls[1]?.[4].idempotencyKey).toBe(args[4].idempotencyKey);
  await act(async () => { finish(true); });
  test.history([message, { id: 'saved', role: 'user', text: args[0], source: 'history', sessionKey: 'original', idempotencyKey: args[4].idempotencyKey }]); await test.render();
  expect(test.value().view(message)?.state).toBe('confirmed'); await act(async () => test.root.unmount());
});
it('restores drafts before submission, collapses without sending, and suppresses completion after endpoint retirement', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const owner = new AsyncQuestionOwner(); owner.observe([message]); const record = owner.view(message)!.record; owner.text(record, 1, 'saved draft');
  vi.mocked(loadValue).mockResolvedValueOnce(owner.serialize()); let finish!: (result: boolean) => void;
  const sender = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; })); const test = harness(sender); await test.render();
  expect(test.value().ui.draft(record).text['1']).toBe('saved draft');
  await act(async () => { test.value().action(record.id, 'collapse'); }); expect(test.value().view(message)?.collapsed).toBe(true); expect(sender).not.toHaveBeenCalled();
  await act(async () => { test.value().action(record.id, 'expand'); test.value().handleKey(message, key('enter')); test.value().handleKey(message, key('tab')); test.value().handleKey(message, key('tab')); test.value().handleKey(message, key('enter')); });
  expect(sender).toHaveBeenCalledOnce(); test.endpoint('ws://another:18789'); await test.render(); await act(async () => { finish(false); });
  expect(test.value().view(message)?.state).toBe('pending'); expect(test.value().ui.draft(record).text).toEqual({}); await act(async () => test.root.unmount());
});
it('queues offline, resumes exactly once after reconnect, and refuses a retired hydration', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.mocked(loadValue).mockResolvedValue(null);
  const sender = vi.fn(async (_text, _attachments, _session, _previews, delivery) => { delivery.onState('sending'); delivery.onState('accepted'); return true; });
  const test = harness(sender); test.status('disconnected'); await test.render(); const record = test.value().view(message)!.record;
  await act(async () => { test.value().ui.text(record, 1, 'offline note'); test.value().ui.resolve(record); });
  expect(sender).not.toHaveBeenCalled(); expect(test.value().view(message)?.state).toBe('queued'); test.status('connected'); await test.render();
  expect(sender).toHaveBeenCalledOnce(); expect(test.value().view(message)?.state).toBe('unconfirmed'); await act(async () => test.root.unmount());
});

it.each([false, true])('retires a discarded answer during durable admission without blocking its replacement (%s)', async replace => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sender = vi.fn(async (_text, _attachments, _session, _previews, delivery) => {
    delivery.onState('sending'); delivery.onState('accepted'); return true;
  });
  const test = harness(sender); await test.render(); const record = test.value().view(message)!.record;
  let releaseStorage!: () => void;
  vi.mocked(saveValue).mockImplementationOnce(() => new Promise<void>(resolve => { releaseStorage = resolve; }));
  try {
    await act(async () => { test.value().ui.text(record, 1, 'discarded note'); test.value().ui.resolve(record); });
    expect(test.value().view(message)?.state).toBe('queued'); expect(sender).not.toHaveBeenCalled();
    const discardedID = test.value().view(message)!.delivery!.id;
    await act(async () => { test.value().action(record.id, 'discard'); });
    expect(test.value().view(message)?.state).toBe('pending');
    if (replace) {
      await act(async () => { test.value().ui.text(record, 1, 'replacement note'); test.value().ui.resolve(record); });
    }
    await act(async () => { releaseStorage(); });
    if (replace) {
      expect(sender).toHaveBeenCalledOnce();
      expect(sender.mock.calls[0]![0]).toContain('replacement note');
      expect(sender.mock.calls[0]![4].idempotencyKey).not.toBe(discardedID);
      expect(test.value().view(message)?.state).toBe('unconfirmed');
    } else {
      expect(sender).not.toHaveBeenCalled(); expect(test.value().view(message)?.state).toBe('pending');
    }
  } finally { releaseStorage(); await act(async () => test.root.unmount()); }
});

it('does not send an answer confirmed by canonical history during durable admission', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const sender = vi.fn(); const test = harness(sender); await test.render();
  const record = test.value().view(message)!.record; let releaseStorage!: () => void;
  vi.mocked(saveValue).mockImplementationOnce(() => new Promise<void>(resolve => { releaseStorage = resolve; }));
  try {
    await act(async () => { test.value().ui.text(record, 1, 'saved elsewhere'); test.value().ui.resolve(record); });
    const delivery = test.value().view(message)!.delivery!;
    test.history([message, { id: 'saved', role: 'user', text: delivery.text, source: 'history', sessionKey: 'original', idempotencyKey: delivery.id }]);
    await test.render(); expect(test.value().view(message)?.state).toBe('confirmed');
    await act(async () => releaseStorage());
    expect(sender).not.toHaveBeenCalled(); expect(test.value().view(message)?.state).toBe('confirmed');
  } finally { releaseStorage(); await act(async () => test.root.unmount()); }
});

it.each([{ state: 'pending', selected: true }, { state: 'unconfirmed', selected: true }, { state: 'pending', selected: false }, { state: 'unconfirmed', selected: false }] as const)('catches up restored-only $state facts, selected=$selected, without loaded cards or submitting', async ({ state, selected }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const project = { id: 'a', sessionKey: 'a', sessionId: '00000000-0000-4000-8000-000000000001', name: 'A', path: '', branch: '', starred: false, threadCount: 0, state: 'idle' as const };
  const cached = { ...message, sessionKey: 'a', transcriptSessionId: '00000000-0000-4000-8000-000000000001' };
  const stored = new AsyncQuestionOwner(); stored.observe([cached]);
  if (state === 'unconfirmed') { const record = stored.view(cached)!.record; stored.text(record, 1, 'Done'); stored.admit(cached, 'restored-answer'); stored.delivery(record.id, 'accepted'); }
  vi.mocked(loadValue).mockResolvedValueOnce(stored.serialize());
  const sender = vi.fn(); const authority = { current: new HistoryPublicationAuthority(true) };
  const history = vi.fn(async (_key: string, _limit: number, offset: number) => ({ sessionKey: 'a', sessionId: '00000000-0000-4000-8000-000000000001', offset, totalMessages: 160,
    messages: offset === 0 ? [] : [{ role: 'user', content: '> Which?\n\nOne\n\n> Notes?\n\nDone', __openclaw: { id: 'saved', replyToId: 'question' } }], hasMore: offset === 0, ...(offset === 0 ? { nextOffset: 80 } : {}) }));
  const discoveryHistory = (key: string, read: { limit: number; offset: number }) => history(key, read.limit, read.offset);
  const client = { status: 'connected', connectionRevision: 1, history, discoveryHistory } as unknown as import('./OpenClawClient').OpenClawClient;
  const workspaceHistory = { client, selectedSessionKey: selected ? 'a' : 'other', projects: [project], subscribe: () => () => {}, sessionMessages: () => [] };
  const submit = { current: sender as unknown as ReturnType<typeof useGatewaySubmission> };
  let value!: ReturnType<typeof useAsyncGatewayQuestions>;
  function Component() { value = useAsyncGatewayQuestions({ messages: [], endpoint: 'ws://catchup', status: 'connected', authority, submit, workspaceHistory }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Component />); for (let i=0;i<100;i++) await Promise.resolve(); });
    expect(history.mock.calls.map(args => args[2])).toEqual(selected ? [0,80] : [0,0,80,0]);
    expect(value.view(cached)?.state).toBe('confirmed');expect([...value.pendingCounts]).toEqual([]);expect(sender).not.toHaveBeenCalled();
    expect(workspaceHistory.sessionMessages()).toEqual([]);
  } finally { await act(async () => root.unmount()); }
});
it('keeps one actions value across renders that change nothing it holds, and replaces it when a fact changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); const test = harness(vi.fn()); await test.render(); await test.render();
  const settled = test.value(); await test.render(); await test.render(); expect(test.value()).toBe(settled);
  await act(async () => test.value().ui.choose(test.value().view(message)!.record, 0, 1)); expect(test.value()).not.toBe(settled);
  const chosen = test.value(); test.history([message, { id: 'saved', role: 'user', text: '> Which?\n\nTwo\n\n> Notes?\n\nnote', source: 'history', sessionKey: 'original' }]);
  await test.render(); expect(test.value()).not.toBe(chosen); expect(test.value().view(message)?.state).toBe('confirmed');
  await act(async () => test.root.unmount());
});
it('saves the whole question store once for a burst of typing, and at once for a submitted answer or when the app leaves', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers();
  try {
    const sender = vi.fn((_text, _attachments, _session, _previews, delivery) => { delivery.onState('sending'); return new Promise<boolean>(() => {}); });
    const test = harness(sender, 'ws://typing'); await test.render(); await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    const record = test.value().view(message)!.record; const saves = () => vi.mocked(saveValue).mock.calls.filter(([key]) => key.includes('ws://typing')).map(([, payload]) => payload); vi.mocked(saveValue).mockClear();
    for (let length = 1; length <= 30; length += 1) { await act(async () => { test.value().ui.text(record, 1, 'x'.repeat(length)); await vi.advanceTimersByTimeAsync(50); }); }
    expect(saves().length).toBeLessThanOrEqual(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(saves().at(-1)).toContain('x'.repeat(30)); const typed = saves().length;
    // Nothing changed, so nothing is written again.
    await test.render(); await act(async () => { await vi.advanceTimersByTimeAsync(10_000); }); expect(saves()).toHaveLength(typed);
    await act(async () => { test.value().ui.text(record, 1, 'leaving'); }); flushPacedWriters(); expect(saves().at(-1)).toContain('leaving');
    await act(async () => { test.value().ui.resolve(record); });
    expect(sender).toHaveBeenCalledOnce(); expect(saves().at(-1)).toContain('"state":"sending"');
    await act(async () => test.root.unmount());
  } finally { vi.useRealTimers(); }
});
it('leaves on disk what the screen says after a refused retry, a skip, a discard and an answer given offline', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers();
  try {
    const disk = new Map<string, string>(); vi.mocked(saveValue).mockImplementation(async (key: string, value: string) => { disk.set(key, value); });
    const onDisk = (scope: string) => { const owner = new AsyncQuestionOwner(); owner.restore(disk.get(`async-questions:v1:${scope}`) ?? null); owner.observe([message]); return owner.view(message)?.state; };
    const sender = vi.fn(async () => false); const test = harness(sender, 'ws://refused'); await test.render(); await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    const record = test.value().view(message)!.record; await act(async () => { test.value().ui.text(record, 1, 'note'); });
    await act(async () => { test.value().ui.resolve(record); }); expect(test.value().view(message)?.state).toBe('failed');
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); }); expect(onDisk('ws://refused')).toBe('failed');
    // Refused again without any delivery report, as for a busy or archived thread.
    await act(async () => { test.value().action(record.id, 'retry'); }); expect(sender).toHaveBeenCalledTimes(2);
    expect(test.value().view(message)?.state).toBe('failed'); expect(onDisk('ws://refused')).toBe('failed');
    await act(async () => { test.value().action(record.id, 'discard'); }); expect(onDisk('ws://refused')).toBe('pending');
    await act(async () => { test.value().action(record.id, 'skip'); }); expect(onDisk('ws://refused')).toBe('skipped');
    await act(async () => { test.value().action(record.id, 'reopen'); }); test.status('disconnected'); await test.render();
    await act(async () => { test.value().ui.resolve(test.value().view(message)!.record); }); expect(sender).toHaveBeenCalledTimes(2); expect(onDisk('ws://refused')).toBe('queued');
    await act(async () => { test.value().clear(); }); await act(async () => { await vi.advanceTimersByTimeAsync(5_000); }); expect(disk.get('async-questions:v1:ws://refused')).toBe('[]');
    await act(async () => test.root.unmount());
  } finally { vi.mocked(saveValue).mockReset().mockImplementation(async () => {}); vi.useRealTimers(); }
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import * as projection from '../workspace/historyMessageProjection';
import * as narrationOwner from './sharedNarration';
import { latestHistoryRefreshAction } from './historyReviewPublication';
import { newestPageMessages } from './newestPageMessages';
import { presentationBoundedLatestHistory } from './presentationBoundedLatestHistory';
import { asyncQuestionDiscoveryRows } from './asyncQuestionDiscovery';
import { toolActivitiesFromContent } from '../tooling/toolActivity';

const sessionKey = 'one';
const transcriptSessionId = '3b1f0a52-6f0e-4b4e-9d0e-0c1a2b3c4d5e';
const payload = () => ({ sessionKey, sessionId: transcriptSessionId, hasMore: false, messages: [
  { id: 'prompt', role: 'user', content: 'Check it', timestamp: 1_000 },
  { id: 'answer', role: 'assistant', content: 'Checked.', timestamp: 2_000 },
] });
const question = { id: 'ask', role: 'assistant', text: 'Ship it?', sessionKey, transcriptSessionId, source: 'history',
  asyncQuestion: { itemId: 'ship', questions: [{ title: 'Ship it?', options: ['Yes', 'Later'] }] } } as unknown as WorkspaceMessage;

afterEach(() => vi.restoreAllMocks());

describe('work done to convert the newest history page', () => {
  it('converts a page once for its preview and its history load', () => {
    const convert = vi.spyOn(projection, 'messagesFromPayload');
    const page = payload();
    const preview = newestPageMessages(page, '/repo', []);
    expect(newestPageMessages(page, '/repo', [{ id: 'old', role: 'user', text: 'Earlier' } as WorkspaceMessage])).toBe(preview);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(preview.map(row => row.id)).toEqual(['prompt', 'answer']);
  });

  it('converts again for another page, another folder or a retained question', () => {
    const convert = vi.spyOn(projection, 'messagesFromPayload');
    const page = payload();
    newestPageMessages(page, '/repo', []);
    newestPageMessages(payload(), '/repo', []);
    newestPageMessages(page, '/other', []);
    newestPageMessages(page, '/other', [question]);
    newestPageMessages(page, '/other', [question]);
    expect(convert).toHaveBeenCalledTimes(5);
    expect(convert.mock.calls.at(-1)?.[2]).toEqual([question]);
  });

  it('merges progress messages once when no earlier context is read', async () => {
    const merge = vi.spyOn(narrationOwner, 'mergeSharedNarration');
    const client = { history: vi.fn(), decorateMessages: (rows: unknown) => rows } as unknown as OpenClawClient;
    // The answer's own prompt is missing, so sizing also asks whether context would fit.
    const page = { ...payload(), messages: [{ id: 'answer', role: 'assistant', runId: 'run', content: 'Checked.', timestamp: 2_000 }] };
    const result = await presentationBoundedLatestHistory(client, sessionKey, page, '/repo', () => true, []);
    expect(result?.messages.map(row => row.id)).toEqual(['answer']);
    expect(merge).toHaveBeenCalledTimes(1);
  });

  it('applies one refresh to one tail once, and again when a live row arrives', () => {
    const latest = newestPageMessages(payload(), '/repo', []);
    let tail: WorkspaceMessage[] = [{ id: 'live', role: 'assistant', text: 'Working', source: 'live', state: 'streaming', runId: 'run', sessionKey }];
    const refresh = latestHistoryRefreshAction(latest, sessionKey, () => tail);
    const first = refresh([]);
    expect(refresh([])).toBe(first);
    expect(first.map(row => row.id)).toEqual(expect.arrayContaining(['prompt', 'answer', 'live']));
    tail = [...tail, { id: 'later', role: 'narration', text: 'Still working', source: 'live', runId: 'run', sessionKey }];
    expect(refresh([]).some(row => row.id === 'later')).toBe(true);
  });

  it('resolves one tool part once, and never keeps a version without its text', () => {
    const part = { type: 'toolCall', id: 'call', name: 'exec', arguments: { command: 'git status' } };
    const [evidence] = toolActivitiesFromContent([part], 'evidence');
    expect(evidence).toMatchObject({ kind: 'call', name: 'exec', callId: 'call', summary: '', detail: '' });
    const [full] = toolActivitiesFromContent([part]);
    expect(full?.summary).toContain('git status');
    expect(toolActivitiesFromContent([part])[0]).toBe(full);
  });

  it('keeps discovered tool rows without a stored identity apart', () => {
    const result = (output: string) => ({ role: 'toolResult', timestamp: 3_000, content: [{ type: 'toolResult', name: 'exec', content: output }] });
    const project = { path: '/repo', sessionKey, sessionId: transcriptSessionId } as never;
    const rows = asyncQuestionDiscoveryRows({ ...payload(), messages: [result('first'), result('second')] }, project)!;
    expect(new Set(rows.map(row => row.id)).size).toBe(2);
    expect(rows.map(row => row.id)).toEqual(projection.messagesFromPayload({ ...payload(), messages: [result('first'), result('second')] }, '/repo').map(row => row.id));
  });

  it.each([['an empty id', (key: string) => ({ id: '', messageId: key })], ['an oversized id', (key: string) => ({ __openclaw: { id: key.repeat(513) } })]])('keeps tool rows with %s apart too', (_name, identity) => {
    const rows = ['a', 'b'].map(key => ({ ...identity(key), role: 'toolResult', timestamp: 3_000, content: [{ type: 'toolResult', name: 'exec', content: `output ${key}` }] }));
    const page = { ...payload(), messages: rows };
    expect(asyncQuestionDiscoveryRows(page, { path: '/repo', sessionKey, sessionId: transcriptSessionId } as never)!.map(row => row.id)).toEqual(projection.messagesFromPayload(page, '/repo').map(row => row.id));
  });
});

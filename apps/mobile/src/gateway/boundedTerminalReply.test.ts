import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { projectGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import { latestHistoryRefreshAction } from './historyReviewPublication';

const sessionKey = 'agent:main:direct:qa:thread'; const runId = 'run-long'; const sessionId = '00000000-0000-4000-8000-00000000c0de';
const answer = Array.from({ length: 120 }, (_, i) => `- **Item ${i}:** a line of the long final answer number ${i}.`).join('\n');
/** OpenClaw caps lifecycle evidence at 4,096 characters and marks the cut. */
const bounded = (text: string) => text.length > 4096 ? `${text.slice(0, 4095).trimEnd()}…` : text;
const event = (name: string, payload: Record<string, unknown>) => projectGatewayEvent({ event: name, payload: { sessionKey, runId, ...payload } }, sessionKey)!.message;
const chat = (text: string, state: 'delta' | 'final') => event('chat', { state, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const end = (text: string) => event('agent', { stream: 'lifecycle', data: { phase: 'end', terminalReply: { disposition: 'visible', text: bounded(text) } } });
const prompt = (extra: object = {}): WorkspaceMessage => ({ id: `local-${runId}`, role: 'user', text: 'ask', sessionKey, runId, source: 'local', idempotencyKey: runId, timestamp: '1800000000000', ...extra });
const saved = (extra: object = {}, promptExtra: object = {}) => messagesFromPayload({ sessionKey, sessionId, messages: [
  { role: 'user', content: 'ask', timestamp: 1_800_000_000_000, __openclaw: { id: 'p', seq: 1 }, ...promptExtra },
  { role: 'assistant', content: [{ type: 'text', text: answer }], timestamp: 1_800_000_060_000, __openclaw: { id: 'a', seq: 2 }, ...extra }] }, '');
const answers = (rows: WorkspaceMessage[]) => rows.filter(row => row.role === 'assistant').map(row => row.text);
const refresh = (rows: WorkspaceMessage[], page: WorkspaceMessage[]) => latestHistoryRefreshAction(page, sessionKey, () => rows)(rows);

const cutRow = (): WorkspaceMessage => ({ id: `live-chat-${runId}`, role: 'assistant', text: bounded(answer), state: 'complete', source: 'live', sessionKey, runId, timestamp: '1800000060000' });
const pages = () => [['plain', saved()], ['keyed prompt', saved({}, { idempotencyKey: `${runId}:user` })], ['run id', saved({ runId })]] as const;

describe('a lifecycle reply OpenClaw capped', () => {
  it.each(['final-first', 'end-first', 'no-final'] as const)('never shortens the live answer or leaves a second copy (%s)', order => {
    let rows: WorkspaceMessage[] = [prompt()];
    for (const length of [3000, answer.length]) rows = upsertLiveMessage(rows, chat(answer.slice(0, length), 'delta'));
    if (order === 'final-first') rows = upsertLiveMessage(rows, chat(answer, 'final'));
    rows = upsertLiveMessage(rows, end(answer));
    if (order === 'end-first') rows = upsertLiveMessage(rows, chat(answer, 'final'));
    expect(answers(rows)).toEqual([answer]);
    for (const [, page] of pages()) { let next = refresh(rows, page); expect(answers(next)).toEqual([answer]); next = refresh(next, page); expect(answers(next)).toEqual([answer]); }
  });

  it('finds the final after its preambles and while it is still arriving', () => {
    const preamble = event('agent', { stream: 'item', data: { kind: 'preamble', phase: 'end', itemId: 'one', progressText: 'First I look.' } });
    let rows = upsertLiveMessage([prompt()], chat('First I look.', 'delta')); rows = upsertLiveMessage(rows, preamble);
    rows = upsertLiveMessage(rows, chat(`First I look.\n\n${answer.slice(0, 2000)}`, 'delta'));
    rows = upsertLiveMessage(rows, end(answer)); expect(answers(rows)).toEqual([bounded(answer)]);
    rows = upsertLiveMessage(rows, chat(`First I look.\n\n${answer}`, 'delta')); expect(answers(rows)).toEqual([answer]);
  });

  it('retires a capped copy saved by an older build once the saved answer names its run', () => {
    let next = refresh([prompt(), cutRow()], saved({ runId })); expect(answers(next)).toEqual([answer]); next = refresh(next, saved({ runId })); expect(answers(next)).toEqual([answer]);
  });

  it('never lets a shorter late delta replace the complete answer', () => {
    let rows = upsertLiveMessage([prompt()], chat(answer, 'delta')); rows = upsertLiveMessage(rows, end(answer));
    for (const length of [4200, 4150, 5000, 2000]) { rows = upsertLiveMessage(rows, chat(answer.slice(0, length), 'delta')); expect(answers(rows)).toEqual([answer]); }
    rows = upsertLiveMessage(rows, event('agent', { stream: 'item', data: { kind: 'preamble', phase: 'end', itemId: 'late', progressText: 'Late note.' } })); expect(answers(rows)).toEqual([answer]);
    rows = upsertLiveMessage(rows, chat(answer, 'final')); expect(answers(rows)).toEqual([answer]);
  });

  it('lets a shorter final frame withdraw streamed draft text for good', () => {
    const draft = `${answer}\n\nWithdrawn appendix.`; const note = () => event('agent', { stream: 'item', data: { kind: 'preamble', phase: 'end', itemId: 'late', progressText: 'Late note.' } });
    let rows = upsertLiveMessage([prompt()], chat(draft, 'delta')); rows = upsertLiveMessage(rows, end(answer)); rows = upsertLiveMessage(rows, chat(answer, 'final')); expect(answers(rows)).toEqual([answer]);
    rows = upsertLiveMessage(rows, note()); expect(answers(rows)).toEqual([answer]);
    rows = upsertLiveMessage(rows, chat(answer, 'final')); expect(answers(rows)).toEqual([answer]);
    rows = upsertLiveMessage(rows, chat(answer.slice(0, 4200), 'delta')); expect(answers(rows)).toEqual([answer]);
  });

  it('never turns narration that shares the opening into the answer', () => {
    const note = `${answer.slice(0, 4300)} and more`;
    let rows = upsertLiveMessage([prompt()], chat(note, 'delta'));
    rows = upsertLiveMessage(rows, event('agent', { stream: 'item', data: { kind: 'preamble', phase: 'end', itemId: 'note', progressText: note } }));
    rows = upsertLiveMessage(rows, chat(`${note}\n\n${answer.slice(0, 2000)}`, 'delta')); rows = upsertLiveMessage(rows, end(answer));
    expect(answers(rows)).toEqual([bounded(answer)]);
    rows = upsertLiveMessage(rows, chat(`${note}\n\n${answer}`, 'delta')); expect(answers(rows)).toEqual([bounded(answer)]);
  });

  it('keeps the capped reply when its start repeats, is missing, or is the whole answer', () => {
    const repeated = `${answer}\n\n${answer}`;
    let rows = upsertLiveMessage([prompt()], chat(repeated, 'final')); rows = upsertLiveMessage(rows, end(repeated)); expect(answers(rows)).toEqual([bounded(repeated)]);
    rows = upsertLiveMessage([prompt()], chat('something else entirely', 'final')); rows = upsertLiveMessage(rows, end(answer)); expect(answers(rows)).toEqual([bounded(answer)]);
    const genuine = `${answer.slice(0, 3900)}…`;
    rows = upsertLiveMessage([prompt()], chat(genuine.slice(0, 2000), 'delta')); rows = upsertLiveMessage(rows, end(genuine)); expect(answers(rows)).toEqual([genuine]);
    rows = upsertLiveMessage([prompt()], chat(genuine, 'final')); rows = upsertLiveMessage(rows, end(genuine)); expect(answers(rows)).toEqual([genuine]);
  });

  it('keeps a capped copy beside a different answer, and takes a short reply that ends in the mark as it is', () => {
    const other = messagesFromPayload({ sessionKey, sessionId, messages: [{ role: 'user', content: 'ask', timestamp: 1_800_000_000_000, __openclaw: { id: 'p', seq: 1 } },
      { role: 'assistant', content: [{ type: 'text', text: `Different. ${answer}` }], timestamp: 1_800_000_060_000, __openclaw: { id: 'a', seq: 2 } }] }, '');
    expect(answers(refresh([prompt(), cutRow()], other))).toHaveLength(2);
    let rows = upsertLiveMessage([prompt()], chat('Checking.\n\nWait for it…', 'final'));
    rows = upsertLiveMessage(rows, end('Wait for it…')); expect(answers(rows)).toEqual(['Wait for it…']);
  });
});

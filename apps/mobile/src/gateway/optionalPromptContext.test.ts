import { expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { historyPageCompletesRun, runMissingCanonicalPrompt } from './historyTurnCompleteness';
import { latestHistoryRefreshAction } from './historyReviewPublication';
import { presentationBoundedLatestHistory } from './presentationBoundedLatestHistory';

const sessionKey = 'agent:main:direct:qa:thread'; const sessionId = '00000000-0000-4000-8000-00000000beef';
const block = (id: number, lines: number) => Array.from({ length: lines }, (_, line) => `row ${id} line ${line}`).join('\n');
/** 240 records whose newest page fits and whose older pages do not. The final names its run and the prompt only its submission key. */
function session(prompt: Record<string, unknown>) {
  return Array.from({ length: 240 }, (_, i) => {
    const meta = { timestamp: 1_800_000_000_000 + i * 1000, __openclaw: { id: `m${i}`, seq: i + 1 } };
    if (i === 200) return { role: 'user', content: 'ask', ...meta, ...prompt };
    if (i === 239) return { role: 'assistant', content: [{ type: 'text', text: block(i, 20) }], runId: 'run-x', ...meta };
    return i % 4 ? { role: 'assistant', content: [{ type: 'text', text: block(i, 4) }], ...meta } : { role: 'user', content: `q${i}`, ...meta };
  });
}
function served(rows: ReturnType<typeof session>) {
  const history = vi.fn(async (_key: string, limit: number, offset: number) => { const end = rows.length - offset; const messages = rows.slice(Math.max(0, end - limit), end); const next = offset + messages.length;
    return { sessionKey, sessionId, messages, offset, totalMessages: rows.length, hasMore: next < rows.length, ...(next < rows.length ? { nextOffset: next } : {}) }; });
  return { history, client: { history, decorateMessages: (messages: WorkspaceMessage[]) => messages } as unknown as OpenClawClient };
}
async function latest(rows: ReturnType<typeof session>) {
  const { history, client } = served(rows); const first = await history(sessionKey, 80, 0); history.mockClear();
  const result = await presentationBoundedLatestHistory(client, sessionKey, first, '', () => true, []);
  return { result: result!, history };
}

it('takes a prompt saved with only its submission key as the prompt of that run', async () => {
  const page = messagesFromPayload({ sessionKey, sessionId, messages: session({ idempotencyKey: 'run-x:user' }).slice(160) }, '');
  expect(runMissingCanonicalPrompt(page)).toBe(''); expect(historyPageCompletesRun(page, 'run-x')).toBe(true);
  for (const idempotencyKey of ['run-y:user', 'run-x', ':user']) expect(runMissingCanonicalPrompt(messagesFromPayload({ sessionKey, sessionId, messages: session({ idempotencyKey }).slice(160) }, ''))).toBe('run-x');
  const { result, history } = await latest(session({ idempotencyKey: 'run-x:user' }));
  expect(history).not.toHaveBeenCalled(); expect(result.messages.at(-1)!.text).toBe(block(239, 20));
});

it('keeps the newest page, never one record, when only the optional prompt context overflows', async () => {
  const { result, history } = await latest(session({}));
  expect(history.mock.calls.map(call => [call[1], call[2]])).toEqual([[80, 80], [80, 160]]);
  expect(result.messages.length).toBeGreaterThan(60); expect(result.messages.at(-1)!.text).toBe(block(239, 20));
  expect(result.cursor).toMatchObject({ hasMore: true, nextOffset: 80 });
  // Publishing it again over itself changes nothing, so a poll cannot alternate two windows.
  const once = latestHistoryRefreshAction(result.messages, sessionKey, () => undefined)([]);
  const again = latestHistoryRefreshAction((await latest(session({}))).result.messages, sessionKey, () => once)(once);
  expect(again.map(row => [row.id, row.text])).toEqual(once.map(row => [row.id, row.text]));
});

it('still shrinks a newest page that does not fit by itself', async () => {
  const rows = session({}); for (const row of rows.slice(160)) if (row.role === 'assistant') row.content = [{ type: 'text', text: block(1, 40) }];
  const { result, history } = await latest(rows);
  expect(history.mock.calls.every(call => call[1]! < 80 || call[2]! > 0)).toBe(true); expect(result.messages.length).toBeLessThan(40);
});

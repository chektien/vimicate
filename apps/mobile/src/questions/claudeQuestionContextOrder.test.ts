import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { mergeLatestHistory } from '../gateway/historyPagination';
import { questionMessages, questionRecordFromPayload } from '../gateway/gatewayQuestions';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Synthetic copy of the stored Claude CLI decision shape seen in live Gateway
// history (6 December). Imported CLI rows carry no run id or native position.
// Only the persisted final reply is positioned and run-owned. The broker
// question record is created after the ask_user call and before that final.
const sessionKey = 'agent:main:dashboard:question-order-fixture';
const sessionId = '77777777-7777-4777-8777-777777777777';
const cliSessionId = '88888888-8888-4888-8888-888888888888';
const runId = 'question-order-run';
const at = 1_796_000_000_000;
const imported = (id: string, offset: number, content: unknown[], stopReason = 'tool_use') => ({
  role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason, timestamp: at + offset, content,
  __openclaw: { id, importedFrom: 'claude-cli', cliSessionId, externalId: id },
});
const prompt = { role: 'user', content: 'Synthetic request for a reviewed change', timestamp: at,
  __openclaw: { id: 'prompt', transcriptPosition: { source: 'fixture-source', rawSeq: 10 }, seq: 10 } };
const context = imported('context', 1_000, [{ type: 'text', text: 'Synthetic review basis. The change passed its checks and is saved but not published. Choose whether to publish it now or keep revising.' }]);
const tool = (id: string, offset: number, name: string) => imported(id, offset, [
  { type: 'toolcall', id: `${id}-call`, name, arguments: { command: 'synthetic' } },
  { type: 'tool_result', tool_use_id: `${id}-call`, name, isError: false, content: 'synthetic result' },
]);
const check = tool('check', 2_000, 'mcp__openclaw__exec');
const ask = tool('ask', 3_000, 'mcp__openclaw__ask_user');
const final = { role: 'assistant', api: 'cli', provider: 'anthropic', model: 'claude-fixture', stopReason: 'stop', timestamp: at + 5_000,
  content: [{ type: 'text', text: 'Synthetic final reply after the decision.' }],
  __openclaw: { id: 'final', runId, transcriptPosition: { source: 'fixture-source', rawSeq: 11 }, seq: 11 } };
const record = (owned: boolean) => questionRecordFromPayload({
  id: 'decision', sessionKey, ...(owned ? { runId } : {}), createdAtMs: at + 3_100, expiresAtMs: at + 900_000, status: 'pending',
  questions: [{ questionId: 'choice', header: 'Publish', question: 'Publish the synthetic change?', options: [{ label: 'Publish' }, { label: 'Revise' }] }],
})!;
const history = (rows: unknown[]) => messagesFromPayload({ sessionKey, sessionId, messages: rows });
const restored = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));
const order = (rows: WorkspaceMessage[], ids: string[]) => ids.map(id => rows.findIndex(row => id === 'question' ? Boolean(row.question) : row.id === id));

describe('Claude CLI decision order is the producer order', () => {
  it.each([
    ['completed turn with a run-owned question', [prompt, context, check, ask, final], true, ['prompt', 'context', 'question', 'final']],
    ['live turn before its final reply', [prompt, context, check, ask], true, ['prompt', 'context', 'question']],
    ['question record without a run id', [prompt, context, check, ask, final], false, ['prompt', 'context', 'question', 'final']],
  ] as const)('keeps visible review context before the question for a %s', (_label, wire, owned, expected) => {
    const base = history([...wire]);
    for (const rows of [base, mergeLatestHistory(base, [], sessionKey), restored(base)]) {
      const shown = questionMessages(rows, [record(owned)]);
      const positions = order(shown, [...expected]);
      expect(positions.every(index => index >= 0)).toBe(true);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      expect(shown.filter(row => row.question)).toHaveLength(1);
    }
  });

  it('keeps a question-first producer turn question-first instead of inventing context', () => {
    // The app has no trusted question-to-context link. Later prose stays later.
    const shown = questionMessages(history([prompt, check, ask, final]), [record(true)]);
    const [promptIndex, question, finalIndex] = order(shown, [prompt.__openclaw.id, 'question', 'final']);
    expect(promptIndex).toBeGreaterThanOrEqual(0);
    expect(question).toBeGreaterThan(promptIndex!);
    expect(question).toBeLessThan(finalIndex!);
  });
});

import { expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { upsertLiveMessage } from './gatewayEventProjection';
import { mergeLatestHistory, mergeOlderHistory } from './historyPagination';
import { olderPageHistoryPublication } from './historyReviewPublication';
import { parsedTranscriptCache, serializedTranscriptCache } from './persistentTranscriptCache';

const sessionKey = 'accepted-evidence';
const generation = '11111111-1111-4111-8111-111111111111';
const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', text: 'Do it', source: 'history', sessionKey,
  transcriptSessionId: generation, timestamp: '1700000001000', runId: 'execution', inputReceiptRunId: 'receipt',
  inputAcceptedAtMs: 1700000001000, idempotencyKey: 'receipt:user', displayPosition: { source: 'native', rawSeq: 10 } };
const final: WorkspaceMessage = { id: 'final', role: 'assistant', text: 'Done', source: 'history', sessionKey,
  transcriptSessionId: generation, timestamp: '1700000003000', runId: 'execution',
  idempotencyKey: 'codex-app-server:thread:turn:assistant', displayPosition: { source: 'native', rawSeq: 12 } };
const live: WorkspaceMessage = { id: 'live-chat-receipt', role: 'assistant', text: 'Done', source: 'live', sessionKey,
  timestamp: '1700000002900', runId: 'receipt', state: 'complete' };
const second: WorkspaceMessage = { ...final, id: 'second-final', idempotencyKey: 'codex-app-server:thread:turn-2:assistant',
  timestamp: '1700000002000', displayPosition: { source: 'native', rawSeq: 11 } };
const replies = (rows: WorkspaceMessage[]) => rows.filter(row => row.role === 'assistant');
const cache = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));

it.each(['older', 'latest'] as const)('retires a persisted alias when %s history reveals a competing native final', path => {
  const absorbed = cache(upsertLiveMessage([prompt, final], live));
  expect(replies(absorbed)[0]?.absorbedLiveIdentity).toBeDefined();
  const rows = path === 'older' ? mergeOlderHistory([second], absorbed, sessionKey)
    : mergeLatestHistory([prompt, second, final], absorbed, sessionKey);
  expect(replies(rows).every(row => !row.absorbedLiveIdentity)).toBe(true);
  // Retirement removes proof, not content. Only a future actual replay restores the live row.
  expect(replies(rows)).toHaveLength(2);
  const replayed = upsertLiveMessage(rows, live);
  const allEvidenceFirst = upsertLiveMessage([prompt, second, final], live);
  expect(replies(replayed).map(row => row.id).sort()).toEqual(replies(allEvidenceFirst).map(row => row.id).sort());
  expect(replies(replayed)).toHaveLength(3);
});

it.each(['older', 'latest'] as const)('retires a persisted alias when %s history contradicts the original prompt receipt', path => {
  const absorbed = cache(upsertLiveMessage([prompt, final], live));
  const conflicting = { ...prompt, inputReceiptRunId: 'not-this-receipt' };
  const rows = path === 'older' ? mergeOlderHistory([conflicting], absorbed, sessionKey)
    : mergeLatestHistory([conflicting, final], absorbed, sessionKey);
  expect(replies(rows)[0]?.absorbedLiveIdentity).toBeUndefined();
  expect(replies(upsertLiveMessage(rows, live))).toHaveLength(2);
});

it.each(['older', 'latest'] as const)('does not treat an evicted original prompt as contradictory %s evidence', path => {
  const absorbed = cache(upsertLiveMessage([prompt, final], live)).filter(row => row.role !== 'user');
  const rows = path === 'older' ? mergeOlderHistory([], absorbed, sessionKey) : mergeLatestHistory([final], absorbed, sessionKey);
  expect(replies(rows)[0]?.absorbedLiveIdentity).toBeDefined();
  expect(replies(upsertLiveMessage(rows, live))).toHaveLength(1);
});

it('absorbs an orphan when older review restores its exact saved pair, without changing the hidden tail', () => {
  const later: WorkspaceMessage = { ...final, id: 'later', runId: 'another', text: 'Newer',
    idempotencyKey: 'codex-app-server:thread:later:assistant', displayPosition: { source: 'native', rawSeq: 20 }, timestamp: '1700000004000' };
  const tail = cache([live, later]);
  const result = olderPageHistoryPublication(tail, tail, [prompt, final], sessionKey);
  expect(replies(result.visible).map(row => row.id)).toEqual(['final', 'later']);
  expect(replies(result.visible)[0]?.absorbedLiveIdentity?.runId).toBe(live.runId);
  expect(result.latest).toBe(tail);
  expect(replies(upsertLiveMessage(cache(result.visible), live)).map(row => row.id)).toEqual(['final', 'later']);
});

it.each([
  ['competing receipt', [prompt, { ...prompt, id: 'other-prompt', idempotencyKey: 'other:user', inputReceiptRunId: 'other',
    displayPosition: { source: 'native', rawSeq: 9 } }, final], live],
  ['competing final', [prompt, second, final], live],
  ['foreign live generation', [prompt, final], { ...live, transcriptSessionId: '22222222-2222-4222-8222-222222222222' }],
  ['streaming live answer', [prompt, final], { ...live, state: 'streaming' as const }],
] as const)('older recovery does not guess from %s', (_, older, orphan) => {
  const rows = olderPageHistoryPublication([orphan], [orphan], [...older], sessionKey).visible;
  expect(rows.some(row => row.id === orphan.id && row.source === 'live')).toBe(true);
  expect(rows.every(row => !row.absorbedLiveIdentity)).toBe(true);
});

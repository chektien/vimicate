import { describe, expect, it } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { upsertLiveMessage } from './gatewayEventProjection';
import { mergeLatestHistory, mergeOlderHistory } from './historyPagination';
import { parsedTranscriptCache, serializedTranscriptCache } from './persistentTranscriptCache';
import { sameTranscriptPublication } from './transcriptPublicationEquality';
import { latestHistoryRefreshAction } from './historyReviewPublication';

const sessionKey = 'agent:main:dashboard:accepted-request';
const generation = '11111111-1111-4111-8111-111111111111';
const request = 'accepted-request', execution = 'native-execution';
const text = 'The release is not deployed. The pending review is still active.';
const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', text: 'Is it complete?', source: 'history', sessionKey,
  transcriptSessionId: generation, timestamp: '1700000001000', runId: execution, inputReceiptRunId: request,
  inputAcceptedAtMs: 1700000001000, idempotencyKey: `${request}:user`, displayPosition: { source: 'native', rawSeq: 10 } };
const final: WorkspaceMessage = { id: 'final', role: 'assistant', text, source: 'history', sessionKey,
  transcriptSessionId: generation, timestamp: '1700000003000', runId: execution,
  idempotencyKey: 'codex-app-server:thread:turn:assistant', displayPosition: { source: 'native', rawSeq: 11 } };
const live: WorkspaceMessage = { id: `live-chat-${request}`, role: 'assistant', text, source: 'live', sessionKey,
  timestamp: '1700000002900', runId: request, state: 'complete', chatCumulativeText: text };
const replies = (rows: WorkspaceMessage[]) => rows.filter(row => row.role === 'assistant');

describe('an accepted request with a different native execution run', () => {
  it.each(['history-first', 'live-first', 'retained-pair'] as const)('converges %s through the exact prompt receipt', order => {
    const rows = order === 'history-first' ? upsertLiveMessage([prompt, final], live)
      : mergeLatestHistory([prompt, final], order === 'live-first' ? [prompt, live] : [prompt, live, final], sessionKey);
    expect(replies(rows)).toHaveLength(1);
    expect(replies(rows)[0]).toMatchObject({ id: final.id, runId: execution, transcriptSessionId: generation, source: 'history', text,
      absorbedLiveIdentity: { messageId: live.id, runId: request, canonicalRunId: execution } });
  });

  it.each(['cache', 'latest', 'older', 'prompt-evicted'] as const)('keeps the proven alias through %s and repeated live replay', path => {
    let rows = upsertLiveMessage([prompt, final], live);
    rows = path === 'cache' ? parsedTranscriptCache(serializedTranscriptCache(rows))
      : path === 'latest' ? mergeLatestHistory([prompt, final], rows, sessionKey)
      : path === 'older' ? mergeOlderHistory([prompt, final], rows, sessionKey) : rows.filter(row => row.role !== 'user');
    expect(replies(rows)).toHaveLength(1);
    for (let i = 0; i < 4; i++) {
      const replayed = upsertLiveMessage(rows, live);
      expect(replies(replayed)).toHaveLength(1);
      expect(replies(replayed)[0]?.runId).toBe(execution);
      expect(sameTranscriptPublication(rows, replayed)).toBe(true);
      rows = replayed;
    }
  });

  const omitted = (row: WorkspaceMessage, key: 'transcriptSessionId' | 'displayPosition' | 'inputAcceptedAtMs') => {
    const copy = { ...row }; delete copy[key]; return copy;
  };
  it.each([
    ['conflicting receipt', { ...prompt, inputReceiptRunId: 'other' }], ['other submission', { ...prompt, idempotencyKey: 'other:user' }],
    ['receipt as execution', { ...prompt, runId: request }], ['other execution', { ...prompt, runId: 'other' }],
    ['local prompt', { ...prompt, source: 'local' as const }], ['no generation', omitted(prompt, 'transcriptSessionId')],
    ['other generation', { ...prompt, transcriptSessionId: '22222222-2222-4222-8222-222222222222' }],
    ['no native position', omitted(prompt, 'displayPosition')], ['no acceptance', omitted(prompt, 'inputAcceptedAtMs')],
    ['other native source', { ...prompt, displayPosition: { source: 'other', rawSeq: 10 } }],
    ['prompt after final', { ...prompt, displayPosition: { source: 'native', rawSeq: 12 } }],
  ] as const)('does not use an unproven or conflicting prompt receipt: %s', (_, changed) => {
    expect(replies(upsertLiveMessage([changed, final], live))).toHaveLength(2);
    expect(replies(mergeLatestHistory([changed, final], [changed, live], sessionKey))).toHaveLength(2);
  });

  it('uses the durable submission key when client receipt lineage is absent', () => {
    const durable = { ...prompt }; delete durable.inputReceiptRunId;
    expect(replies(upsertLiveMessage([durable, final], live))).toHaveLength(1);
    expect(replies(mergeLatestHistory([durable, final], [durable, live], sessionKey))).toHaveLength(1);
  });

  it('binds the exact prompt when another run\'s prompt is displayed between it and its final', () => {
    const other: WorkspaceMessage = { ...prompt, id: 'other-prompt', text: 'Anything else?', runId: 'other-run',
      inputReceiptRunId: 'other-run', idempotencyKey: 'other-run:user', timestamp: '1700000002000', displayPosition: { source: 'native', rawSeq: 12 } };
    const later = { ...final, displayPosition: { source: 'native', rawSeq: 11 } };
    expect(replies(upsertLiveMessage([prompt, other, later], live))).toHaveLength(1);
    const merged = mergeLatestHistory([prompt, other, later], [prompt, other, live], sessionKey);
    expect(replies(merged)).toHaveLength(1);
    expect(replies(merged)[0]).toMatchObject({ id: final.id, runId: execution });
  });

  describe('two saved receipts sharing one native execution and final', () => {
    const second: WorkspaceMessage = { ...prompt, id: 'second-prompt', inputReceiptRunId: 'second', idempotencyKey: 'second:user',
      timestamp: '1700000000500', displayPosition: { source: 'native', rawSeq: 9 } };
    const secondLive: WorkspaceMessage = { ...live, id: 'live-chat-second', runId: 'second' };
    const aliases = (rows: WorkspaceMessage[]) => replies(rows).filter(row => row.absorbedLiveIdentity);

    it('keeps every reply when both live finals are present in one history merge', () => {
      expect(replies(mergeLatestHistory([prompt, second, final], [prompt, second, live, secondLive], sessionKey))).toHaveLength(3);
    });

    it.each([['receipt A first', live, secondLive], ['receipt B first', secondLive, live]] as const)(
      'does not let sequential live arrival choose a receipt: %s', (_, first, later) => {
        let rows = upsertLiveMessage([prompt, second, final], first);
        expect(replies(rows)).toHaveLength(2);
        expect(aliases(rows)).toHaveLength(0);
        rows = upsertLiveMessage(rows, later);
        expect(replies(rows)).toHaveLength(3);
        expect(aliases(rows)).toHaveLength(0);
      });

    it('does not absorb the only present live final while another saved receipt competes', () => {
      let rows = mergeLatestHistory([prompt, second, final], [prompt, second, live], sessionKey);
      expect(replies(rows)).toHaveLength(2);
      expect(aliases(rows)).toHaveLength(0);
      rows = upsertLiveMessage(rows, secondLive);
      expect(replies(rows)).toHaveLength(3);
      rows = mergeLatestHistory([prompt, second, final], rows, sessionKey);
      expect(replies(rows)).toHaveLength(3);
    });

    it.each(['older', 'latest'] as const)('retires an alias once a competing saved receipt loads through %s history', path => {
      const absorbed = upsertLiveMessage([prompt, final], live);
      expect(aliases(absorbed)).toHaveLength(1);
      const rows = path === 'older' ? mergeOlderHistory([second], absorbed, sessionKey)
        : mergeLatestHistory([second, prompt, final], absorbed, sessionKey);
      expect(aliases(rows)).toHaveLength(0);
      expect(replies(rows)).toHaveLength(1);
      expect(replies(upsertLiveMessage(rows, live))).toHaveLength(2);
    });

    it('keeps the alias when the competing prompt provably follows the final', () => {
      const later = { ...second, displayPosition: { source: 'native', rawSeq: 12 }, timestamp: '1700000004000' };
      const absorbed = upsertLiveMessage([prompt, final, later], live);
      expect(aliases(absorbed)).toHaveLength(1);
      expect(aliases(mergeLatestHistory([prompt, final, later], absorbed, sessionKey))).toHaveLength(1);
    });
  });

  it.each([
    { text: 'Distinct reply.' }, { state: 'streaming' as const },
    { transcriptSessionId: '22222222-2222-4222-8222-222222222222' },
    { runId: 'other', id: 'live-chat-other' }, { asyncMessage: true },
  ])('preserves a different or nonterminal live publication %j', change => {
    expect(replies(upsertLiveMessage([prompt, final], { ...live, ...change }))).toHaveLength(2);
  });

  it('does not choose between equal native replies or between two saved copies of one submission', () => {
    const second = { ...final, id: 'second', idempotencyKey: 'codex-app-server:thread:turn-2:assistant', displayPosition: { source: 'native', rawSeq: 12 } };
    expect(replies(upsertLiveMessage([prompt, final, second], live))).toHaveLength(3);
    expect(replies(mergeLatestHistory([prompt, final, second], [prompt, live], sessionKey))).toHaveLength(3);
    const resaved = { ...prompt, id: 'resaved', displayPosition: { source: 'native', rawSeq: 9 } };
    expect(replies(upsertLiveMessage([resaved, prompt, final], live))).toHaveLength(2);
    expect(replies(mergeLatestHistory([resaved, prompt, final], [resaved, prompt, live], sessionKey))).toHaveLength(2);
  });

  it('retains canonical corrections and rejects an alias after generation or execution changes', () => {
    const merged = upsertLiveMessage([prompt, final], live);
    const correction = { ...final, text: 'The release is now deployed.' };
    const refreshed = mergeLatestHistory([prompt, correction], merged, sessionKey);
    expect(replies(upsertLiveMessage(refreshed, live))).toHaveLength(1);
    expect(replies(upsertLiveMessage(refreshed, live))[0]?.text).toBe(correction.text);
    for (const change of [{ runId: 'another' }, { transcriptSessionId: '22222222-2222-4222-8222-222222222222' }]) {
      const changed = parsedTranscriptCache(serializedTranscriptCache([{ ...replies(merged)[0]!, ...change }]));
      expect(changed[0]?.absorbedLiveIdentity).toBeUndefined();
    }
  });

  describe('a native window floor that removes the saved pair', () => {
    const later: WorkspaceMessage = { id: 'later', role: 'tool', text: 'tool · activity', source: 'history', sessionKey,
      transcriptSessionId: generation, timestamp: '1700000005000', runId: 'later-run', displayPosition: { source: 'native', rawSeq: 13 } };
    const floor = { source: 'native', transcriptSessionId: generation, rawSeq: 12 };
    const refresh = (current: WorkspaceMessage[]) => latestHistoryRefreshAction([later], sessionKey, () => current, undefined, floor)(current);

    it('retires a live copy proven to duplicate a removed canonical final', () => {
      expect(replies(refresh([prompt, live, final, later]))).toHaveLength(0);
      const sameRunPrompt = { ...prompt, runId: request };
      const sameRunFinal = { ...final, runId: request, idempotencyKey: `${request}:assistant` };
      expect(replies(refresh([sameRunPrompt, live, sameRunFinal, later]))).toHaveLength(0);
    });

    it.each([
      ['unproven text', { ...live, text: 'A different completed reply.' }],
      ['streaming frame', { ...live, state: 'streaming' as const }],
    ] as const)('keeps a live row without exact proof: %s', (_, row) => {
      expect(replies(refresh([prompt, row, final, later])).map(reply => reply.id)).toEqual([row.id]);
    });

    it('keeps a live row when a competing saved receipt removes the proof', () => {
      const second = { ...prompt, id: 'second-prompt', inputReceiptRunId: 'second', idempotencyKey: 'second:user', displayPosition: { source: 'native', rawSeq: 9 } };
      expect(replies(refresh([second, prompt, live, final, later])).map(reply => reply.id)).toEqual([live.id]);
    });

    it('cannot retire an orphan whose saved pair is already outside the window', () => {
      expect(replies(refresh([live, later])).map(reply => reply.id)).toEqual([live.id]);
    });
  });
});

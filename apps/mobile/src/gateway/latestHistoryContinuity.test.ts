import { describe, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import { completedNativeHistoryContinuity, retainedNativeHistoryWindow } from './latestHistoryContinuity';
import { type WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { mergeLatestHistory } from './historyPagination';

const sessionKey = 'continuity';
const generation = '00000000-0000-4000-8000-000000000117';
const page = (seqs: number[], nextOffset: number | null) => ({
  sessionKey, sessionId: generation, hasMore: nextOffset !== null, nextOffset, totalMessages: 900,
  messages: seqs.map(seq => ({
    role: 'assistant', content: `Answer ${seq}`, timestamp: 1_789_000_000_000 + seq,
    __openclaw: { id: `native-${seq}`, transcriptPosition: { source: 'sqlite', rawSeq: seq } },
  })),
});
function setup() {
  const history = vi.fn();
  const client = { history, decorateMessages: (messages: WorkspaceMessage[]) => messages } as unknown as OpenClawClient;
  const completed = {
    cursor: { sessionKey, nextOffset: 80, hasMore: true, totalMessages: 900 },
    messages: messagesFromPayload(page([804, 819, 826], 80)), lookbackProblem: '',
  };
  const retained = messagesFromPayload(page([747], null));
  const run = (owns = () => true) => completedNativeHistoryContinuity(client, sessionKey, completed, retained, '', owns);
  return { history, completed, retained, run };
}

describe('native history continuity controls', () => {
  it('bridges multiple pages without consuming the public older-history cursor', async () => {
    const { history, completed, run } = setup();
    history.mockResolvedValueOnce(page([790, 792], 160)).mockResolvedValueOnce(page([747, 748, 786, 788], 240));
    const result = await run();
    expect(result?.messages.map(message => message.displayPosition?.rawSeq)).toEqual([747, 748, 786, 788, 790, 792, 804, 819, 826]);
    expect(result?.cursor).toMatchObject(completed.cursor);
    expect(result?.cursor.transport?.receipts).toHaveLength(2);
    expect(history.mock.calls).toEqual([[sessionKey, 80, 80, 'latest'], [sessionKey, 80, 160, 'latest']]);
  });

  it.each(['overlap', 'generation', 'source'] as const)('does not invent a gap across %s', async kind => {
    const { history, retained, completed, run } = setup();
    if (kind === 'overlap') retained[0] = completed.messages[0]!;
    if (kind === 'generation') retained[0]!.transcriptSessionId = 'another-generation';
    if (kind === 'source') retained[0]!.displayPosition!.source = 'another-source';
    expect(await run()).toBe(completed);
    expect(history).not.toHaveBeenCalled();
  });

  it('discards an in-flight bridge after publication authority retires', async () => {
    const { history, run } = setup();
    let release!: (payload: unknown) => void;
    history.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    let owned = true;
    const request = run(() => owned);
    owned = false;
    release(page([747, 748], 160));
    expect(await request).toBeNull();
    expect(history).toHaveBeenCalledOnce();
  });

  it('propagates bridge failure without returning a partial joined transcript', async () => {
    const { history, completed, run } = setup();
    history.mockResolvedValueOnce(page([790, 792], 160)).mockRejectedValueOnce(new Error('offline'));
    await expect(run()).rejects.toThrow('offline');
    expect(completed.messages.map(message => message.displayPosition?.rawSeq)).toEqual([804, 819, 826]);
  });

  it('rejects non-advancing pagination instead of repeatedly fetching it', async () => {
    const { history, run } = setup();
    history.mockResolvedValue(page([790, 792], 80));
    await expect(run()).rejects.toThrow('invalid cursor');
    expect(history).toHaveBeenCalledOnce();
  });

  it('bounds bridge reads when the retained edge is beyond the lookback budget', async () => {
    const { history, run } = setup();
    history.mockImplementation(async (_key, _limit, offset) => page([790, 792], offset + 80));
    const result = await run();
    // Verified contiguous pages stay in the fresh window; the old edge is not joined.
    expect(result?.messages.map(message => message.displayPosition?.rawSeq)).toEqual([790, 792, 804, 819, 826]);
    expect(result?.nativeHistoryFloor).toMatchObject({ source: 'sqlite', transcriptSessionId: generation, rawSeq: 790 });
    expect(result?.cursor.nextOffset).toBe(80);
    expect(result?.cursor.transport?.receipts).toHaveLength(6);
    expect(history).toHaveBeenCalledTimes(6);
  });

  it('stops bridging once read pages fill the presentation window the old edge could not enter', async () => {
    const { history, run } = setup();
    const rows = Array.from({ length: 480 }, (_, index) => 200 + index);
    history.mockResolvedValueOnce(page(rows, 160)).mockResolvedValue(page([747], 240));
    const result = await run();
    expect(history).toHaveBeenCalledOnce();
    expect(result?.nativeHistoryFloor?.rawSeq).toBe(200);
    expect(result?.messages).toHaveLength(483);
  });

  it('uses a smaller page budget for thread entry', async () => {
    const { history, completed, retained } = setup();
    const client = { history, decorateMessages: (messages: WorkspaceMessage[]) => messages } as unknown as OpenClawClient;
    history.mockImplementation(async (_key, _limit, offset) => page([790 - offset / 80], offset + 80));
    const result = await completedNativeHistoryContinuity(client, sessionKey, completed, retained, '', () => true, 'entry');
    expect(history.mock.calls.map(call => call[2])).toEqual([80, 160]);
    expect(result?.messages.map(message => message.displayPosition?.rawSeq)).toEqual([788, 789, 804, 819, 826]);
  });

  it('retires a bounded recovery when authority changes on its last bridge read', async () => {
    const { history, run } = setup();
    let owned = true;
    history.mockImplementation(async (_key, _limit, offset) => {
      if (offset === 480) owned = false;
      return page([790, 792], offset + 80);
    });
    expect(await run(() => owned)).toBeNull();
    expect(history).toHaveBeenCalledTimes(6);
  });

  it('limits native-window replacement to the exact source, session and generation', () => {
    const old = messagesFromPayload(page([747], null))[0]!;
    const otherSession = { ...old, sessionKey: 'other' };
    const otherGeneration = { ...old, transcriptSessionId: 'other' };
    const otherSource = { ...old, displayPosition: { ...old.displayPosition!, source: 'other' } };
    const newer = { ...old, displayPosition: { ...old.displayPosition!, rawSeq: 900 } };
    const retained = [old, otherSession, otherGeneration, otherSource, newer];
    expect(retainedNativeHistoryWindow(retained, sessionKey)).toBe(retained);
    expect(retainedNativeHistoryWindow(retained, sessionKey, { source: 'sqlite', transcriptSessionId: generation, rawSeq: 804 }))
      .toEqual([otherSession, otherGeneration, otherSource, newer]);
  });
});

it.each([true, false])('preserves a retained live assistant canonical coordinate, runId=%s', async (hasRunId) => {
  const prompt = { ...messagesFromPayload(page([747], null))[0]!, role: 'user' as const, text: 'work', id: 'prompt', runId: 'run-one' };
  const canonical = { ...messagesFromPayload(page([803], null))[0]!, id: 'canonical', text: 'partial', ...(hasRunId ? { runId: 'run-one' } : {}) };
  const live: WorkspaceMessage = { id: 'live-answer', role: 'assistant', sessionKey, source: 'live', text: 'partial plus latest bytes', state: 'streaming', runId: 'run-one' };
  const merged = mergeLatestHistory([prompt, canonical], [prompt, live], sessionKey);
  expect(merged.find(row => row.id === live.id)).toMatchObject({ ...live, displayPosition: canonical.displayPosition, transcriptSessionId: generation });
  const { history, completed } = setup();
  const client = { history, decorateMessages: (rows: WorkspaceMessage[]) => rows } as unknown as OpenClawClient;
  history.mockResolvedValueOnce(page([747, 803], 160));
  const result = await completedNativeHistoryContinuity(client, sessionKey, completed, merged, '', () => true);
  expect(result?.messages.some(row => row.id === 'native-803')).toBe(true);
  expect(history).toHaveBeenCalledOnce();
});

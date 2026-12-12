import { describe, expect, it } from 'vitest';
import { latestHistoryWindow, olderHistoryWindow } from '../gateway/historyWindow';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { newerHistoryWindow } from '../gateway/newerHistoryWindow';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { answer, at, cliSessionId, demoted, doubled, lifecycle, project, recap, receive, rendered, replies, restore, runId, sessionKey, turn, withoutNext, type Raw } from './claudePostSendRecapFixture';

const kept = (rows: WorkspaceMessage[]) => {
  expect(replies(rows)).toContain(`assistant:${recap}`);
  expect(replies(rows)).not.toContain(`narration:${recap}`);
};
const call = (raw: Raw) => (raw.content as Array<Record<string, unknown>>)[0]!;
const outcome = (raw: Raw) => (raw.content as Array<Record<string, unknown>>)[1]!;
// The same final send whose own result failed, in the call's wire message.
const failedSend = (raw: Raw, id = 'native-send', callId = 'toolu', time = at) => ({ ...raw, timestamp: time,
  content: [{ ...call(raw), id: callId }, { ...outcome(raw), tool_use_id: callId, is_error: true, content: 'send failed' }],
  __openclaw: { ...raw.__openclaw, id, externalId: id } });
// The call alone, with its result saved as a separate CLI tool_result record.
const separateResult = (failed: boolean) => {
  const raw = turn();
  return [raw[0]!, { ...raw[1]!, content: [call(raw[1]!)] },
    { role: 'user', timestamp: at + 10, content: [{ type: 'tool_result', tool_use_id: 'toolu', ...(failed ? { is_error: true } : {}), content: failed ? 'send failed' : 'Sent.' }],
      __openclaw: { id: 'native-send-result', importedFrom: 'claude-cli', cliSessionId, externalId: 'native-send-result' } }, ...raw.slice(2)];
};
// The same turn closed by a saved CLI result of the delivered text, the result-row path.
const resulted = (raw: Raw[]) => [...raw.filter(row => row.__openclaw.id !== 'next-prompt'), { role: 'assistant', api: 'cli', provider: 'anthropic', stopReason: 'stop',
  timestamp: at + 2_628, content: [{ type: 'text', text: answer }], __openclaw: { id: 'result', runId, transcriptPosition: { source: 'fixture-source', rawSeq: 239 }, seq: 239 } }];

describe('Claude end_turn recap after a send that left no CLI result row, round 5 evidence', () => {
  it('controls: a successful separate result and the result-row path still demote', () => {
    expect(rendered(project(separateResult(false)))).toEqual(demoted);
    expect(rendered(project(resulted(turn({ next: false }))))).toEqual(demoted);
  });

  it.each([
    ['a failed final followed by a successful progress retry of the same text', () => { const t = turn();
      return [t[0]!, failedSend(t[1]!, 'failed', 'call-fail', at - 300), turn({ final: false })[1]!, ...t.slice(2)]; }],
    ['a final send with no saved result followed by a progress retry of the same text', () => { const t = turn();
      return [t[0]!, { ...t[1]!, timestamp: at - 300, content: [{ ...call(t[1]!), id: 'call-first' }], __openclaw: { ...t[1]!.__openclaw, id: 'first', externalId: 'first' } },
        turn({ final: false })[1]!, ...t.slice(2)]; }],
    ['a sole final send whose own result failed', () => { const t = turn(); return [t[0]!, failedSend(t[1]!), ...t.slice(2)]; }],
    ['a sole final send whose separately saved result failed', () => separateResult(true)],
  ])('keeps the recap a reply for %s, on both paths', (_name, raw) => {
    kept(project(raw()));
    kept(restore(project(raw())));
    kept(project(resulted(raw() as Raw[])));
  });

  it('never closes on an aborted lifecycle end, live, after a later prompt, or after cache restore', () => {
    const aborted = lifecycle('end', at + 2_700, { aborted: true });
    const live = receive(withoutNext(project()), aborted);
    expect(live.at(-1)).toMatchObject({ id: `live-run-${runId}`, role: 'run', state: 'complete', text: 'end', runAborted: true });
    kept(live);
    kept(restore(live));
    kept(receive(project(), aborted));
    kept(latestHistoryWindow(project(), restore(live), sessionKey));
  });

  it('requires the live completion to name the mirror’s generation', () => {
    const rows = receive(withoutNext(project()), { ...lifecycle('end', at + 2_700), sessionId: undefined });
    expect(rows.at(-1)).toMatchObject({ id: `live-run-${runId}`, state: 'complete' });
    expect(rows.at(-1)?.transcriptSessionId).toBeUndefined();
    kept(rows);
  });

  it('keeps a still-active run active through history refreshes until its own completion arrives', () => {
    for (const raw of [turn(), turn({ next: false })]) {
      let rows = receive(project(raw), lifecycle('start', at - 19_000));
      kept(rows);
      for (let refresh = 0; refresh < 3; refresh++) {
        rows = latestHistoryWindow(project(raw), rows, sessionKey);
        expect(rows.some(row => row.role === 'run' && row.state === 'streaming')).toBe(false);
        kept(rows);
      }
      expect(rows.find(row => row.id === 'mirror')?.runStillActive).toBe(true);
      kept(restore(rows));
      kept(olderHistoryWindow([], rows, sessionKey));
      kept(receive(rows, lifecycle('end', at + 2_700, { aborted: true })));
      rows = receive(rows, lifecycle('end', at + 2_700));
      expect(rendered(rows)).toEqual(demoted);
      rows = latestHistoryWindow(project(raw), rows, sessionKey);
      expect(rows.find(row => row.id === 'mirror')?.runStillActive).toBeUndefined();
      expect(rendered(rows)).toEqual(demoted);
    }
  });

  it('never admits an old cached mirror without the descriptor-absent mark, beside a fresh send page', () => {
    const raw = turn({ descriptor: true });
    const cache = JSON.parse(serializedTranscriptCache(project(raw.slice(2))));
    const mirror = cache.messages.find((row: { id: string }) => row.id === 'mirror');
    delete mirror.deliveryProvenance.final;
    expect(mirror.deliveryProvenance).toEqual({ kind: 'message-tool', runId });
    const older = olderHistoryWindow(project(raw.slice(0, 2)), parsedTranscriptCache(JSON.stringify(cache)), sessionKey);
    expect(replies(older)).toEqual(doubled);
    // The descriptor-less mirror itself, cached by the old serializer without the mark.
    const legacy = JSON.parse(serializedTranscriptCache(project(turn().slice(2))));
    delete legacy.messages.find((row: { id: string }) => row.id === 'mirror').deliveryProvenance.descriptorAbsent;
    expect(replies(olderHistoryWindow(project(turn().slice(0, 2)), parsedTranscriptCache(JSON.stringify(legacy)), sessionKey))).toEqual(doubled);
    legacy.messages.find((row: { id: string }) => row.id === 'mirror').deliveryProvenance.descriptorAbsent = 1;
    expect(replies(olderHistoryWindow(project(turn().slice(0, 2)), parsedTranscriptCache(JSON.stringify(legacy)), sessionKey))).toEqual(doubled);
    expect(rendered(olderHistoryWindow(project(turn().slice(0, 2)), restore(project(turn().slice(2))), sessionKey))).toEqual(demoted);
  });

  it('keeps the active-run mark through a cache round trip that precedes any merge, then lets the real end close', () => {
    const fallback = { stream: 'lifecycle', ts: at + 100, data: { phase: 'fallback' } };
    for (const open of [receive(project(), lifecycle('start', at - 19_000)), receive(project(), fallback)]) {
      kept(open);
      const cached = JSON.parse(serializedTranscriptCache(open)).messages.find((row: { id: string }) => row.id === 'mirror');
      expect(cached.runStillActive).toBe(true);
      const restored = restore(open);
      expect(restored.some(row => row.role === 'run' && row.state === 'streaming')).toBe(false);
      kept(restored);
      kept(latestHistoryWindow(project(), restored, sessionKey));
      expect(rendered(receive(restored, lifecycle('end', at + 2_700)))).toEqual(demoted);
    }
  });

  it('counts the text across every native session of the thread and needs the sole send to be the recap session’s own', () => {
    const t = turn(), other = (final: boolean) => ({ ...turn({ final })[1]!, timestamp: at - 300,
      __openclaw: { id: 'other-send', importedFrom: 'claude-cli', cliSessionId: '99999999-9999-4999-8999-999999999999', externalId: 'other-send' } });
    kept(project([t[0]!, other(false), ...t.slice(1)]));
    kept(project([t[0]!, other(true), ...t.slice(2)]));
    kept(restore(project([t[0]!, other(false), ...t.slice(1)])));
    // An undated progress send of the same text in the recap's own session also counts.
    const undated = { ...turn({ final: false })[1]!, timestamp: undefined, __openclaw: { ...t[1]!.__openclaw, id: 'undated-send', externalId: 'undated-send' } };
    kept(project([t[0]!, undated, ...t.slice(1)]));
    kept(project([t[0]!, { ...t[1]!, timestamp: undefined }, ...t.slice(2)]));
    // An unscoped failure row of the run vetoes, such as a local error not yet scoped.
    kept([...project(), { id: 'local-run-error', role: 'error', text: 'Run failed', runId, source: 'local' }]);
    // An unscoped copy of the recap session's own send is not the thread's send.
    kept(project().map(({ sessionKey, ...row }) => row.id === 'native-send' || !sessionKey ? row : { ...row, sessionKey }));
    // The same text sent in another thread is not this thread's send, nor is its failed result.
    const elsewhere = project([t[0]!, failedSend(t[1]!, 'elsewhere', 'call-elsewhere', at + 10)])
      .filter(row => row.role === 'tool').map(row => ({ ...row, id: `other-thread-${row.id}`, sessionKey: 'agent:main:dashboard:other-thread' }));
    expect(rendered([...elsewhere, ...project()])).toEqual(demoted);
    // Another thread's prompt never opens this thread's turn, so another session's progress send before it still counts.
    const foreign = messagesFromPayload({ sessionKey: 'agent:main:dashboard:other-thread', sessionId: '56565656-5656-4565-8565-565656565656',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Unrelated.' }], timestamp: at - 100, __openclaw: { id: 'foreign-prompt' } }] });
    kept([...foreign, ...project([t[0]!, other(false), ...t.slice(1)])]);
  });

  it('refuses on a failed result of the recap session that names no call', () => {
    const t = turn(), raw = [t[0]!, { ...t[1]!, content: [call(t[1]!)] },
      { role: 'user', timestamp: at + 10, content: [{ type: 'tool_result', is_error: true, content: 'send failed' }],
        __openclaw: { id: 'unpaired-result', importedFrom: 'claude-cli', cliSessionId, externalId: 'unpaired-result' } }, ...t.slice(2)];
    expect(project(raw).find(row => row.id === 'unpaired-result')).toMatchObject({ role: 'tool', state: 'error' });
    kept(project(raw));
    kept(restore(project(raw)));
    const result = raw[2] as Raw;
    kept(project([...raw.slice(0, 2), { ...result, timestamp: undefined }, ...raw.slice(3)]));
    kept(project([...raw.slice(0, 2), { ...result, timestamp: at + 2_311 }, ...raw.slice(3)]));
  });

  it('keeps the mark on an aborted or unscoped end and carries it through older and newer windows', () => {
    const marked = latestHistoryWindow(project(), receive(project(), lifecycle('start', at - 19_000)), sessionKey);
    const mark = (rows: WorkspaceMessage[]) => rows.find(row => row.id === 'mirror')?.runStillActive;
    expect(mark(marked)).toBe(true);
    const aborted = latestHistoryWindow(project(), receive(marked, lifecycle('end', at + 2_700, { aborted: true })), sessionKey);
    expect(mark(aborted)).toBe(true);
    kept(latestHistoryWindow(project(), aborted.filter(row => row.role !== 'run' || row.source !== 'live'), sessionKey));
    const unscoped = latestHistoryWindow(project(), receive(marked, { ...lifecycle('end', at + 2_700), sessionId: undefined }), sessionKey);
    expect(mark(unscoped)).toBe(true);
    kept(unscoped);
    const older = olderHistoryWindow(project(turn().slice(0, 3)), marked.filter(row => !['prompt', 'native-send', 'native-send#tool-1'].includes(row.id)), sessionKey);
    expect(mark(older)).toBe(true);
    kept(older);
    const newer = newerHistoryWindow(marked.filter(row => row.id !== 'next-prompt' && !row.id.startsWith('history-run')), project(turn().slice(2)), sessionKey);
    expect(mark(newer)).toBe(true);
    kept(newer);
  });

  it.each([
    ['start', lifecycle('start', at + 3_000)],
    ['fallback', { stream: 'lifecycle', ts: at + 3_000, data: { phase: 'fallback' } }],
    ['unknown-phase', lifecycle('handoff', at + 3_000)],
    ['fallback-with-reason', { stream: 'lifecycle', ts: at + 3_000, data: { phase: 'fallback', reason: 'Rate limited' } }],
  ])('keeps a finished run finished after a late %s frame, on the merge and cache paths', (_name, late) => {
    const live = (rows: WorkspaceMessage[]) => rows.find(row => row.id === `live-run-${runId}`);
    const mark = (rows: WorkspaceMessage[]) => rows.find(row => row.id === 'mirror')?.runStillActive;
    // Merge path, with the end witnessed before any refresh.
    let rows = receive(receive(project(), lifecycle('start', at - 19_000)), lifecycle('end', at + 2_700));
    rows = receive(rows, late);
    expect(live(rows)).toMatchObject({ role: 'run', state: 'complete', text: 'end' });
    const merged = latestHistoryWindow(project(), rows, sessionKey);
    expect(mark(merged)).toBeUndefined();
    expect(rendered(merged)).toEqual(demoted);
    expect(rendered(latestHistoryWindow(project(), merged, sessionKey))).toEqual(demoted);
    // Cache path, after a mid-run refresh marked the mirror and the end lifted it.
    rows = latestHistoryWindow(project(turn({ next: false })), receive(project([turn()[0]!]), lifecycle('start', at - 19_000)), sessionKey);
    expect(mark(rows)).toBe(true);
    rows = latestHistoryWindow(project(), receive(rows, lifecycle('end', at + 2_700)), sessionKey);
    expect(rendered(rows)).toEqual(demoted);
    rows = receive(rows, late);
    expect(live(rows)).toMatchObject({ state: 'complete' });
    expect(JSON.parse(serializedTranscriptCache(rows)).messages.find((row: { id: string }) => row.id === 'mirror').runStillActive).toBeUndefined();
    const restored = restore(rows);
    expect(rendered(restored)).toEqual(demoted);
    expect(rendered(latestHistoryWindow(project(), restored, sessionKey))).toEqual(demoted);
    // A new run id still streams its own row.
    expect(live(receive(rows, lifecycle('start', at + 3_000), 'later-run'))).toMatchObject({ state: 'complete' });
    expect(receive(rows, lifecycle('start', at + 3_000), 'later-run').find(row => row.id === 'live-run-later-run')).toMatchObject({ state: 'streaming' });
  });

  it('still updates an open run row, and a later end frame of a finished run still replaces the earlier one', () => {
    const live = (rows: WorkspaceMessage[]) => rows.find(row => row.id === `live-run-${runId}`);
    let rows = receive(receive(project(), lifecycle('start', at - 19_000)), { stream: 'lifecycle', ts: at - 18_000, data: { phase: 'fallback' } });
    expect(live(rows)).toMatchObject({ role: 'run', state: 'streaming', text: 'fallback' });
    rows = receive(rows, lifecycle('end', at + 2_700));
    rows = receive(rows, lifecycle('end', at + 2_800, { terminalReply: { disposition: 'visible', text: answer } }));
    expect(live(rows)).toMatchObject({ role: 'run', state: 'complete', terminalReplyText: answer });
  });
});

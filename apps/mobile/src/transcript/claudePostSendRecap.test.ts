import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';
import { latestHistoryWindow, olderHistoryWindow } from '../gateway/historyWindow';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { projectRegisteredGatewayEvent } from '../gateway/gatewayEventProjection';
import { flushBufferedLiveMessages, LiveMessagePublicationBuffer } from '../gateway/liveMessagePublication';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Synthetic copy of the reported shape (sanitized evidence, 14 November):
// a native Claude step sends the visible reply with the message tool
// (final:true), Gateway mirrors it, the CLI then writes its own different
// end_turn text, and the saved CLI result repeats the delivered reply.
const sessionKey = 'agent:main:dashboard:recap-fixture';
const sessionId = '55555555-5555-4555-8555-555555555555';
const cliSessionId = '66666666-6666-4666-8666-666666666666';
const runId = 'recap-fixture-run';
const answer = 'The main thread saved the fix as its next task and will post the commit when done.';
const recap = 'I let the user know that the main thread saved the fix and will report back with the commit.';
const at = 1_794_000_000_000;
type Raw = Record<string, unknown> & { content: unknown[]; __openclaw: Record<string, unknown> };
function turn(options: { run?: string; offset?: number; final?: boolean; descriptor?: boolean; seq?: number } = {}): Raw[] {
  const run = options.run ?? runId; const t = at + (options.offset ?? 0); const seq = options.seq ?? 233; const tag = run === runId ? '' : `${run}-`;
  return [
    { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason: 'tool_use', timestamp: t,
      content: [
        { type: 'toolcall', id: `${tag}toolu`, name: 'mcp__openclaw__message', arguments: { action: 'send', final: options.final ?? true, message: answer } },
        { type: 'tool_result', tool_use_id: `${tag}toolu`, name: 'mcp__openclaw__message', content: [{ type: 'text', text: 'Sent visible reply to the current source conversation via internal-ui.' }] },
      ],
      __openclaw: { id: `${tag}native-send`, importedFrom: 'claude-cli', cliSessionId, externalId: `${tag}native-send` } },
    { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', model: 'delivery-mirror', stopReason: 'stop', timestamp: t + 42,
      content: [{ type: 'text', text: answer }], idempotencyKey: `${run}:message-tool:fingerprint:mcp-request`,
      ...(options.descriptor ? { openclawDeliveryMirror: { kind: 'message-tool-source-reply', final: options.final ?? true } } : {}),
      __openclaw: { id: `${tag}mirror`, runId: run, recordTimestampMs: t + 45, transcriptPosition: { source: 'fixture-source', rawSeq: seq }, seq } },
    { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason: 'end_turn', timestamp: t + 2_311,
      content: [{ type: 'text', text: recap }],
      __openclaw: { id: `${tag}native-end`, importedFrom: 'claude-cli', cliSessionId, externalId: `${tag}native-end` } },
    { role: 'assistant', api: 'cli', provider: 'anthropic', model: 'claude-fixture', stopReason: 'stop', timestamp: t + 2_628,
      content: [{ type: 'text', text: answer }],
      __openclaw: { id: `${tag}result`, runId: run, recordTimestampMs: t + 2_631, transcriptPosition: { source: 'fixture-source', rawSeq: seq + 1 }, seq: seq + 1 } },
  ];
}
const project = (raw: unknown[] = turn()) => messagesFromPayload({ sessionKey, sessionId, messages: raw });
const conversation = (rows: WorkspaceMessage[]) => projectTranscriptDisplayGroups(rows)
  .filter(row => row.role === 'assistant' || row.role === 'narration' || row.role === 'run').map(row => `${row.role}:${row.role === 'run' ? 'footer' : row.text}`);
const rendered = (rows: WorkspaceMessage[]) => [...new Map(buildVisibleTranscriptRenderRows(projectTranscriptDisplayGroups(rows), new Set())
  .filter(row => row.message.role === 'assistant' || row.message.role === 'narration').map(row => [row.message.id, `${row.message.role}:${row.message.text}`])).values()];
const restore = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));
const demoted = [`assistant:${answer}`, `narration:${recap}`];
function receive(rows: WorkspaceMessage[], event: string, payload: Record<string, unknown>) {
  const projected = projectRegisteredGatewayEvent({ event, payload: { sessionKey, runId, ...payload } }, [{ sessionKey, path: '', agentRuntime: 'claude-cli' }]);
  expect(projected).not.toBeNull();
  const buffer = new LiveMessagePublicationBuffer(); buffer.enqueue(projected!.message);
  flushBufferedLiveMessages(buffer, (_key, action) => { rows = action(rows); });
  return rows;
}

describe('Claude end_turn text after a final message-tool send', () => {
  it.each([false, true])('presents the undelivered native recap as narration, descriptor %s, without changing stored history', descriptor => {
    const rows = project(turn({ descriptor }));
    const snapshot = JSON.stringify(rows);
    expect(conversation(rows)).toEqual(demoted);
    expect(rendered(rows)).toEqual(demoted);
    const shown = projectTranscriptDisplayGroups(rows).find(row => row.text === recap)!;
    const stored = rows.find(row => row.text === recap)!;
    expect(shown).toEqual({ ...stored, role: 'narration' });
    expect(stored).toMatchObject({ role: 'assistant', cliEndTurn: true, cliProvenance: { kind: 'claude-native', sessionId: cliSessionId } });
    expect(JSON.stringify(rows)).toBe(snapshot);
    const restored = restore(rows);
    expect(restored.find(row => row.text === recap)).toMatchObject({ role: 'assistant', cliEndTurn: true });
    expect(conversation(restored)).toEqual(demoted);
  });

  it.each([1, 2, 3])('demotes only once every proof row is loaded across a page cut at %i, through older, latest and cache', cut => {
    const raw = turn(); const before = project(raw.slice(0, cut)); const after = project(raw.slice(cut));
    for (const merged of [olderHistoryWindow(before, after, sessionKey), latestHistoryWindow(after, before, sessionKey),
      latestHistoryWindow(restore(after), restore(before), sessionKey)]) {
      expect(rendered(merged)).toEqual(demoted);
      expect(rendered(restore(merged))).toEqual(demoted);
      expect(rendered(latestHistoryWindow(project(), merged, sessionKey))).toEqual(demoted);
    }
    if (cut <= 3) expect(conversation(before).filter(row => row.includes(recap))).toEqual(cut === 3 ? [`assistant:${recap}`] : []);
  });

  it.each(['history-first', 'live-first', 'cache-first'] as const)('keeps answer, narration and footer order through %s, late final, lifecycle end and refresh', mode => {
    let rows: WorkspaceMessage[] = mode === 'history-first' ? latestHistoryWindow(project(), [], sessionKey) : mode === 'cache-first' ? restore(project()) : [];
    rows = receive(rows, 'chat', { state: 'final', message: { content: answer, timestamp: at + 2_628 } });
    rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(rendered(rows)).toEqual(demoted);
    rows = receive(rows, 'agent', { stream: 'lifecycle', ts: at + 2_700, data: { phase: 'end' } });
    expect(conversation(rows)).toEqual([...demoted, 'run:footer']);
    rows = restore(rows);
    for (let refresh = 0; refresh < 3; refresh++) rows = latestHistoryWindow(project(), rows, sessionKey);
    expect(conversation(rows)).toEqual([...demoted, 'run:footer']);
  });

  it('demotes each run’s own recap when distinct runs repeat the same reply', () => {
    const second = turn({ run: 'recap-second-run', offset: 60_000, seq: 240 });
    const user = { role: 'user', content: [{ type: 'text', text: 'Again, please.' }], timestamp: at + 30_000, idempotencyKey: 'recap-second-run:user',
      __openclaw: { id: 'second-prompt', runId: 'recap-second-run', transcriptPosition: { source: 'fixture-source', rawSeq: 239 } } };
    expect(conversation(project([...turn(), user, ...second]))).toEqual([...demoted, ...demoted]);
  });

  it('without any result row, demotes only once a later run’s prompt closes the turn', () => {
    const next = { role: 'user', content: [{ type: 'text', text: 'Next task.' }], timestamp: at + 600_000, idempotencyKey: 'recap-next-run:user',
      __openclaw: { id: 'next-prompt', transcriptPosition: { source: 'fixture-source', rawSeq: 234 } } };
    expect(conversation(project(turn().slice(0, 3)))).toEqual([`assistant:${answer}`, `assistant:${recap}`]);
    expect(conversation(project([...turn().slice(0, 3), next]))).toEqual(demoted);
  });

  type Change = (raw: Raw[]) => unknown[];
  const end = (raw: Raw[], patch: (row: Raw) => Raw) => raw.map((row, index) => index === 2 ? patch(row) : row);
  const refusals: Array<[string, Change]> = [
    ['missing result and no closing boundary', raw => raw.slice(0, 3)],
    ['missing mirror', raw => [raw[0], raw[2], raw[3]]],
    ['missing native send', raw => raw.slice(1)],
    ['two sends of the reply', raw => [{ ...raw[0]!, timestamp: at - 5, __openclaw: { ...raw[0]!.__openclaw, id: 'native-send-2', externalId: 'native-send-2' } }, ...raw]],
    ['only an earlier turn’s send', raw => [{ ...raw[0]!, timestamp: at - 10_000 },
      { role: 'user', content: 'Next task.', timestamp: at - 5_000, __openclaw: { id: 'next-prompt' } }, ...raw.slice(1)]],
    ['a progress send', () => turn({ final: false })],
    ['a progress descriptor', () => turn({ final: false, descriptor: true })],
    ['an intervening prompt', raw => [...raw.slice(0, 2), { role: 'user', content: 'Wait.', timestamp: at + 1_000, __openclaw: { id: 'prompt' } }, ...raw.slice(2)]],
    ['an intervening boundary', raw => [...raw.slice(0, 2), { role: 'assistant', content: 'Pre-compaction memory flush.', timestamp: at + 1_000, __openclaw: { id: 'flush' } }, ...raw.slice(2)]],
    ['two end_turn candidates', raw => [...raw.slice(0, 3), { ...raw[2]!, timestamp: at + 2_400, content: [{ type: 'text', text: 'Another note.' }], __openclaw: { ...raw[2]!.__openclaw, id: 'native-end-2', externalId: 'native-end-2' } }, raw[3]]],
    ['an owned run', raw => end(raw, row => ({ ...row, __openclaw: { ...row.__openclaw, runId } }))],
    ['an owned position', raw => end(raw, row => ({ ...row, __openclaw: { ...row.__openclaw, transcriptPosition: { source: 'fixture-native-source', rawSeq: 1 } } }))],
    ['a different native session', raw => end(raw, row => ({ ...row, __openclaw: { ...row.__openclaw, cliSessionId: '77777777-7777-4777-8777-777777777777' } }))],
    ['a tool-use step', raw => end(raw, row => ({ ...row, stopReason: 'tool_use' }))],
    ['a time outside the window', raw => end(raw, row => ({ ...row, timestamp: at + 2_700 }))],
    ['a time before the mirror', raw => end(raw, row => ({ ...row, timestamp: at + 10 }))],
    ['a missing time', raw => end(raw, ({ timestamp: _, ...row }) => row as Raw)],
    ['recap media', raw => end(raw, row => ({ ...row, content: [...row.content, { type: 'image', url: 'https://example.invalid/x.png', mimeType: 'image/png' }] }))],
    ['delivered media', raw => raw.map((row, index) => index === 1 ? { ...row, content: [...row.content, { type: 'image', url: 'https://example.invalid/x.png', mimeType: 'image/png' }] } : row)],
    ['an error stop', raw => end(raw, row => ({ ...row, role: 'error' }))],
    ['the delivered text itself', raw => end(raw, row => ({ ...row, content: [{ type: 'text', text: answer }] }))],
  ];
  // Fallback means every displayed row keeps the role it was stored with.
  const storedRoles = (rows: WorkspaceMessage[]) => {
    const roles = new Map(rows.map(row => [row.id, row.role]));
    const shown = projectTranscriptDisplayGroups(rows).filter(row => roles.has(row.id));
    expect(shown.some(row => row.cliEndTurn)).toBe(rows.some(row => row.cliEndTurn));
    return shown.map(row => [row.id, row.role]).filter(([id, role]) => roles.get(id!) !== role);
  };
  it.each(refusals)('keeps the native reply unchanged with %s', (_name, change) => {
    expect(storedRoles(project(change(turn())))).toEqual([]);
  });

  it.each<[string, (rows: WorkspaceMessage[]) => WorkspaceMessage[]]>([
    ['live copy', rows => rows.map(row => row.text === recap ? { ...row, source: 'live' as const } : row)],
    ['recovery', rows => rows.map(row => row.text === recap ? { ...row, recovery: { sourceMessageId: row.id, state: 'available' as const } } : row)],
    ['streaming state', rows => rows.map(row => row.text === recap ? { ...row, state: 'streaming' as const } : row)],
    ['unknown generation', rows => rows.map(row => { if (row.text !== recap) return row; const { transcriptSessionId: _, ...rest } = row; return rest; })],
    ['different concrete generation', rows => rows.map(row => row.text === recap ? { ...row, transcriptSessionId: '88888888-8888-4888-8888-888888888888' } : row)],
    ['different stable session', rows => rows.map(row => row.text === recap ? { ...row, sessionKey: 'agent:main:other' } : row)],
    ['unscoped optimistic prompt', rows => rows.flatMap(row => row.text === recap
      ? [{ id: 'local-prompt', role: 'user' as const, text: 'Wait.', source: 'local' as const, timestamp: String(at + 1_000) }, row] : [row])],
  ])('keeps the native reply unchanged for a %s', (_name, change) => {
    const rows = change(project());
    expect(storedRoles(rows)).toEqual([]);
    expect(conversation(rows)).toContain(`assistant:${recap}`);
  });

  it('leaves an ordinary Claude end_turn reply without a message-tool send unchanged', () => {
    const raw = turn();
    expect(conversation(project([raw[2]!]))).toEqual([`assistant:${recap}`]);
    expect(conversation(project([raw[2]!, raw[3]!]))).toEqual([`assistant:${recap}`, `assistant:${answer}`]);
  });

  it('preserves Codex commentary and replies beside a demoted Claude recap', () => {
    const codexRun = 'codex-fixture-run';
    const codex = [
      { role: 'assistant', content: 'Checking the repository first.', timestamp: at + 90_000, openclawStreamFallback: { source: 'segment', itemId: 'codex-item-1' },
        __openclaw: { id: 'codex-commentary', runId: codexRun, transcriptPosition: { source: 'fixture-source', rawSeq: 300 } } },
      { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', model: 'delivery-mirror', stopReason: 'stop', timestamp: at + 90_100,
        content: [{ type: 'text', text: 'Codex sent this.' }], idempotencyKey: `${codexRun}:message-tool:fingerprint:mcp`,
        __openclaw: { id: 'codex-mirror', runId: codexRun, transcriptPosition: { source: 'fixture-source', rawSeq: 301 } } },
      { role: 'assistant', content: 'Codex wrote this after sending.', timestamp: at + 90_200, stopReason: 'stop',
        __openclaw: { id: 'codex-final', runId: codexRun, transcriptPosition: { source: 'fixture-source', rawSeq: 302 } } },
      { role: 'assistant', api: 'cli', provider: 'openai', stopReason: 'stop', timestamp: at + 90_300, content: [{ type: 'text', text: 'Codex sent this.' }],
        __openclaw: { id: 'codex-result', runId: codexRun, transcriptPosition: { source: 'fixture-source', rawSeq: 303 } } },
    ];
    const alone = conversation(project(codex));
    expect(alone).toEqual(['narration:Checking the repository first.', 'assistant:Codex sent this.', 'assistant:Codex wrote this after sending.']);
    expect(conversation(project([...turn(), ...codex]))).toEqual([...demoted, ...alone]);
  });
});

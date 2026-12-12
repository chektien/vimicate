import { describe, expect, it } from 'vitest';
import { latestHistoryWindow } from '../gateway/historyWindow';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { answer, at, changedRoles, lifecycle, meta, nextRun, otherGeneration, project, recap, receive, replaceAt, replies, restore, runId, sessionKey, turn, withoutNext, type Raw } from './claudePostSendRecapFixture';

const wakeRun = 'wake-run', woken = 'A woken reply about the nightly check.';
const seq = (rawSeq: number, source = 'fixture-source') => ({ transcriptPosition: { source, rawSeq }, seq: rawSeq });
const after = (row: Raw) => meta({ ...row, timestamp: at + 37_924_500 }, seq(240));
const shifted = (raw: Raw[], rawSeq = 240) => raw.map(row => row.__openclaw.id === 'next-prompt' ? meta(row, seq(rawSeq)) : row);
const prompt = (id: string, time: number) => ({ role: 'user', content: 'One more thing.', timestamp: time, __openclaw: { id } });
const result = (text: string, run = runId) => ({ role: 'assistant', api: 'cli', provider: 'anthropic', stopReason: 'stop', timestamp: at + 2_628,
  content: [{ type: 'text', text }], __openclaw: { id: `result-${run}`, runId: run, ...seq(239) } });
// A cron wake 60 s after the send, as a positioned internal input of its own
// run, and its own end_turn reply at 75 s. Run R wrote no end_turn text.
// Exec-completion and inter-session inputs project to run-less tool rows.
const cron = { kind: 'internal_system', sourceTool: 'cron' };
const wake = (input: Record<string, unknown> = { runId: wakeRun }, provenance: Record<string, unknown> = cron) => [
  { role: 'user', provenance, content: 'Run the nightly check.', timestamp: at + 60_000,
    idempotencyKey: `${wakeRun}:user`, __openclaw: { id: 'wake-input', ...input, ...seq(239) } },
  { ...turn()[3]!, timestamp: at + 75_000, content: [{ type: 'text', text: woken }], __openclaw: { ...turn()[3]!.__openclaw, id: 'wake-end', externalId: 'wake-end' } },
];
const withoutRecap = () => turn().filter(row => row.__openclaw.id !== 'native-end');
// A steer for R that also carries a run and key of its own (own run X, key
// `X:user`, target R). Its own run matches its key, but it is still input to R.
const steerRun = '8e3de3b0-steer-run';
const ownRunSteer = () => replaceAt(turn(), 4, row => ({ ...row, idempotencyKey: `${steerRun}:user`,
  __openclaw: { id: 'next-prompt', runId: steerRun, steerTargetRunId: runId, ...seq(239) } }));

// An earlier-positioned steer for R, stamped after a later prompt (a skewed
// clock). Position, not load order or time, decides which prompt is next.
const lateSteer = () => {
  const rows = project([...shifted(turn(), 240), { ...turn()[4]!, idempotencyKey: '8e3de3b0-steer:user', timestamp: at + 37_925_000,
    __openclaw: { id: 'steer', steerTargetRunId: runId, ...seq(239) } }]);
  return [...rows.filter(row => row.id !== 'steer'), rows.find(row => row.id === 'steer')!];
};
const raw: Array<[string, string, () => unknown[], string?]> = [
  ['conflicting deliveries', 'a result row of other text in the window', () => [...turn().slice(0, 4), result('Something else entirely.'), meta(turn()[4]!, seq(240))]],
  ['conflicting deliveries', 'a result row of other text after the closing prompt', () => [...turn(), after(result('Something else entirely.'))]],
  ['conflicting deliveries', 'a second mirror in the window', () => shifted([...turn().slice(0, 3), { ...turn()[2]!, timestamp: at + 60, idempotencyKey: `${runId}:message-tool:other`,
    __openclaw: { ...turn()[2]!.__openclaw, id: 'mirror-2', ...seq(239) } }, ...turn().slice(3)])],
  ['conflicting deliveries', 'a second mirror after the closing prompt', () => [...turn(), after({ ...turn()[2]!, idempotencyKey: `${runId}:message-tool:other`, __openclaw: { ...turn()[2]!.__openclaw, id: 'mirror-2' } })]],
  ['conflicting deliveries', 'a delivery of the run under another display source', () => [meta({ ...result('Earlier text.'), timestamp: at - 30_000 }, seq(10, 'other-source')), ...turn()]],
  ['conflicting deliveries', 'a saved CLI aggregate of the run', () => [...turn(), after({ role: 'assistant', api: 'cli', provider: 'claude-cli', stopReason: 'stop', idempotencyKey: `cli-assistant:${runId}`,
    content: [{ type: 'text', text: 'Aggregate text.' }], __openclaw: { id: 'aggregate' } })]],
  ['conflicting deliveries', 'a mirror key of the run with an unrecognised descriptor', () => [...turn(), after({ ...turn()[2]!, idempotencyKey: `${runId}:message-tool:other`,
    openclawDeliveryMirror: { kind: 'unknown' }, __openclaw: { ...turn()[2]!.__openclaw, id: 'mirror-2' } })]],
  ['unproved sends', 'a progress send', () => turn({ final: false })],
  ['unproved sends', 'an omitted final argument', () => turn({ final: null })],
  ['unproved sends', 'a progress descriptor', () => turn({ final: false, descriptor: true })],
  ['unproved sends', 'a final descriptor before its receipt proof', () => turn({ descriptor: true })],
  ['unproved sends', 'no native send on the page', () => turn().filter(row => row.__openclaw.id !== 'native-send')],
  ['unproved sends', 'a send of other text', () => replaceAt(turn(), 1, row => ({ ...row, content: [{ type: 'toolcall', id: 'toolu', name: 'mcp__openclaw__message', arguments: { action: 'send', final: true, message: 'Other.' } }] }))],
  ['owned or non-Claude recaps', 'a recap with a run', () => replaceAt(turn(), 3, row => meta(row, { runId }))],
  ['owned or non-Claude recaps', 'a recap with a position', () => replaceAt(turn(), 3, row => meta(row, { transcriptPosition: { source: 'fixture-native-source', rawSeq: 1 } }))],
  ['owned or non-Claude recaps', 'a Codex reply', () => replaceAt(turn(), 3, () => ({ role: 'assistant', content: recap, stopReason: 'stop', timestamp: at + 2_311, __openclaw: { id: 'codex-final' } }))],
  ['owned or non-Claude recaps', 'recap media', () => replaceAt(turn(), 3, row => ({ ...row, content: [{ type: 'text', text: recap }, { type: 'image', url: 'https://example.invalid/x.png', mimeType: 'image/png' }] }))],
  ['owned or non-Claude recaps', 'delivered media', () => replaceAt(turn(), 2, row => ({ ...row, content: [{ type: 'text', text: answer }, { type: 'image', url: 'https://example.invalid/x.png', mimeType: 'image/png' }] }))],
  ['owned or non-Claude recaps', 'a tool-use step', () => replaceAt(turn(), 3, row => ({ ...row, stopReason: 'tool_use' }))],
  ['intervening rows or scope', 'an unpositioned prompt in the window', () => [...turn().slice(0, 3), prompt('wait', at + 1_000), ...turn().slice(3)]],
  ['intervening rows or scope', 'a boundary in the window', () => [...turn().slice(0, 3), { role: 'assistant', content: 'Pre-compaction memory flush.', timestamp: at + 1_000, __openclaw: { id: 'flush' } }, ...turn().slice(3)]],
  ['intervening rows or scope', 'a later prompt-less end_turn before the boundary', () => [...turn().slice(0, 4), { ...turn()[3]!, timestamp: at + 20_000_000, content: [{ type: 'text', text: 'A woken reply.' }],
    __openclaw: { ...turn()[3]!.__openclaw, id: 'native-end-2', externalId: 'native-end-2' } }, turn()[4]!]],
  ['intervening rows or scope', 'a wake’s reply after a send with no recap', () => shifted([...withoutRecap().slice(0, 3), ...wake(), withoutRecap()[3]!]), woken],
  ['intervening rows or scope', 'a wake’s reply with its own result row', () => shifted([...withoutRecap().slice(0, 3), ...wake(), meta({ ...result(woken, wakeRun), timestamp: at + 75_100 }, seq(240)), withoutRecap()[3]!], 241), woken],
  ['intervening rows or scope', 'a wake input with no run of its own', () => shifted([...withoutRecap().slice(0, 3), ...wake({}), withoutRecap()[3]!]), woken],
  ['intervening rows or scope', 'an exec-completion wake input with no run', () => shifted([...withoutRecap().slice(0, 3),
    ...wake({}, { kind: 'internal_system', sourceTool: 'exec' }), withoutRecap()[3]!]), woken],
  ['intervening rows or scope', 'an inter-session wake input (positioned <run>:user key, no run)', () => shifted([...withoutRecap().slice(0, 3),
    ...wake({}, { kind: 'inter_session', sourceSessionKey: 'agent:main:other', sourceTool: 'sessions_send' }), withoutRecap()[3]!]), woken],
  ['intervening rows or scope', 'another CLI session', () => replaceAt(turn(), 3, row => meta(row, { cliSessionId: '56565656-5656-4656-8656-565656565656' }))],
  ['intervening rows or scope', 'a recap more than 300 s after the mirror', () => turn({ recapAt: at + 42 + 300_001 })],
  ['intervening rows or scope', 'a send older than 300 s', () => [replaceAt(turn(), 0, row => ({ ...row, timestamp: at - 400_000 }))[0]!, { ...turn()[1]!, timestamp: at - 300_000 }, ...turn().slice(2)]],
  ['intervening rows or scope', 'a send before a compaction boundary', () => [...turn().slice(0, 2), { role: 'assistant', content: 'Pre-compaction memory flush.', timestamp: at + 10, __openclaw: { id: 'flush' } }, ...turn().slice(2)]],
  ['intervening rows or scope', 'a send before the last prompt', () => [...turn().slice(0, 2), prompt('between', at + 10), ...turn().slice(2)]],
  ['incomplete or unresolved runs', 'no boundary loaded', () => turn({ next: false })],
  ['incomplete or unresolved runs', 'a live-shape steer for the run (key of its own, target run R)', () => replaceAt(turn(), 4, row => ({ ...row, idempotencyKey: '8e3de3b0-steer:user',
    __openclaw: { id: 'next-prompt', steerTargetRunId: runId, ...seq(239) } }))],
  ['incomplete or unresolved runs', 'a steer for the run carrying its own run and key (own run X, key X:user, target R)', ownRunSteer],
  ['incomplete or unresolved runs', 'a prompt with no key', () => replaceAt(turn(), 4, ({ idempotencyKey: _, ...row }) => row as Raw)],
  ['incomplete or unresolved runs', 'a later prompt of the same run', () => replaceAt(turn().slice(1), 3, row => ({ ...row, idempotencyKey: `${runId}:user` }))],
  ['incomplete or unresolved runs', 'a prompt under another display source', () => replaceAt(turn(), 4, row => meta(row, seq(239, 'other-source')))],
  ['incomplete or unresolved runs', 'a prompt whose key is not a run’s user key', () => replaceAt(turn(), 4, row => ({ ...row, idempotencyKey: `${nextRun}:steer` }))],
  ['incomplete or unresolved runs', 'a later wake input and no prompt', () => [...turn({ next: false }), wake()[0]!]],
  ['incomplete or unresolved runs', 'a prompt whose own run differs from its key', () => replaceAt(turn(), 4, row => meta(row, { runId: 'third-run' }))],
];
it.each(raw)('keeps the native reply unchanged (%s): %s', (_class, _name, rows, reply = recap) => {
  const projected = project(rows());
  expect(changedRoles(projected)).toEqual([]);
  expect(replies(projected).some(row => row.endsWith(`:${reply}`))).toBe(true);
});

it('carries a steer target beside its own run, through projection and cache restore', () => {
  const steer = project(ownRunSteer()).find(row => row.id === 'next-prompt')!;
  expect([steer.runId, steer.idempotencyKey, steer.steerTargetRunId]).toEqual([steerRun, `${steerRun}:user`, runId]);
  const restored = restore(project(ownRunSteer()));
  expect(restored.find(row => row.id === 'next-prompt')?.steerTargetRunId).toBe(runId);
  expect(changedRoles(restored)).toEqual([]);
  // Only a user row carries it, and the live-shape steer keeps its run fallback.
  expect(project(replaceAt(turn(), 3, row => meta(row, { steerTargetRunId: runId }))).some(row => row.steerTargetRunId)).toBe(false);
  const live = project(replaceAt(turn(), 4, row => ({ ...row, idempotencyKey: '8e3de3b0-steer:user',
    __openclaw: { id: 'next-prompt', steerTargetRunId: runId, ...seq(239) } }))).find(row => row.id === 'next-prompt')!;
  expect([live.runId, live.steerTargetRunId]).toEqual([runId, runId]);
});

// A patch may clear an optional field, which the fixture then leaves undefined.
type Patch = { [K in keyof WorkspaceMessage]?: WorkspaceMessage[K] | undefined };
const edit = (id: string, patch: Patch) => (rows: WorkspaceMessage[]) => rows.map(row => row.id === id ? { ...row, ...patch } as WorkspaceMessage : row);
const insert = (row: Patch) => (rows: WorkspaceMessage[]) => {
  const index = rows.findIndex(candidate => candidate.text === recap);
  return [...rows.slice(0, index), { id: 'inserted', text: 'Inserted.', sessionKey, source: 'history', timestamp: String(at + 1_000), ...row } as WorkspaceMessage, ...rows.slice(index)];
};
const recapId = (rows: WorkspaceMessage[]) => rows.find(row => row.text === recap)!.id;
const sendId = (rows: WorkspaceMessage[]) => rows.find(row => row.tool?.messageSend)!.id;
const ended = (rows: WorkspaceMessage[]) => receive(rows, lifecycle('end', at + 2_700));
const footer = (patch: Patch) => (rows: WorkspaceMessage[]) => edit(`live-run-${runId}`, patch)(ended(withoutNext(rows)));
const rows: Array<[string, (rows: WorkspaceMessage[]) => WorkspaceMessage[]]> = [
  ['recap of another generation', rows => edit(recapId(rows), { transcriptSessionId: otherGeneration })(rows)],
  ['recap that did not end its turn', rows => edit(recapId(rows), { cliEndTurn: undefined })(rows)],
  ['recap whose id is not its native identity', rows => rows.map(row => row.text === recap ? { ...row, id: 'recap-alias' } : row)],
  ['recap with no thread', rows => edit(recapId(rows), { sessionKey: undefined })(rows)],
  ['send of another generation', rows => edit(sendId(rows), { transcriptSessionId: otherGeneration })(rows)],
  ['send carried by a non-tool row', rows => edit(sendId(rows), { role: 'narration' })(rows)],
  ['send that is not history', rows => edit(sendId(rows), { source: 'live' })(rows)],
  ['send of another thread', rows => edit(sendId(rows), { sessionKey: 'agent:main:other' })(rows)],
  ['send whose final is false', rows => rows.map(row => row.tool?.messageSend ? { ...row, tool: { ...row.tool, messageSend: { text: answer, final: false, explicitFinal: true as const } } } : row)],
  ['mirror whose key is not the run’s', edit('mirror', { idempotencyKey: 'elsewhere:message-tool:x' })],
  ['stray message-tool key in the window', insert({ role: 'narration', idempotencyKey: 'other-run:message-tool:x' })],
  ['stray delivery in the window', insert({ role: 'narration', deliveryProvenance: { kind: 'cli-result', runId: 'other-run' } })],
  ['row of another run in the window', insert({ role: 'tool', runId: wakeRun })],
  ['footer of no run in the window', insert({ role: 'run', state: 'complete' })],
  ['history footer of no run and another recap in the window', insert({ id: 'history-run-other', role: 'run', state: 'complete' })],
  ['failure notice in the window', insert({ role: 'error' })],
  ['untimed prompt loaded inside the window', insert({ role: 'user', timestamp: undefined })],
  ['closing prompt stamped before the mirror', edit('next-prompt', { timestamp: String(at) })],
  ['steer for the run positioned before a later prompt but loaded after it', lateSteer],
  ['next prompt that is not history', edit('next-prompt', { source: 'live' })],
  ['next prompt of no thread', edit('next-prompt', { sessionKey: undefined })],
  ['next prompt of another generation', edit('next-prompt', { transcriptSessionId: otherGeneration })],
  ['queued next prompt', edit('next-prompt', { inputQueueState: 'queued' })],
  ['next prompt pending input', edit('next-prompt', { inputPendingId: 'next-prompt' })],
  ['next prompt received for another run', edit('next-prompt', { inputReceiptRunId: nextRun })],
  ['history footer of the run synthesized from the recap itself', rows => {
    const merged = latestHistoryWindow(withoutNext(rows), [], sessionKey);
    expect(merged.find(row => row.id === 'history-run-native-end')).toMatchObject({ role: 'run', state: 'complete' });
    return edit('history-run-native-end', { runId })(merged);
  }],
  ['live footer that is not complete', footer({ state: undefined })],
  ['live footer of another generation', footer({ transcriptSessionId: otherGeneration })],
  ['live footer id on a non-footer row', footer({ role: 'tool' })],
  ['live footer id of another run', footer({ runId: nextRun })],
  ['live footer of another thread', footer({ sessionKey: 'agent:main:other' })],
  ['still-active run with no later prompt', rows => receive(withoutNext(rows), lifecycle('start', at - 19_000))],
  ['still-active run with a later prompt', rows => receive(rows, lifecycle('start', at - 19_000))],
  ['aborted run with no later prompt', rows => receive(ended(withoutNext(rows)), { stream: 'error', ts: at + 2_650, data: { reason: 'CLI run aborted' } })],
  ['aborted run with a later prompt', rows => receive(ended(rows), { stream: 'error', ts: at + 2_650, data: { reason: 'CLI run aborted' } })],
  ['failed run with a later prompt', rows => receive(rows, lifecycle('error', at + 2_700, { error: 'CLI run failed' }))],
  ['failure notice of the run', rows => [...rows, { id: 'run-error', role: 'error', text: 'Run failed.', runId, sessionKey, source: 'history' }]],
  ['failed step of the run', rows => [...rows, { id: 'run-step', role: 'tool', text: 'Step failed.', state: 'error', runId, sessionKey, source: 'history' }]],
  ['run failure before reply', rows => [...rows, { id: 'run-failure', role: 'tool', text: 'No reply.', runFailure: 'before-reply', runId, sessionKey, source: 'history' }]],
];
it.each(rows)('keeps the native reply unchanged for a %s', (_name, change) => {
  const changed = change(project());
  expect(replies(changed)).toContain(`assistant:${recap}`);
  expect(replies(changed)).not.toContain(`narration:${recap}`);
});

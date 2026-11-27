import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from './historyMessageProjection';
import { completePendingInputSnapshot, pendingInputCustodyCandidates, reconcileCompletePendingInputSnapshot } from '../gateway/pendingInputSnapshot';
import { mergeLatestHistory } from '../gateway/historyPagination';

// OpenClaw 2026.11.7 stages its restart resume as a durable input before the turn starts, so it is readable as
// pending custody and, once committed, as history. Both carry the same explicit provenance.
const sessionKey = 'agent:main:resume';
const sessionId = '00000000-0000-4000-8000-000000000117';
const foreign = '00000000-0000-4000-8000-000000000118';
const resume = 'Synthetic resume instruction.';
const restart = { kind: 'internal_system', sourceTool: 'restart' };
const HIDDEN = [restart, { ...restart, runId: 'prior' }, { kind: 'inter_session', sourceTool: 'subagent_announce' },
  { kind: 'inter_session', sourceTool: 'subagent_settle' }, { kind: 'inter_session', sourceTool: 'sessions_send', sourceRole: 'subagent' }];
const SHOWN = [undefined, null, 'internal_system', [], {}, { kind: 'external_user' }, { sourceTool: 'restart' }, { kind: 'external_user', sourceTool: 'restart' },
  { kind: 'external_user', sourceChannel: 'voice', sourceTool: 'gateway.voice.transcript' },
  { kind: 'internal_system' }, { kind: 'internal_system', sourceTool: 'cron', jobId: 'job', runId: 'run', sourceSessionKey: 'agent:main:cron' },
  { kind: 'internal_system', sourceTool: 'plugin-command-schedule' }, { kind: 'internal_system', sourceTool: 'session_goal_resume' },
  { kind: 'internal_system', sourceTool: 'Restart' }, { kind: 'internal_system', sourceTool: 'subagent_settle' },
  { kind: 'inter_session' }, { kind: 'inter_session', sourceTool: 'restart' }, { kind: 'inter_session', sourceTool: 'sessions_send', sourceSessionKey: 'agent:main:other' }];
type Wire = Record<string, unknown>;
const item = (id: string, provenance?: unknown, content = resume, patch: Wire = {}, message: Wire = {}): Wire => ({ id, runId: `run-${id}`, state: 'queued', acceptedAt: 1_000,
  message: { role: 'user', content, ...(provenance === undefined ? {} : { provenance }), __openclaw: { id: `pending-input:${id}` }, ...message }, ...patch });
const payload = (items: unknown[], messages: unknown[] = []) => ({ sessionKey, sessionId, messages, pendingInputs: { items, total: items.length } });
const snapshot = (page: ReturnType<typeof payload>) => completePendingInputSnapshot(page, messagesFromPayload(page), sessionKey);

describe('OpenClaw input waiting to start', () => {
  it.each(HIDDEN)('draws no prompt for its own restart or coordination input %o', provenance => {
    expect(messagesFromPayload(payload([item('internal', provenance)]))).toEqual([]);
  });

  it('draws every other queued input, whatever it says and however it is attributed', () => {
    const rows = messagesFromPayload(payload(SHOWN.map((provenance, index) => item(`shown-${index}`, provenance))));
    expect(rows.map(row => [row.id, row.role, row.text])).toEqual(SHOWN.map((_, index) => [`pending-input:shown-${index}`, 'user', resume]));
  });

  it('draws a steer and another client\'s prompt beside it', () => {
    const steer = item('steer', { kind: 'external_user' }, 'steer', {}, { __openclaw: { id: 'pending-input:steer', steerTargetRunId: 'run' } });
    expect(messagesFromPayload(payload([item('internal', restart), steer, item('other', { kind: 'external_user' }, 'other client')])).map(row => row.text)).toEqual(['steer', 'other client']);
  });

  it('still counts as custody in a complete snapshot', () => {
    expect(snapshot(payload([item('internal', restart), item('typed', undefined, 'typed')]))).toEqual({ sessionKey, transcriptSessionId: sessionId, rowIDs: ['pending-input:internal', 'pending-input:typed'] });
    expect(snapshot(payload([item('internal', restart)]))?.rowIDs).toEqual(['pending-input:internal']);
    expect(snapshot(payload([]))?.rowIDs).toEqual([]);
  });
});

describe('a malformed or foreign tagged input', () => {
  const native = (extra: Wire) => ({ __openclaw: { id: 'pending-input:bad', ...extra } });
  const bad: Array<[string, Wire]> = [
    ['no id', item('', restart)], ['a numeric id', item('bad', restart, resume, { id: 7 })], ['an oversized id', item('x'.repeat(513), restart)],
    ['a settled state', item('bad', restart, resume, { state: 'interrupted' })], ['no state', item('bad', restart, resume, { state: undefined })],
    ['another generation', item('bad', restart, resume, { sessionId: foreign })], ['another route', item('bad', restart, resume, { sessionKey: 'agent:main:other' })],
    ['a message of another generation', item('bad', restart, resume, {}, { sessionId: foreign })], ['a native record of another generation', item('bad', restart, resume, {}, native({ sessionId: foreign }))],
    ['a contradictory queue flag', item('bad', restart, resume, { queued: false })], ['no run', item('bad', restart, resume, { runId: '' })], ['no acceptance time', item('bad', restart, resume, { acceptedAt: 'later' })],
    ['another role', item('bad', restart, resume, {}, { role: 'assistant' })], ['a submission key', item('bad', restart, resume, {}, { idempotencyKey: 'send:user' })],
    ['a committed place', item('bad', restart, resume, {}, native({ transcriptPosition: { source: 'sqlite', rawSeq: 4 } }))],
    ['a duplicate id', item('typed', restart)],
  ];

  it.each(bad)('with %s proves nothing, so another client\'s queued prompt stays', (_name, tagged) => {
    const published = messagesFromPayload(payload([item('typed', { kind: 'external_user' }, 'another client')]));
    const candidates = pendingInputCustodyCandidates(published, sessionKey);
    expect(candidates).toHaveLength(1);
    expect(snapshot(payload([tagged]))?.rowIDs ?? null).toEqual(_name === 'a duplicate id' ? ['pending-input:typed'] : null);
    const page = payload([item('typed', { kind: 'external_user' }, 'another client'), tagged]);
    expect(snapshot(page)).toBeNull();
    const alone = snapshot(payload([tagged]));
    const pending = alone ? { snapshot: alone, candidates } : undefined;
    expect(reconcileCompletePendingInputSnapshot(published, pending).map(row => row.text)).toEqual(['another client']);
    expect(mergeLatestHistory([], published, sessionKey, pending).map(row => row.text)).toEqual(['another client']);
  });
});

it('reads a committed restart resume as a notice and an identical typed prompt as the user', () => {
  const rows = messagesFromPayload(payload([], [
    { role: 'user', content: resume, timestamp: 2_000, provenance: restart, __openclaw: { id: 'resume' } },
    { role: 'user', content: resume, timestamp: 3_000, provenance: { kind: 'external_user' }, __openclaw: { id: 'typed' } },
    { role: 'user', content: resume, timestamp: 4_000, __openclaw: { id: 'legacy' } },
  ]));
  expect(rows.map(row => [row.id, row.role])).toEqual([['resume', 'system'], ['typed', 'user'], ['legacy', 'user']]);
});

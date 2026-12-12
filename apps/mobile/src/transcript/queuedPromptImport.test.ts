import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { latestHistoryWindow } from '../gateway/historyWindow';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// Field names and shapes copied from a live 2026.12 chat.history page (all
// text and identifiers synthetic). A prompt queued behind an active run is
// accepted at T, but its run takes it about fifteen minutes later. The host
// records it then, and the resumed Claude CLI session records its own copy a
// few seconds after that. OpenClaw's import merger matches within five minutes
// of T, so the CLI copy returns as a second, unlinked user row. The merger
// does link the CLI result: the `cli-assistant:<run>` aggregate carries
// `importedFrom`, `cliSessionId` and the `externalId` of the native final, and
// that native final row is absent from history.
const sessionKey = 'agent:main:fixture:queued-import';
const sessionId = '00000000-0000-4000-8000-000000000150';
const cliSessionId = '00000000-0000-4000-8000-000000000151';
const source = 'sqlite-fixture';
const T = 1796484590212;
const QUEUED_MS = 913_866;
const PROMPT = 'Synthetic queued prompt';

function nativeMeta(id: string) { return { id, importedFrom: 'claude-cli', cliSessionId, externalId: id }; }
function native(id: string, timestamp: number, content: unknown[], stopReason = 'tool_use') {
  return { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', model: 'claude-fixture', stopReason,
    content, timestamp, usage: { input: 1, output: 1 }, __openclaw: nativeMeta(id) };
}
const thinking = [{ type: 'thinking', thinking: '', signature: 'sig-fixture' }];
const text = (value: string) => [{ type: 'text', text: value }];
function ownerPrompt(run: string, accepted: number, recorded: number, rawSeq: number, content = PROMPT) {
  return { role: 'user', content, timestamp: accepted, idempotencyKey: `${run}:user`,
    provenance: { kind: 'external_user' },
    __openclaw: { senderIsOwner: true, senderId: 'gateway-owner', senderName: 'Fixture Owner',
      senderIdentity: { type: 'profile', id: 'gateway-owner' },
      transport: { clients: [{ id: 'openclaw-ios', mode: 'ui', displayName: 'Vimicate' }] },
      chatRequestIdentity: `sha-${run}`, chatSendDelivery: { deliver: false }, chatSendRuntime: { timeoutMs: 0 },
      id: `canonical-${run}`, idempotencyKey: `${run}:user`, recordTimestampMs: recorded,
      transcriptPosition: { source, rawSeq }, seq: rawSeq } };
}
function importedPrompt(id: string, timestamp: number, content = PROMPT, meta: Record<string, unknown> = {}) {
  return { role: 'user', content, timestamp, __openclaw: { ...nativeMeta(id), ...meta } };
}
type TurnOptions = { queuedMs?: number; importAfterMs?: number; stepAfterMs?: number; aggregateAfterMs?: number; withImport?: boolean; plainAggregate?: boolean; prompt?: string };
/** One queued-then-run turn: owner prompt, its CLI import, native steps and
 * the aggregate. `plainAggregate` is the unlinked older shape, where the
 * native final stays in history and the aggregate repeats every text step. */
function queuedTurn(run: string, accepted: number, rawSeq: number, options: TurnOptions = {}) {
  const recorded = accepted + (options.queuedMs ?? QUEUED_MS);
  const step = `Synthetic step ${run}.`, answer = `Synthetic answer ${run}.`;
  const link = options.plainAggregate ? {} : { importedFrom: 'claude-cli', cliSessionId, externalId: `native-final-${run}` };
  return [
    ownerPrompt(run, accepted, recorded, rawSeq, options.prompt),
    ...(options.withImport === false ? [] : [importedPrompt(`native-prompt-${run}`, recorded + (options.importAfterMs ?? 2665), options.prompt)]),
    native(`native-think-${run}`, recorded + (options.stepAfterMs ?? 8_284) - 5, thinking),
    native(`native-step-${run}`, recorded + (options.stepAfterMs ?? 8_284), text(step)),
    ...(options.plainAggregate ? [native(`native-final-${run}`, recorded + 20_000, text(answer), 'end_turn')] : []),
    aggregate(run, recorded + (options.aggregateAfterMs ?? 23_238), options.plainAggregate ? `${step}\n\n${answer}` : answer, rawSeq + 1, link),
  ];
}
function aggregate(run: string, timestamp: number, content: string, rawSeq: number, link: Record<string, unknown> = {}) {
  return { role: 'assistant', api: 'cli', provider: 'claude-cli', model: 'claude-fixture', stopReason: 'stop',
    content: text(content), timestamp, idempotencyKey: `cli-assistant:${run}`,
    __openclaw: { ...link, runId: run, id: `aggregate-${run}`, idempotencyKey: `cli-assistant:${run}`,
      recordTimestampMs: timestamp + 8, transcriptPosition: { source, rawSeq }, seq: rawSeq } };
}
const earlier = { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', stopReason: 'stop',
  content: text('Synthetic earlier completion'), timestamp: T - 60_000, idempotencyKey: 'earlier:completion',
  __openclaw: { id: 'earlier', idempotencyKey: 'earlier:completion', recordTimestampMs: T - 59_990, seq: 89, transcriptPosition: { source, rawSeq: 89 } } };

function parse(messages: unknown[]) { return messagesFromPayload({ sessionKey, sessionId, messages }); }
function restore(rows: WorkspaceMessage[]) { return parsedTranscriptCache(serializedTranscriptCache(rows)); }
/** Every visible conversation row, in order. */
function visible(rows: WorkspaceMessage[]) {
  return projectTranscriptDisplayGroups(rows)
    .filter(row => row.role === 'user' || row.role === 'assistant' || row.role === 'narration').map(row => row.id);
}
const turn = (run: string) => [`canonical-${run}`, `native-step-${run}`, `aggregate-${run}`];

describe('queued Claude prompt recorded again by its resumed CLI session', () => {
  it('renders the prompt and the reply once, across refresh and cache restore', () => {
    const wire = () => [earlier, ...queuedTurn('run-1', T, 90)];
    const expected = ['earlier', ...turn('run-1')];
    expect(visible(parse(wire()))).toEqual(expected);
    expect(visible(restore(parse(wire())))).toEqual(expected);
    let retained = latestHistoryWindow(parse(wire()), [], sessionKey);
    for (let count = 0; count < 3; count++) {
      expect(visible(retained)).toEqual(expected);
      retained = restore(latestHistoryWindow(parse(wire()), retained, sessionKey));
    }
    // Display-only: both source rows stay in history and cache.
    expect(retained.map(row => row.id)).toContain('native-prompt-run-1');
  });

  it('folds an unlinked aggregate into its native steps however long the prompt was queued', () => {
    for (const queuedMs of [120_000, QUEUED_MS]) {
      expect(visible(parse([earlier, ...queuedTurn('run-1', T, 90, { queuedMs, plainAggregate: true })])))
        .toEqual(['earlier', 'canonical-run-1', 'native-step-run-1', 'native-final-run-1']);
    }
  });

  it('keeps two intentional identical owner prompts as two rows, with or without their imports', () => {
    const later = T + 3_600_000;
    for (const withImport of [true, false]) {
      const rows = parse([...queuedTurn('run-1', T, 90, { withImport }), ...queuedTurn('run-2', later, 92, { withImport })]);
      expect(visible(rows)).toEqual([...turn('run-1'), ...turn('run-2')]);
    }
  });

  it('pairs only an import recorded from the owner record time to five minutes after it', () => {
    const separate = (run: string) => [`canonical-${run}`, `native-prompt-${run}`, `native-step-${run}`, `aggregate-${run}`];
    expect(visible(parse(queuedTurn('run-1', T, 90, { importAfterMs: 0 })))).toEqual(turn('run-1'));
    // At the bound the run has not replied yet, since an import after its own
    // reply cannot be its prompt.
    expect(visible(parse(queuedTurn('run-1', T, 90, { importAfterMs: 300_000, stepAfterMs: 300_100, aggregateAfterMs: 300_200 }))))
      .toEqual(turn('run-1'));
    // The run cannot have recorded a prompt its turn had not yet taken, so an
    // earlier copy stays visible however close its clock is.
    for (const importAfterMs of [-1, -4_000]) {
      expect(visible(parse(queuedTurn('run-1', T, 90, { importAfterMs })))).toEqual(separate('run-1'));
    }
    // A late import sorts after the native step it follows in time.
    expect(visible(parse(queuedTurn('run-1', T, 90, { importAfterMs: 300_001 }))))
      .toEqual(['canonical-run-1', 'native-step-run-1', 'native-prompt-run-1', 'aggregate-run-1']);
  });

  it('keeps an import without one proven owner prompt', () => {
    const unproven = queuedTurn('run-1', T, 90).map(row => {
      if (row.role !== 'user' || !('provenance' in row)) return row;
      const { provenance: _owner, ...rest } = row;
      return rest;
    });
    expect(visible(parse(unproven))).toEqual(['canonical-run-1', 'native-prompt-run-1', 'native-step-run-1', 'aggregate-run-1']);
    // Two owner prompts recorded close together both claim the one import.
    const [first, firstImport] = queuedTurn('run-1', T, 90);
    const second = ownerPrompt('run-2', T + 1000, T + QUEUED_MS + 1000, 92);
    expect(visible(parse([first, second, firstImport]))).toEqual(['canonical-run-1', 'canonical-run-2', 'native-prompt-run-1']);
  });

  it('keeps two imports that claim one owner prompt as three rows', () => {
    const [owner, firstImport] = queuedTurn('run-1', T, 90);
    const secondImport = importedPrompt('native-prompt-run-1-again', T + QUEUED_MS + 4_000);
    expect(visible(parse([owner, firstImport, secondImport])))
      .toEqual(['canonical-run-1', 'native-prompt-run-1', 'native-prompt-run-1-again']);
  });

  it('shows a previous app version cache entry as written, then collapses once a refresh supplies the record time', () => {
    const wire = () => [earlier, ...queuedTurn('run-1', T, 90)];
    const legacy = restore(parse(wire()).map(row => {
      const { inputRecordedAtMs: _recorded, ...rest } = row;
      return rest;
    }));
    expect(legacy.some(row => row.inputRecordedAtMs !== undefined)).toBe(false);
    expect(visible(legacy)).toEqual(['earlier', 'canonical-run-1', 'native-prompt-run-1', 'native-step-run-1', 'aggregate-run-1']);
    const refreshed = restore(latestHistoryWindow(parse(wire()), legacy, sessionKey));
    expect(visible(refreshed)).toEqual(['earlier', ...turn('run-1')]);
  });

  it('records the owner record time on the prompt row only', () => {
    const rows = parse(queuedTurn('run-1', T, 90));
    expect(rows.filter(row => row.inputRecordedAtMs !== undefined).map(row => row.id)).toEqual(['canonical-run-1']);
    expect(rows.find(row => row.id === 'canonical-run-1')?.inputRecordedAtMs).toBe(T + QUEUED_MS);
  });
});

describe('an unlinked CLI prompt import pairs only with an owner prompt whose run it can belong to', () => {
  const separate = (run: string) => [`canonical-${run}`, `native-prompt-${run}`, `native-step-${run}`, `aggregate-${run}`];

  it('keeps an earlier identical CLI prompt and its reply ahead of a retry accepted 4 s later', () => {
    // Partial page: the CLI prompt typed directly in the session, its reply,
    // then an owner retry of the same text that the host took at once.
    const cliPrompt = importedPrompt('native-cli-continue', T - 4_000);
    const cliReply = native('native-cli-reply', T - 2_000, text('Synthetic CLI reply.'), 'end_turn');
    const retry = queuedTurn('run-2', T, 92, { queuedMs: 0, withImport: false });
    const expected = ['native-cli-continue', 'native-cli-reply', ...turn('run-2')];
    expect(visible(parse([cliPrompt, cliReply, ...retry]))).toEqual(expected);
    expect(visible(restore(parse([cliPrompt, cliReply, ...retry])))).toEqual(expected);
  });

  it('never pairs an import tagged with another run', () => {
    const [owner, , ...rest] = queuedTurn('run-B', T, 90);
    const tagged = importedPrompt('native-prompt-run-B', T + QUEUED_MS + 2_665, PROMPT, { runId: 'run-A' });
    expect(visible(parse([owner, tagged, ...rest]))).toEqual(separate('run-B'));
  });

  it('never pairs an import from a CLI session bound to another run', () => {
    const otherSession = '00000000-0000-4000-8000-000000000152';
    const [owner, , ...rest] = queuedTurn('run-1', T, 90);
    const foreign = importedPrompt('native-prompt-run-1', T + QUEUED_MS + 2_665, PROMPT, { cliSessionId: otherSession });
    expect(visible(parse([owner, foreign, ...rest]))).toEqual(separate('run-1'));
  });

  it('never pairs an import recorded after a later owner prompt was recorded', () => {
    const recorded = T + QUEUED_MS;
    const [owner, imported] = queuedTurn('run-1', T, 90, { importAfterMs: 4_000 });
    const later = ownerPrompt('run-2', recorded + 1_000, recorded + 1_000, 92, 'Synthetic later prompt');
    expect(visible(parse([owner, later, imported]))).toEqual(['canonical-run-1', 'canonical-run-2', 'native-prompt-run-1']);
  });

  it('never pairs across an intervening reply from another run', () => {
    const recorded = T + QUEUED_MS;
    const [owner, imported] = queuedTurn('run-1', T, 90, { importAfterMs: 4_000 });
    const otherReply = { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', stopReason: 'stop',
      content: text('Synthetic other-run reply'), timestamp: recorded + 1_000, idempotencyKey: 'run-0:completion',
      __openclaw: { runId: 'run-0', id: 'other-reply', idempotencyKey: 'run-0:completion', recordTimestampMs: recorded + 1_000,
        transcriptPosition: { source, rawSeq: 91 }, seq: 91 } };
    expect(visible(parse([owner, otherReply, imported]))).toEqual(['canonical-run-1', 'other-reply', 'native-prompt-run-1']);
  });

  it('never treats truncated cache previews of two long prompts as one prompt', () => {
    const shared = 'x'.repeat(64_000);
    const [, , ...rest] = queuedTurn('run-1', T, 90);
    const owner = ownerPrompt('run-1', T, T + QUEUED_MS, 90, `${shared} first ending`);
    const imported = importedPrompt('native-prompt-run-1', T + QUEUED_MS + 2_665, `${shared} second ending`);
    expect(visible(parse([owner, imported, ...rest]))).toEqual(separate('run-1'));
    expect(visible(restore(parse([owner, imported, ...rest])))).toEqual(separate('run-1'));
  });
});

describe('the aggregate turn window of a prompt recorded after its acceptance', () => {
  it('folds a native step stamped just before the record time', () => {
    expect(visible(parse(queuedTurn('run-1', T, 90, { queuedMs: 1_000, stepAfterMs: -100, withImport: false, plainAggregate: true }))))
      .toEqual(['canonical-run-1', 'native-step-run-1', 'native-final-run-1']);
  });

  it('excludes the native steps of the turn a queued prompt waited behind', () => {
    const first = queuedTurn('run-1', T, 90, { queuedMs: 0, plainAggregate: true, prompt: 'Synthetic first prompt' });
    const second = queuedTurn('run-2', T + 10_000, 92, { queuedMs: 13_300, plainAggregate: true, prompt: 'Synthetic second prompt' });
    expect(visible(parse([...first, ...second]))).toEqual(['canonical-run-1', 'native-step-run-1', 'native-final-run-1',
      'canonical-run-2', 'native-step-run-2', 'native-final-run-2']);
  });
});

describe('aggregate folding never hides a user row the identity owner kept', () => {
  const unfolded = ['canonical-run-1', 'native-prompt-run-1', 'native-step-run-1', 'native-final-run-1', 'aggregate-run-1'];

  it('keeps a pre-record import and the aggregate visible', () => {
    expect(visible(parse(queuedTurn('run-1', T, 90, { importAfterMs: -1, plainAggregate: true })))).toEqual(unfolded);
  });

  it('keeps two distinct long prompts apart after cache restore, with or without a record time', () => {
    const shared = 'x'.repeat(64_000);
    for (const queuedMs of [QUEUED_MS, 0]) {
      const [, , ...rest] = queuedTurn('run-1', T, 90, { queuedMs, plainAggregate: true });
      const owner = ownerPrompt('run-1', T, T + queuedMs, 90, `${shared} first ending`);
      const imported = importedPrompt('native-prompt-run-1', T + queuedMs + 2_665, `${shared} second ending`);
      const rows = parse([owner, imported, ...rest]);
      expect(visible(restore(rows))).toEqual(unfolded);
      const legacy = rows.map(row => { const { inputRecordedAtMs: _recorded, ...kept } = row; return kept; });
      expect(visible(restore(legacy))).toEqual(unfolded);
    }
  });

  it('never pairs an import with an owner prompt whose run and key disagree', () => {
    const [, , ...rest] = queuedTurn('run-1', T, 90);
    const owner = ownerPrompt('run-1', T, T + QUEUED_MS, 90);
    const mislabelled = { ...owner, __openclaw: { ...owner.__openclaw, runId: 'run-A' } };
    for (const meta of [{}, { runId: 'run-A' }]) {
      const imported = importedPrompt('native-prompt-run-1', T + QUEUED_MS + 2_665, PROMPT, meta);
      expect(visible(parse([mislabelled, imported, ...rest])))
        .toEqual(['canonical-run-1', 'native-prompt-run-1', 'native-step-run-1', 'aggregate-run-1']);
    }
  });
});

describe('the aggregate window of a queued prompt starts at its record time less a 2 s clock skew', () => {
  it('keeps the aggregate of a partial page whose matching native steps came 15 minutes before the record time', () => {
    const rows = [ownerPrompt('run-1', T, T + QUEUED_MS, 90),
      native('native-old-1', T + 1_000, text('Synthetic old one.')), native('native-old-2', T + 2_000, text('Synthetic old two.')),
      aggregate('run-1', T + QUEUED_MS + 23_238, 'Synthetic old one.\n\nSynthetic old two.', 91)];
    expect(visible(parse(rows))).toEqual(['canonical-run-1', 'native-old-1', 'native-old-2', 'aggregate-run-1']);
  });

  it('folds a CLI step stamped 100 ms before the record time, after a completion recorded 50 ms before it', () => {
    const recorded = T + QUEUED_MS;
    const done = { ...earlier, timestamp: recorded - 50, __openclaw: { ...earlier.__openclaw, recordTimestampMs: recorded - 50 } };
    expect(visible(parse([done, ...queuedTurn('run-1', T, 90, { stepAfterMs: -100, withImport: false, plainAggregate: true })])))
      .toEqual(['earlier', 'canonical-run-1', 'native-step-run-1', 'native-final-run-1']);
  });
});

describe('round 5 identity evidence', () => {
  const R = T + QUEUED_MS;
  const directImport = importedPrompt('native-direct-continue', R + 60_000);
  const directReply = native('native-direct-reply', R + 70_000, text('Synthetic direct reply.'), 'end_turn');

  it('never pairs an import that follows a reply of the owner prompt run', () => {
    // The owner prompt's own import is absent, its run already replied, then
    // the same text was typed into the CLI directly.
    const [owner] = queuedTurn('run-1', T, 90, { withImport: false });
    const linked = aggregate('run-1', R + 20_000, 'Synthetic answer run-1.', 91,
      { importedFrom: 'claude-cli', cliSessionId, externalId: 'native-final-run-1' });
    expect(visible(parse([owner, linked, directImport, directReply])))
      .toEqual(['canonical-run-1', 'aggregate-run-1', 'native-direct-continue', 'native-direct-reply']);
    // An untagged native reply in between blocks the pair just the same.
    const step = native('native-step-run-1', R + 20_000, text('Synthetic step run-1.'), 'end_turn');
    expect(visible(parse([owner, step, directImport, directReply])))
      .toEqual(['canonical-run-1', 'native-step-run-1', 'native-direct-continue', 'native-direct-reply']);
  });

  it('collapses a non-queued prompt recorded a few ms after acceptance and folds its plain aggregate', () => {
    const rows = parse([earlier, ...queuedTurn('run-1', T, 90, { queuedMs: 4, plainAggregate: true })]);
    expect(rows.find(row => row.id === 'canonical-run-1')?.inputRecordedAtMs).toBe(T + 4);
    const expected = ['earlier', 'canonical-run-1', 'native-step-run-1', 'native-final-run-1'];
    expect(visible(rows)).toEqual(expected);
    expect(visible(restore(rows))).toEqual(expected);
  });

  it('keeps all four user rows of two identical queued prompts recorded 30 s apart', () => {
    const users = (rows: WorkspaceMessage[]) => visible(rows).filter(id => id.includes('prompt-') || id.startsWith('canonical-'));
    const four = ['canonical-run-1', 'native-prompt-run-1', 'canonical-run-2', 'native-prompt-run-2'];
    const turns = [...queuedTurn('run-1', T, 90), ...queuedTurn('run-2', T + 30_000, 92)];
    expect(users(parse(turns)).sort()).toEqual([...four].sort());
    // With no reply in between, the two claims on the first prompt alone keep all four.
    const promptsOnly = turns.filter(row => row.role === 'user');
    expect(users(parse(promptsOnly)).sort()).toEqual([...four].sort());
    expect(users(restore(parse(promptsOnly))).sort()).toEqual([...four].sort());
  });
});

describe('round 6 independent session evidence', () => {
  const R = T + QUEUED_MS;
  const otherSession = '00000000-0000-4000-8000-000000000153';
  const separate = (run: string) => [`canonical-${run}`, `native-prompt-${run}`, `native-step-${run}`, `aggregate-${run}`];

  it('never lets an import tagged with the run vouch for its own conflicting CLI session', () => {
    // Run B replied from CLI session X, and a same-text import came from session Y.
    const [owner, , ...rest] = queuedTurn('run-B', T, 90);
    for (const meta of [{}, { runId: 'run-B' }]) {
      const imported = importedPrompt('native-prompt-run-B', R + 2_665, PROMPT, { cliSessionId: otherSession, ...meta });
      expect(visible(parse([owner, imported, ...rest]))).toEqual(separate('run-B'));
    }
  });

  it('keeps an owner prompt and an untagged import 2.665 s later visible on a page with no other row of the run', () => {
    const [owner, imported] = queuedTurn('run-1', T, 90);
    expect(visible(parse([owner, imported]))).toEqual(['canonical-run-1', 'native-prompt-run-1']);
    expect(visible(restore(parse([owner, imported])))).toEqual(['canonical-run-1', 'native-prompt-run-1']);
    // Untagged native steps of the same CLI session are not evidence of the run.
    const [, , think, step] = queuedTurn('run-1', T, 90);
    expect(visible(parse([owner, imported, think, step]))).toEqual(['canonical-run-1', 'native-prompt-run-1', 'native-step-run-1']);
  });

  it('collapses the live queued turn once its linked aggregate supplies the CLI session', () => {
    const rows = parse([earlier, ...queuedTurn('run-1', T, 90)]);
    const aggregateRow = rows.find(row => row.id === 'aggregate-run-1');
    const importRow = rows.find(row => row.id === 'native-prompt-run-1');
    expect(aggregateRow?.runId).toBe('run-1');
    expect(aggregateRow?.cliProvenance).toMatchObject({ kind: 'claude-native', sessionId: cliSessionId });
    expect(importRow?.cliProvenance).toMatchObject({ kind: 'claude-native', sessionId: cliSessionId });
    expect(visible(rows)).toEqual(['earlier', ...turn('run-1')]);
    // The same page before the aggregate loaded has no evidence yet.
    const early = parse([earlier, ...queuedTurn('run-1', T, 90).filter(row => !('idempotencyKey' in row) || row.role === 'user')]);
    expect(visible(early)).toEqual(['earlier', 'canonical-run-1', 'native-prompt-run-1', 'native-step-run-1']);
  });

  it('never pairs an import from another CLI session than the one an unlinked aggregate proves', () => {
    const [owner, , ...rest] = queuedTurn('run-1', T, 90, { plainAggregate: true });
    const foreign = importedPrompt('native-prompt-run-1', R + 2_665, PROMPT, { cliSessionId: otherSession });
    expect(visible(parse([owner, foreign, ...rest])))
      .toEqual(['canonical-run-1', 'native-prompt-run-1', 'native-step-run-1', 'native-final-run-1']);
  });
});

describe('round 7 aggregate session proof', () => {
  const R = T + QUEUED_MS;
  const withImport = (rows: WorkspaceMessage[]) => visible(rows).includes('native-prompt-run-B');

  it('never counts a native step tagged with another run as session evidence', () => {
    // Run A's step, 100 ms before run B's record time, and B's plain aggregate
    // repeats its text. The step names A, so it says nothing about B's session.
    const long = 'Synthetic step of run A, long enough to be distinctive text.';
    const owner = ownerPrompt('run-B', T, R, 90);
    const stepA = { ...native('native-step-run-A', R - 100, text(long), 'end_turn'),
      __openclaw: { ...nativeMeta('native-step-run-A'), runId: 'run-A' } };
    const imported = importedPrompt('native-prompt-run-B', R + 2_665);
    const plain = aggregate('run-B', R + 23_238, long, 91);
    expect(withImport(parse([owner, stepA, imported, plain]))).toBe(true);
    expect(withImport(restore(parse([owner, stepA, imported, plain])))).toBe(true);
    // The same step untagged is still proof, so the rule is the tag alone.
    const untagged = native('native-step-run-A', R - 100, text(long), 'end_turn');
    expect(withImport(parse([owner, untagged, imported, plain]))).toBe(false);
  });

  it('never lets a short acknowledgment establish the CLI session', () => {
    // A single untagged `ok` from the previous turn, which B's aggregate repeats.
    const owner = ownerPrompt('run-B', T, R, 90);
    const imported = importedPrompt('native-prompt-run-B', R + 2_665);
    for (const ack of ['ok', 'Done.', 'Synthetic step run-B.\n\nSynthetic ok.', '👍'.repeat(20)]) {
      const parts = ack.split('\n\n');
      const steps = parts.map((part, index) => native(`native-ack-${index}`, R - 100 + index, text(part), 'end_turn'));
      expect(withImport(parse([owner, ...steps, imported, aggregate('run-B', R + 23_238, ack, 91)]))).toBe(true);
    }
  });
});

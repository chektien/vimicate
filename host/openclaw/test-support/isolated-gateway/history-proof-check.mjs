import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { textOf } from './plugin-surface.mjs';
import { cliTurn } from './cli-turn.mjs';

const AUDITED = ['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'];

/**
 * BUG-337: `vimicate.history.proof` on a started Gateway. On an audited
 * runtime the proof is equal while a session is idle, moves after a message,
 * an injected assistant row (a late final), a rewind (an edit) and a
 * compaction, and is absent while a run is active with an input queued behind
 * it. Injection, rewind and compaction are admin operations here. A seeded Claude CLI session's proof moves when its external transcript
 * grows, and chat.history shows the line that moved it. Each moved proof is
 * checked against chat.history, so the change it reports is one a read sees.
 * Switching the CLI session's model away from claude-cli drops the merged rows from chat.history, switching back
 * regains them, and the proof moves each time.
 * Another person gets no proof. Any other runtime answers UNAVAILABLE.
 */
export async function checkHistoryProof({ version, alice, bob, admin, until, pass, send, create, truth, model, expected }) {
  const ask = (who, routes) => who.call('vimicate.history.proof', { routes }, { raw: true });
  if (!AUDITED.includes(version)) {
    const frame = await ask(alice, ['agent:main:main']);
    assert.deepEqual([frame.ok, frame.error?.code, frame.error?.message], [false, 'UNAVAILABLE', 'History proof unavailable.']);
    pass('the history proof answers UNAVAILABLE on a runtime it was not audited against');
    return;
  }
  const notes = {};
  const proof = async (key, who = alice) => {
    const frame = await ask(who, [key]);
    assert.equal(frame.ok, true, JSON.stringify(frame.error));
    assert.deepEqual(Object.keys(frame.payload).sort(), ['schemaVersion', 'sessions']);
    return frame.payload.sessions[0];
  };
  const idle = (label, key, who) => until(`${label}: idle proof`, () => proof(key, who), entry => typeof entry.proof === 'string', 90_000);
  const rows = async (key, who = alice) => (await who.call('chat.history', { sessionKey: key, limit: 200 })).messages;
  const key = await create('history proof');
  await send(key, 'ASK-41');
  await until('answer 41', () => rows(key), list => list.some(row => row.role === 'assistant' && textOf(row).includes('answer 41')), 90_000);
  const first = await idle('first', key);
  assert.deepEqual(await proof(key), first, 'equal while idle');
  await rows(key);
  assert.deepEqual(await proof(key), first, 'a read does not move it');
  assert.deepEqual((await ask(bob, [key])).payload?.sessions, [{ sessionKey: key }], 'another person gets no proof');
  let last = first;
  const moved = async (label, change, seen) => {
    const before = await rows(key);
    await change();
    const after = await until(`${label}: history changed`, () => rows(key), list => seen(before, list), 90_000);
    const next = await idle(label, key);
    assert.notEqual(next.proof, last.proof, `${label} moves the proof`);
    assert.equal(next.sessionId, last.sessionId);
    notes[label] = { rowsBefore: before.length, rowsAfter: after.length };
    last = next;
  };
  await moved('message', () => send(key, 'ASK-42'), (_, list) => list.some(row => textOf(row).includes('answer 42')));
  await moved('injected row', () => admin.call('chat.inject', { sessionKey: key, message: 'late final 43' }), (_, list) => list.some(row => textOf(row).includes('late final 43')));
  const lastUser = (await rows(key)).filter(row => row.role === 'user').at(-1);
  await moved('rewind', () => admin.call('sessions.rewind', { sessionKey: key, entryId: lastUser.__openclaw.id }),
    (before, list) => list.length < before.length);
  await moved('compaction', () => admin.call('sessions.compact', { key, maxLines: 1 }), (before, list) => JSON.stringify(list) !== JSON.stringify(before));
  // During a run, with an input queued behind it: no proof. After both end, a proof again, and a different one.
  await send(key, 'HOLD');
  await until('proof run held', async () => model.heldCount(), count => count > 0);
  await until('proof run active', () => truth(alice, key), frame => frame.ok && frame.payload.session?.hasActiveRun === true);
  assert.deepEqual(await proof(key), { sessionKey: key }, 'no proof during a run');
  await send(key, 'ASK-44');
  assert.deepEqual(await proof(key), { sessionKey: key }, 'no proof with a queued input');
  model.release();
  await until('proof run ended', () => truth(alice, key), frame => frame.ok && frame.payload.session?.hasActiveRun === false, 90_000);
  const settled = await idle('after the run', key);
  assert.notEqual(settled.proof, last.proof);
  notes.run = { duringRun: 'no proof', withQueuedInput: 'no proof', afterBoth: 'moved' };
  // A Claude CLI session: the Gateway merges its external transcript into history, and the proof witnesses that file.
  if (expected.cliProof) {
    const { sessionKey, file, cliSessionId } = expected.cliProof;
    const cliFirst = await idle('cli', sessionKey, admin);
    assert.deepEqual(await proof(sessionKey, admin), cliFirst);
    const merged = await rows(sessionKey, admin);
    assert.ok(merged.some(row => textOf(row).includes('cli answer 1')), 'chat.history merges the CLI transcript');
    await fs.appendFile(file, cliTurn(cliSessionId, 2, 'cli answer 1'));
    const grown = await until('cli history grew', () => rows(sessionKey, admin), list => list.some(row => textOf(row).includes('cli answer 2')));
    const cliNext = await idle('cli moved', sessionKey, admin);
    assert.notEqual(cliNext.proof, cliFirst.proof, 'a grown CLI transcript moves the proof');
    notes.cli = { rowsBefore: merged.length, rowsAfter: grown.length };
    // A model switch away from the CLI and back. Stock skips the CLI merge when the session's provider is neither
    // claude-cli nor anthropic and local rows exist, so chat.history drops the merged rows with no row written,
    // and regains them on the way back. The proof moves each time (it hashes the model selection).
    const cliRows = list => list.filter(row => /cli answer \d/u.test(textOf(row))).length;
    await admin.call('sessions.patch', { key: sessionKey, model: 'fixture/fixture' });
    const away = await until('cli rows dropped after the model switch', () => rows(sessionKey, admin), list => cliRows(list) === 0);
    const awayProof = await idle('cli away', sessionKey, admin);
    assert.notEqual(awayProof.proof, cliNext.proof, 'switching the model away from the CLI moves the proof');
    assert.equal(awayProof.sessionId, cliNext.sessionId);
    // Back to a provider that keeps the merge on. 12.7 offers claude-cli as the anthropic provider's runtime only after a
    // native CLI login check, which the sandbox refuses, so the fixture selects the anthropic provider itself.
    const backPatch = await admin.call('sessions.patch', { key: sessionKey, model: 'anthropic/claude-fixture' });
    const back = await until('cli rows regained after the model switch back', () => rows(sessionKey, admin), list => cliRows(list) === 2);
    const backProof = await idle('cli back', sessionKey, admin);
    assert.notEqual(backProof.proof, awayProof.proof, 'switching the model back to the CLI moves the proof');
    assert.equal(backProof.sessionId, cliNext.sessionId);
    notes.modelSwitch = { rowsWithCli: grown.length, rowsAway: away.length, rowsBack: back.length, cliRowsAway: cliRows(away), cliRowsBack: cliRows(back),
      backEqualsBeforeSwitch: backProof.proof === cliNext.proof,
      backEntry: Object.fromEntries(['modelProvider', 'model', 'providerOverride', 'modelOverride', 'agentRuntimeOverride'].map(name => [name, backPatch?.entry?.[name] ?? null])) };
  }
  pass('the history proof is equal while idle, moves after a message, an injected row, a rewind, a compaction, a CLI transcript line and a model switch away from the CLI and back, and is absent during a run with a queued input', notes);
}

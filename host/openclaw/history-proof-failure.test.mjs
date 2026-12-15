import assert from 'node:assert/strict';
import test from 'node:test';
import { proveSession } from './history-proof.mjs';

const KEY = 'agent:main:vimicate:notes';
const SID = '0b1c2d3e-4f50-4a61-8b72-9c8d7e6f5a40';

function harness({ entry = {}, session = {} } = {}) {
  const state = { entry: { sessionId: SID, ...entry }, session: { key: KEY, sessionId: SID, hasActiveRun: false, status: 'done', ...session } };
  const prove = () => proveSession({
    sessionKey: KEY, options: {}, current: () => undefined,
    describe: async ({ respond }) => respond(true, { session: state.session }),
    getSessionEntry: async () => state.entry,
    readWatermark: () => ({ generation: 'g', maxSeq: 1 }),
    snapshot: () => ({ events: [1, 1, 10] }),
    cliWitness: async () => ({ binding: '{}', files: [] }),
  });
  return { state, prove };
}

// Stock 2026.12.10 withholds a webchat run's failure notice from chat.history while its failure presentation is
// pending in memory (the run's chat-send source still holds it), and blanks that run's `lastRunError` on the described
// row for the same span. When the presentation settles the notice appears with no transcript row, watermark or
// lifecycle change, so a proof over rows alone would stay equal across a changed history.
test('a failure notice the Gateway is still withholding gives no proof', async () => {
  const failed = { lastRunId: 'run-1', lastRunError: 'Provider refused the request.' };
  const pending = harness({ entry: failed, session: { lastRunError: undefined } });
  assert.equal(await pending.prove(), undefined);
  const settled = harness({ entry: failed, session: { lastRunError: failed.lastRunError } });
  assert.match((await settled.prove()).proof, /^[a-f0-9]{64}$/u);
});

test('the last run and its error move the proof', async () => {
  const { state, prove } = harness();
  const clean = (await prove()).proof;
  state.entry = { sessionId: SID, lastRunId: 'run-1' };
  const ran = (await prove()).proof;
  assert.notEqual(ran, clean);
  state.entry = { ...state.entry, lastRunError: 'boom' };
  state.session = { ...state.session, lastRunError: 'boom' };
  const failed = (await prove()).proof;
  assert.notEqual(failed, ran);
  assert.notEqual(failed, clean);
  state.session = { ...state.session, lastRunError: 'other' };
  assert.equal(await prove(), undefined);
});

test('a failed run with no error summary gives no proof', async () => {
  const entryFailed = harness({ entry: { lastRunId: 'run-2', status: 'failed' }, session: { status: 'failed' } });
  assert.equal(await entryFailed.prove(), undefined);
  const rowFailed = harness({ entry: { lastRunId: 'run-2' }, session: { status: 'failed' } });
  assert.equal(await rowFailed.prove(), undefined);
  const summarised = harness({ entry: { lastRunId: 'run-2', status: 'failed', lastRunError: 'boom' }, session: { status: 'failed', lastRunError: 'boom' } });
  assert.match((await summarised.prove()).proof, /^[a-f0-9]{64}$/u);
});

// A timed out run also records a failure notice that stock withholds while its presentation is pending. With no
// error text its summary is empty, so the entry and the row agree on a missing `lastRunError`, as for a failed run.
test('a timed out run with no error summary gives no proof', async () => {
  const entryTimedOut = harness({ entry: { lastRunId: 'run-3', status: 'timeout' }, session: { status: 'timeout' } });
  assert.equal(await entryTimedOut.prove(), undefined);
  const rowTimedOut = harness({ entry: { lastRunId: 'run-3' }, session: { status: 'timeout' } });
  assert.equal(await rowTimedOut.prove(), undefined);
  const summarised = harness({ entry: { lastRunId: 'run-3', status: 'timeout', lastRunError: 'Run timed out' },
    session: { status: 'timeout', lastRunError: 'Run timed out' } });
  assert.match((await summarised.prove()).proof, /^[a-f0-9]{64}$/u);
});

import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

/** What has to run for a compressed event to become a stored preview. */
const OWNERS = {
  '2026.11.7': ['session-row-transcript-backfill.worker-Lgqkh6rX.mjs', 'transcript-payload-read-Cypb1bpC.mjs', 'zstd-codec-DyrkXXaa.mjs'],
  '2026.11.11': ['session-row-transcript-backfill.worker-QvbyCOwC.mjs', 'transcript-payload-read-CZsHbK7Y.mjs', 'zstd-codec-DUOHW191.mjs'],
  '2026.12.3': ['session-row-transcript-backfill.worker-Dnh4Klw8.mjs', 'transcript-payload-read-CO9wpr-Z.mjs', 'zstd-codec-DUOHW191.mjs'],
  '2026.12.4': ['session-row-transcript-backfill.worker-CVauZ6_E.mjs', 'transcript-payload-read-By46ieb8.mjs', 'zstd-codec-DUOHW191.mjs'],
  '2026.12.5': ['session-row-transcript-backfill.worker-BMEy546t.mjs', 'transcript-payload-read-By46ieb8.mjs', 'zstd-codec-DUOHW191.mjs'],
  '2026.12.6': ['session-row-transcript-backfill.worker-Cxl9we4J.mjs', 'transcript-payload-read-DnlF9O46.mjs', 'zstd-codec-DUOHW191.mjs'],
  '2026.12.7': ['session-row-transcript-backfill.worker-C1_HOpq4.mjs', 'transcript-payload-read-5m5Unnye.mjs', 'zstd-codec-DUOHW191.mjs'],
};

/**
 * One cold session per RPC, each in an agent whose database nothing has opened,
 * with compressed events and no stored row facts. The worker that runs the row
 * backfill must have started after the measurement did. It is held until coverage
 * is on, so every module it evaluates in its life counts, with no baseline. Agent
 * database workers that already run are ended first, so the broker starts new ones.
 */
export async function checkFreshBackfill({ admin, fresh, stateDir, isPinned, version, until }) {
  const [backfill, payload, codec] = OWNERS[version];
  const decode = { [backfill]: 'backfillSessionRowTranscriptFieldsInDatabase', [payload]: 'decodeCompressedTranscriptPayload', [codec]: 'decompress' };
  const facts = ({ agentId, sessionId }) => {
    const database = new DatabaseSync(path.join(stateDir, 'agents', agentId, 'agent/openclaw-agent.sqlite'), { readOnly: true });
    try {
      return { row: database.prepare('SELECT row_transcript_json AS json FROM session_windows WHERE session_id = ?').get(sessionId).json,
        ...database.prepare('SELECT count(*) AS compressed FROM transcript_events WHERE session_id = ? AND event_zstd IS NOT NULL AND event_json IS NULL').get(sessionId) };
    } finally { database.close(); }
  };
  const calls = { 'runs.read': ({ sessionKey }) => admin.call('vimicate.runs.read', { sessionKey }, { raw: true }), 'billing.read': ({ sessionKey }) => admin.call('vimicate.billing.read', { routes: [sessionKey] }, { raw: true }) };
  const result = {};
  for (const [rpc, call] of Object.entries(calls)) {
    const target = fresh[rpc], before = facts(target);
    assert.deepEqual([before.row, before.compressed], [null, 2], `${rpc} session is cold and compressed`);
    const { ended } = await admin.call('fixture.freshStart', {}, { timeoutMs: 60_000 });
    let workers;
    try {
      const reply = await call(target);
      assert.equal(reply.ok, true, JSON.stringify(reply.error));
      const row = JSON.parse(await until(`${rpc} row facts`, () => facts(target).row, Boolean));
      assert.equal(row.lastMessagePreview.slice(0, target.preview.length), target.preview);
      assert.equal(row.terminalModel?.model, 'fixture', JSON.stringify(row).slice(0, 300));
      await sleep(400);
      ({ workers } = await admin.call('fixture.freshTake', {}, { timeoutMs: 60_000 }));
    } finally { await admin.call('fixture.freshStop', {}, { timeoutMs: 60_000 }); }
    const ran = workers.filter(({ modules }) => modules[backfill]);
    assert.equal(ran.length, 1, `${rpc} backfill ran in one worker that started for it: ${JSON.stringify(workers.map(({ url, modules }) => [url, Object.keys(modules).length]))}`);
    const { url, modules, evaluated } = ran[0];
    for (const [name, fn] of Object.entries(decode)) assert.ok(Object.keys(modules[name] ?? {}).some(entry => entry.startsWith(`${fn}@`)), `${rpc} ${fn}`);
    const executed = [...new Set([url, ...Object.keys(modules)])].sort(), loaded = [...new Set([...evaluated, ...executed])].sort();
    result[rpc] = { ended, url, evaluated: loaded, executed, unpinned: loaded.filter(name => !isPinned(name)) };
  }
  return result;
}

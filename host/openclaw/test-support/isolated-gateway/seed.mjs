import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

// Writes synthetic archived generations into the disposable state before its Gateway exists.
const { TREE, HOST, STATE, VDIR, F_IO, F_ACCESSOR, F_FRESH } = process.env;
const load = name => import(pathToFileURL(path.join(TREE, 'dist', name)).href);
const host = name => import(pathToFileURL(path.join(HOST, name)).href);
await (await load(F_IO)).t()();
const native = await load(F_ACCESSOR);
const { archiveRecordsDigest } = await host('session-archive-verification.mjs');
const { readSqliteArchiveEvidence } = await host('sqlite-history-evidence.mjs');
const key = 'agent:main:family', storePath = path.join(STATE, 'agents/main/sessions/sessions.json');
const uuid = i => `00000000-0000-4000-a000-${String(i).padStart(12, '0')}`;
const scope = sessionId => ({ agentId: 'main', sessionKey: key, sessionId, storePath, env: process.env });
const append = (sessionId, eventId, now, message, sessionKey = key) => {
  if (!native.appendTranscriptMessageSync({ ...scope(sessionId), sessionKey }, { eventId, now, message }).ok) throw new Error('seed append failed');
};
const expected = {}, archives = [], current = uuid(9);
for (const i of [1, 2]) {
  native.replaceSessionEntrySync(scope(uuid(i)), { sessionId: uuid(i), updatedAt: i, sessionStartedAt: i });
  expected[uuid(i)] = Array.from({ length: 7 }, (_, j) => [`a${i}-${j}`, j % 2 ? 'assistant' : 'user', `archive ${i} row ${j}`]);
  for (const [j, [eventId, role, text]] of expected[uuid(i)].entries()) append(uuid(i), eventId, i * 1000 + j, { role, content: [{ type: 'text', text }],
    ...(role === 'assistant' ? { stopReason: 'stop', api: 'openai-responses', provider: 'fixture', model: 'fixture' } : {}) });
}
native.replaceSessionEntrySync(scope(current), { sessionId: current, updatedAt: 9000, sessionStartedAt: 9000 });
append(current, 'current', 9000, { role: 'user', content: 'current' });
for (const i of [1, 2]) {
  const evidence = readSqliteArchiveEvidence({ stateDir: STATE, agentId: 'main', sessionKey: key, sessionId: uuid(i) }, true);
  const records = evidence.records.map(row => row.event);
  archives.push({ sessionId: uuid(i), sourceRevision: 'a'.repeat(64), importedDigest: archiveRecordsDigest(records), importedBytes: evidence.stats.sizeBytes, records: records.length });
}
// Sessions nothing has read yet, so their entries are in no Gateway memory. The second set has messages whose stored row
// facts are cleared, like sessions from before an update.
const unread = (name, from) => Array.from({ length: 64 }, (_, i) => ({ sessionKey: `agent:main:${name}-${i}`, sessionId: uuid(from + i), authProfileId: `fixture:${i}` }));
const untouched = unread('untouched', 100), unindexed = unread('unindexed', 200);
for (const [i, { sessionKey, sessionId, authProfileId }] of [...untouched, ...unindexed].entries()) native.replaceSessionEntrySync({ agentId: 'main', sessionKey, storePath, env: process.env },
  { sessionId, updatedAt: 9000 + i, sessionStartedAt: 9000 + i, authProfileOverride: authProfileId, authProfileOverrideSource: 'user' });
for (const { sessionKey, sessionId } of unindexed) for (const role of ['user', 'assistant']) append(sessionId, `${sessionId}-${role}`, 9500, { role, content: [{ type: 'text', text: `${sessionKey} ${role}` }],
  ...(role === 'assistant' ? { stopReason: 'stop', api: 'openai-responses', provider: 'fixture', model: 'fixture' } : {}) }, sessionKey);
const database = new DatabaseSync(path.join(STATE, 'agents/main/agent/openclaw-agent.sqlite'));
const cleared = database.prepare("UPDATE session_windows SET row_transcript_json = NULL, row_transcript_updated_at = NULL WHERE session_id = ? AND row_transcript_json IS NOT NULL");
if (unindexed.some(({ sessionId }) => cleared.run(sessionId).changes !== 1)) throw new Error('seed row facts differ');
database.close();
// Agents whose databases nothing has opened, for the fresh-worker case. Native append compresses events this long.
const fresh = {};
for (const [i, rpc] of (F_FRESH ? JSON.parse(F_FRESH) : []).entries()) {
  const agentId = `fresh-${i}`, sessionKey = `agent:${agentId}:cold`, sessionId = uuid(400 + i), preview = `compressed ${rpc}`;
  const target = { agentId, sessionKey, sessionId, storePath: path.join(STATE, 'agents', agentId, 'sessions/sessions.json'), env: process.env };
  native.replaceSessionEntrySync(target, { sessionId, updatedAt: 9000, sessionStartedAt: 9000 });
  for (const role of ['user', 'assistant']) if (!native.appendTranscriptMessageSync(target, { eventId: `${sessionId}-${role}`, now: 9500, message: { role, content: [{ type: 'text', text: `${preview} ${'row '.repeat(2000)}` }],
    ...(role === 'assistant' ? { runId: `run-${i}`, __openclaw: { runId: `run-${i}` }, stopReason: 'stop', api: 'openai-responses', provider: 'fixture', model: 'fixture' } : {}) } }).ok) throw new Error('seed append failed');
  const own = new DatabaseSync(path.join(STATE, 'agents', agentId, 'agent/openclaw-agent.sqlite'));
  if (own.prepare('UPDATE session_windows SET row_transcript_json = NULL, row_transcript_updated_at = NULL WHERE session_id = ?').run(sessionId).changes !== 1) throw new Error('seed row facts differ');
  own.close();
  fresh[rpc] = { agentId, sessionKey, sessionId, preview };
}
const write = (name, bytes) => fs.writeFile(path.join(VDIR, name), bytes, { mode: 0o600 });
await write('manifest.json', JSON.stringify({ contract: 'sqlite-import-manifest-v1', sourceLedgerDigest: 'b'.repeat(64), families: { [key]: { anchorSessionId: current, archives } } }));
await write('secret', crypto.randomBytes(48));
await write('expected.json', JSON.stringify({ key, current, archives: expected, untouched, unindexed, fresh }));
process.exit(0);

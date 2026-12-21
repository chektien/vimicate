import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

// Writes synthetic archived generations into the disposable state before its Gateway exists.
const { TREE, HOST, STATE, VDIR, F_IO, F_ACCESSOR, F_FRESH, F_ACP } = process.env;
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
// A private CLI history boundary (transcript account provenance) on the family's current entry and on one pinned
// entry. Native keeps it in the stored row. Plugin reads must treat these entries like any other and never echo it.
const boundaryRelease = ['2026.12.3', '2026.12.4', '2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(JSON.parse(await fs.readFile(path.join(TREE, 'package.json'), 'utf8')).version);
const boundary = sessionId => (boundaryRelease ? { cliHistoryBoundary: { version: 1, sessionId, state: 'known', authFingerprint: 'c1'.repeat(32) } } : {});
native.replaceSessionEntrySync(scope(current), { sessionId: current, updatedAt: 9000, sessionStartedAt: 9000, ...boundary(current) });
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
  { sessionId, updatedAt: 9000 + i, sessionStartedAt: 9000 + i, authProfileOverride: authProfileId, authProfileOverrideSource: 'user', ...(i === untouched.length - 1 ? boundary(sessionId) : {}) });
// The last untouched entry is the one the billing check reads for its stored pin.
const cliBoundary = boundaryRelease ? { keys: [key, untouched.at(-1).sessionKey], fingerprint: boundary(current).cliHistoryBoundary.authFingerprint } : undefined;
for (const [sessionKey, sessionId] of cliBoundary ? [[key, current], [untouched.at(-1).sessionKey, untouched.at(-1).sessionId]] : []) {
  const stored = native.loadSessionEntryReadOnly?.({ agentId: 'main', sessionKey, sessionId, storePath, env: process.env, readOnly: true });
  if (stored?.cliHistoryBoundary?.authFingerprint !== cliBoundary.fingerprint) throw new Error('seed CLI history boundary was not stored');
}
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
// 12.7, 12.10, 12.11 and 12.13: a Claude CLI-bound session for the history proof check. Its provider override keeps the CLI merge on beside a
// local row, and its transcript lives under this fixture's own HOME, where stock and the plugin both look.
let cliProof;
if (['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15'].includes(JSON.parse(await fs.readFile(path.join(TREE, 'package.json'), 'utf8')).version)) {
  const { cliTurn } = await import(new URL('./cli-turn.mjs', import.meta.url).href);
  const sessionKey = 'agent:main:cli-proof', sessionId = uuid(500), cliSessionId = '11111111-2222-4333-8444-555555555555';
  native.replaceSessionEntrySync({ agentId: 'main', sessionKey, storePath, env: process.env }, { sessionId, updatedAt: 9000, sessionStartedAt: 9000,
    providerOverride: 'claude-cli', modelOverride: 'claude-fixture', cliSessionBindings: { 'claude-cli': { sessionId: cliSessionId } } });
  append(sessionId, 'cli-local', 9000, { role: 'user', content: 'cli local' }, sessionKey);
  const dir = path.join(process.env.HOME, '.claude', 'projects', '-fixture-project');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${cliSessionId}.jsonl`);
  await fs.writeFile(file, cliTurn(cliSessionId, 1), { mode: 0o600 });
  cliProof = { sessionKey, file, cliSessionId };
}
// The Talk controls get a thread bound to an external ACP agent, stored as OpenClaw stores the binding (one acp_sessions row in the
// state database, keyed `@acp:v1:` plus the base64url JSON of [agentId, sessionKey], session_id the bound generation). The
// Gateway reads it at startup like any stored binding. No ACP backend runs.
let acpTalk;
if (F_ACP) {
  const sessionKey = 'agent:main:acp-talk', sessionId = uuid(600);
  native.replaceSessionEntrySync({ agentId: 'main', sessionKey, storePath, env: process.env }, { sessionId, updatedAt: 9000, sessionStartedAt: 9000 });
  const state = new DatabaseSync(path.join(STATE, 'state', 'openclaw.sqlite'));
  const key = `@acp:v1:${Buffer.from(JSON.stringify(['main', sessionKey]), 'utf8').toString('base64url')}`;
  state.prepare(`INSERT INTO acp_sessions (session_key, session_id, backend, agent, runtime_session_name, mode, state, last_activity_at, updated_at)
    VALUES (?, ?, 'acpx', 'claude', 'fixture-acp-talk', 'persistent', 'idle', 9000, 9000)`).run(key, sessionId);
  state.close();
  acpTalk = { sessionKey, sessionId };
}
const write = (name, bytes) => fs.writeFile(path.join(VDIR, name), bytes, { mode: 0o600 });
await write('manifest.json', JSON.stringify({ contract: 'sqlite-import-manifest-v1', sourceLedgerDigest: 'b'.repeat(64), families: { [key]: { anchorSessionId: current, archives } } }));
await write('secret', crypto.randomBytes(48));
await write('expected.json', JSON.stringify({ key, current, archives: expected, untouched, unindexed, fresh, cliBoundary, cliProof, acpTalk }));
process.exit(0);

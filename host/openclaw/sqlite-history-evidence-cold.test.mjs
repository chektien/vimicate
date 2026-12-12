import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { readSqliteArchiveEvidence } from './sqlite-history-evidence.mjs';

// Stock 12.6 and 12.7 cold storage maintenance moves an aged generation's payloads into a verified zstd JSONL
// archive (a file under the agent's sessions/cold directory or a SQLite blob, optionally in chunks) and leaves
// navigation-only rows: event_json and event_zstd NULL, event_utf8_bytes and navigation_json kept. The tables and
// the row CHECK are the stock 12.7 schema. Evidence must read those payloads where stock does, read-only.
const id = '00000000-0000-4000-a000-000000000127', sessionKey = 'agent:main:fixture', generation = 'g-1';
const records = [{ type: 'session', id }, { type: 'message', id: 'm1', text: '🦉 one' }, { type: 'message', id: 'm2', text: 'two' },
  { type: 'message', id: 'm3', text: '中文 three' }];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const SCHEMA = `CREATE TABLE session_windows(session_id TEXT PRIMARY KEY, session_key TEXT);
CREATE TABLE transcript_events(session_id TEXT NOT NULL, seq INTEGER NOT NULL, event_json TEXT, event_zstd BLOB, event_utf8_bytes INTEGER,
  navigation_json TEXT, PRIMARY KEY (session_id, seq), CHECK ((event_json IS NOT NULL AND event_zstd IS NULL)
  OR (event_json IS NULL AND event_zstd IS NOT NULL AND event_utf8_bytes IS NOT NULL AND navigation_json IS NOT NULL)
  OR (event_json IS NULL AND event_zstd IS NULL AND event_utf8_bytes IS NOT NULL AND navigation_json IS NOT NULL)));
CREATE TABLE session_transcript_cold_archives(session_id TEXT NOT NULL PRIMARY KEY, generation TEXT NOT NULL, archive_name TEXT NOT NULL UNIQUE,
  archive_sha256 TEXT NOT NULL, event_count INTEGER NOT NULL, raw_bytes INTEGER NOT NULL, archive_bytes INTEGER NOT NULL, last_seq INTEGER NOT NULL,
  archived_at INTEGER NOT NULL, storage TEXT NOT NULL CHECK (storage IN ('file', 'sqlite')), archive_blob BLOB);
CREATE TABLE session_transcript_cold_archive_chunks(session_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, archive_name TEXT NOT NULL UNIQUE,
  archive_sha256 TEXT NOT NULL, first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL, event_count INTEGER NOT NULL, raw_bytes INTEGER NOT NULL,
  archive_bytes INTEGER NOT NULL, archive_blob BLOB, PRIMARY KEY (session_id, chunk_index));`;

/** One archive of `events` ([seq, json]) in the stock codec layout. */
function archive(events, gen = generation) {
  const lines = [{ kind: 'header', version: 1, sessionId: id, generation: gen },
    ...events.map(([seq, json]) => ({ kind: 'event', row: { seq, event_json: json, created_at: 1 } }))];
  const bytes = zstdCompressSync(Buffer.from(`${lines.map(line => JSON.stringify(line)).join('\n')}\n`));
  return { bytes, sha256: sha(bytes), rawBytes: events.reduce((n, [, json]) => n + Buffer.byteLength(json) + 1, -1),
    firstSeq: events[0][0], lastSeq: events.at(-1)[0], count: events.length };
}

/** A database whose session went cold. `storage` is file or sqlite. `chunks` splits the events into that many archives. */
async function coldFixture(t, { storage = 'file', chunks = 1 } = {}) {
  const stateDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-sqlite-cold-')));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  const dir = path.join(stateDir, 'agents/main/agent'), coldDir = path.join(stateDir, 'agents/main/sessions/cold');
  await fs.mkdir(dir, { recursive: true }); await fs.mkdir(coldDir, { recursive: true });
  const filename = path.join(dir, 'openclaw-agent.sqlite');
  const db = new DatabaseSync(filename);
  db.exec(SCHEMA);
  db.prepare('INSERT INTO session_windows VALUES (?, ?)').run(id, sessionKey);
  const events = records.map((event, seq) => [seq, JSON.stringify(event)]);
  const insert = db.prepare('INSERT INTO transcript_events VALUES (?, ?, ?, NULL, ?, ?)');
  // The header keeps its payload, every message becomes navigation-only.
  for (const [seq, json] of events) insert.run(id, seq, seq === 0 ? json : null, Buffer.byteLength(json), seq === 0 ? null : '{"version":1}');
  const size = Math.ceil(events.length / chunks), parts = [];
  for (let i = 0; i < chunks; i++) parts.push(archive(events.slice(i * size, (i + 1) * size)));
  const files = [];
  const place = async (name, part) => { if (storage === 'file') { files.push(path.join(coldDir, name)); await fs.writeFile(files.at(-1), part.bytes); } };
  if (chunks === 1) {
    const [part] = parts, name = `${part.sha256}.jsonl.zst`;
    await place(name, part);
    db.prepare('INSERT INTO session_transcript_cold_archives VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)').run(id, generation, name, part.sha256,
      part.count, part.rawBytes, part.bytes.length, part.lastSeq, storage, storage === 'sqlite' ? part.bytes : null);
  } else {
    const rows = parts.map((part, index) => ({ chunk_index: index, archive_name: `${part.sha256}.jsonl.zst`, archive_sha256: part.sha256,
      first_seq: part.firstSeq, last_seq: part.lastSeq, event_count: part.count, raw_bytes: part.rawBytes, archive_bytes: part.bytes.length }));
    const parent = sha(JSON.stringify(rows.map(row => [row.chunk_index, row.archive_name, row.archive_sha256, row.first_seq, row.last_seq,
      row.event_count, row.raw_bytes, row.archive_bytes])));
    db.prepare('INSERT INTO session_transcript_cold_archives VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)').run(id, generation, `${parent}.jsonl.zst`,
      parent, events.length, rows.reduce((n, row) => n + row.raw_bytes, rows.length - 1), rows.reduce((n, row) => n + row.archive_bytes, 0),
      parts.at(-1).lastSeq, 'file');
    for (const [index, row] of rows.entries()) {
      await place(row.archive_name, parts[index]);
      db.prepare('INSERT INTO session_transcript_cold_archive_chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)').run(id, row.chunk_index,
        row.archive_name, row.archive_sha256, row.first_seq, row.last_seq, row.event_count, row.raw_bytes, row.archive_bytes);
    }
  }
  db.close();
  return { scope: { stateDir, agentId: 'main', sessionKey, sessionId: id }, filename, files };
}
const expected = () => records.map((event, seq) => ({ seq, event }));
const bytes = () => records.reduce((n, event) => n + Buffer.byteLength(JSON.stringify(event)), records.length - 1);

for (const [label, options] of [['a cold file', {}], ['a SQLite cold blob', { storage: 'sqlite' }], ['chunked cold files', { chunks: 2 }]]) {
  test(`navigation-only rows read their payloads from ${label}, read-only and with the stored stats`, async t => {
    const { scope, filename } = await coldFixture(t, options);
    const before = await fs.readFile(filename);
    const evidence = readSqliteArchiveEvidence(scope, true);
    assert.deepEqual(evidence.records, expected());
    assert.deepEqual({ ...evidence.stats }, { eventCount: records.length, maxSeq: records.length - 1, sizeBytes: bytes() });
    assert.deepEqual({ ...readSqliteArchiveEvidence(scope).stats }, { ...evidence.stats });
    assert.deepEqual(await fs.readFile(filename), before);
  });
}

test('a changed, missing or linked cold archive and a mismatched header refuse the evidence', async t => {
  const { scope, files } = await coldFixture(t);
  const [file] = files, original = await fs.readFile(file);
  await fs.writeFile(file, Buffer.concat([original, Buffer.from([0])]));
  assert.throws(() => readSqliteArchiveEvidence(scope, true), /cold transcript archive/u);
  await fs.rm(file);
  assert.throws(() => readSqliteArchiveEvidence(scope, true), /cold transcript archive/u);
  await fs.writeFile(`${file}.real`, original); await fs.symlink(`${file}.real`, file);
  assert.throws(() => readSqliteArchiveEvidence(scope, true), /cold transcript archive/u);
  await fs.rm(file); await fs.rm(`${file}.real`);
  const wrong = archive(records.map((event, seq) => [seq, JSON.stringify(event)]), 'g-other');
  await fs.writeFile(file, wrong.bytes);
  const db = new DatabaseSync(scope.stateDir + '/agents/main/agent/openclaw-agent.sqlite');
  db.prepare('UPDATE session_transcript_cold_archives SET archive_sha256 = ?, archive_bytes = ?').run(wrong.sha256, wrong.bytes.length);
  db.close();
  assert.throws(() => readSqliteArchiveEvidence(scope, true), /cold transcript archive/u);
});

test('malformed hot rows stay refused next to cold storage', async t => {
  const { scope, filename } = await coldFixture(t);
  const db = new DatabaseSync(filename);
  // A row with no payload anywhere: no navigation projection, so it is not a cold row.
  db.exec('DROP TABLE transcript_events; CREATE TABLE transcript_events(session_id TEXT, seq INTEGER, event_json TEXT, event_zstd BLOB, event_utf8_bytes INTEGER, navigation_json TEXT)');
  db.prepare('INSERT INTO transcript_events VALUES (?, 0, ?, NULL, ?, NULL)').run(id, JSON.stringify(records[0]), Buffer.byteLength(JSON.stringify(records[0])));
  db.prepare('INSERT INTO transcript_events VALUES (?, 1, NULL, NULL, 5, NULL)').run(id);
  db.close();
  assert.throws(() => readSqliteArchiveEvidence(scope), /invalid transcript event storage/u);
  // A cold row whose seq the archive does not hold.
  const edit = new DatabaseSync(filename);
  edit.prepare('DELETE FROM transcript_events WHERE seq = 1').run();
  edit.prepare('INSERT INTO transcript_events VALUES (?, 9, NULL, NULL, 5, ?)').run(id, '{"version":1}');
  edit.close();
  assert.throws(() => readSqliteArchiveEvidence(scope, true), /invalid transcript event storage|cold transcript archive/u);
  // Both payload columns set is still refused.
  const both = new DatabaseSync(filename);
  both.prepare('DELETE FROM transcript_events WHERE seq = 9').run();
  both.prepare('INSERT INTO transcript_events VALUES (?, 1, ?, ?, 2, ?)').run(id, '{}', Buffer.from([1]), '{"version":1}');
  both.close();
  assert.throws(() => readSqliteArchiveEvidence(scope), /invalid transcript event storage/u);
});

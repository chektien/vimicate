import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';
import { sqliteHistoryCheck as check } from './sqlite-history-runtime.mjs';

const MAX_BYTES = 32 * 1024 * 1024, MAX_RECORDS = 32_768, MAX_COLD_BYTES = 64 * 1024 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });
function storageLayout(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(transcript_events)').all().map(row => row.name));
  const compressed = columns.has('event_zstd'), length = columns.has('event_utf8_bytes');
  check(columns.has('event_json') && compressed === length, 'invalid transcript event storage');
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name));
  // Stock cold storage (12.6 and later) keeps navigation-only rows whose payload is in a verified cold archive.
  const cold = compressed && columns.has('navigation_json') && tables.has('session_transcript_cold_archives');
  return { compressed, cold, chunks: cold && tables.has('session_transcript_cold_archive_chunks') };
}
function eventStats(db, sessionId, { compressed, cold }) {
  // A row has exactly one stored payload, or none when it is a stock cold row (navigation projection kept).
  const row = db.prepare(compressed ? `SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS maxSeq,
    COALESCE(SUM(event_utf8_bytes), 0) AS bytes,
    COALESCE(SUM(CASE WHEN typeof(event_utf8_bytes) != 'integer' OR event_utf8_bytes < 1
      OR (event_json IS NOT NULL AND event_zstd IS NOT NULL)
      OR (event_json IS NULL AND event_zstd IS NULL AND ${cold ? 'navigation_json IS NULL' : '1'})
      OR (event_json IS NOT NULL AND OCTET_LENGTH(event_json) != event_utf8_bytes)
      THEN 1 ELSE 0 END), 0) AS invalid
    FROM transcript_events WHERE session_id = ?` : `SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS maxSeq,
    COALESCE(SUM(OCTET_LENGTH(event_json)), 0) AS bytes,
    COALESCE(SUM(event_json IS NULL), 0) AS invalid
    FROM transcript_events WHERE session_id = ?`).get(sessionId);
  check(row.invalid === 0 && Number.isSafeInteger(row.bytes), 'invalid transcript event storage');
  return row;
}
function decodeEvent(row, remaining, coldEvents) {
  check(Number.isSafeInteger(row.event_utf8_bytes) && row.event_utf8_bytes > 0
    && row.event_utf8_bytes <= remaining
    && (row.event_json === null || row.event_zstd === null), 'invalid transcript event storage');
  let bytes;
  if (row.event_json !== null) {
    bytes = Buffer.from(row.event_json, 'utf8');
  } else if (row.event_zstd === null) {
    check(coldEvents?.has(row.seq), 'invalid transcript event storage');
    bytes = Buffer.from(coldEvents.get(row.seq), 'utf8');
  } else {
    check(row.event_zstd instanceof Uint8Array, 'invalid transcript event storage');
    bytes = zstdDecompressSync(row.event_zstd, { maxOutputLength: remaining });
  }
  check(bytes.length === row.event_utf8_bytes, 'invalid transcript event storage');
  const json = decoder.decode(bytes);
  return { json, event: JSON.parse(json) };
}
function readEvents(db, scope, sessionId, count, boundMessage, layout) {
  check(count <= MAX_RECORDS, boundMessage);
  const rows = db.prepare(`SELECT seq, event_json, ${layout.compressed ? 'event_zstd, event_utf8_bytes' :
    'NULL AS event_zstd, OCTET_LENGTH(event_json) AS event_utf8_bytes'}
    FROM transcript_events WHERE session_id = ? ORDER BY seq LIMIT 32769`).iterate(sessionId);
  const events = [];
  let bytes = 0, coldEvents;
  for (const row of rows) {
    check(events.length < MAX_RECORDS && row.event_utf8_bytes <= MAX_BYTES - bytes, boundMessage);
    if (layout.cold && row.event_json === null && row.event_zstd === null) coldEvents ??= readColdEvents(db, scope, sessionId, layout);
    const decoded = decodeEvent(row, MAX_BYTES - bytes, coldEvents);
    bytes += row.event_utf8_bytes;
    events.push({ seq: row.seq, ...decoded });
  }
  check(events.length === count, 'invalid transcript event storage');
  return events;
}

const coldError = detail => new Error(`vimicate sqlite history: cold transcript archive ${detail}`);
/** One archive's verified bytes, from its SQLite blob or its file in the agent's sessions/cold directory. */
function coldArchiveBytes(scope, storage, archive) {
  const fail = detail => { throw coldError(`${archive.archive_name} ${detail}`); };
  if (!(Number.isSafeInteger(archive.archive_bytes) && archive.archive_bytes > 0 && archive.archive_bytes <= MAX_COLD_BYTES)) fail('exceeds bounds');
  let bytes;
  if (storage === 'sqlite') {
    if (!(archive.archive_blob instanceof Uint8Array)) fail('is missing');
    bytes = Buffer.from(archive.archive_blob);
  } else {
    if (storage !== 'file' || !/^[a-f0-9]{64}\.jsonl\.zst$/u.test(archive.archive_name)) fail('has invalid storage');
    const dir = path.join(scope.stateDir, 'agents', scope.agentId, 'sessions', 'cold'), file = path.join(dir, archive.archive_name);
    let stat;
    try { stat = fs.lstatSync(file); } catch { fail('is missing or unreadable'); }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== archive.archive_bytes || fs.realpathSync(file) !== file) fail('is not a fixed file of its size');
    bytes = fs.readFileSync(file);
  }
  if (bytes.length !== archive.archive_bytes || crypto.createHash('sha256').update(bytes).digest('hex') !== archive.archive_sha256) fail('failed verification');
  return bytes;
}
/** Stock's chunk rule: contiguous chunks whose metadata digest and sums are the parent's. */
function coldChunks(db, parent, layout) {
  if (!layout.chunks) return [];
  const chunks = db.prepare(`SELECT chunk_index, archive_name, archive_sha256, first_seq, last_seq, event_count, raw_bytes, archive_bytes,
    archive_blob FROM session_transcript_cold_archive_chunks WHERE session_id = ? ORDER BY chunk_index LIMIT 4097`).all(parent.session_id);
  if (chunks.length === 0) return chunks;
  const digest = crypto.createHash('sha256').update(JSON.stringify(chunks.map(c => [c.chunk_index, c.archive_name, c.archive_sha256,
    c.first_seq, c.last_seq, c.event_count, c.raw_bytes, c.archive_bytes]))).digest('hex');
  const sum = key => chunks.reduce((n, c) => n + c[key], 0);
  if (chunks.length > 4096 || chunks.some((c, i) => c.chunk_index !== i || (i > 0 && c.first_seq <= chunks[i - 1].last_seq))
    || sum('event_count') !== parent.event_count || sum('raw_bytes') + chunks.length - 1 !== parent.raw_bytes
    || sum('archive_bytes') !== parent.archive_bytes || chunks.at(-1).last_seq !== parent.last_seq
    || digest !== parent.archive_sha256 || `${digest}.jsonl.zst` !== parent.archive_name) throw coldError('chunk metadata does not match its parent');
  return chunks;
}
/** The decoded events of one archive part, checked against its header and metadata as stock decodes them. */
function decodeColdArchive(bytes, part, parent, events) {
  const fail = () => { throw coldError(`${part.archive_name} does not match its metadata`); };
  const text = zstdDecompressSync(bytes, { maxOutputLength: MAX_COLD_BYTES });
  let header = false, count = 0, raw = -1, last;
  for (const line of decoder.decode(text).split('\n')) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { fail(); }
    if (!header) {
      if (record?.kind !== 'header' || record.version !== 1 || record.sessionId !== parent.session_id || record.generation !== parent.generation) fail();
      header = true;
    } else if (record?.kind === 'header') fail();
    else if (record?.kind === 'event') {
      const { seq, event_json: json } = record.row ?? {};
      if (!Number.isSafeInteger(seq) || typeof json !== 'string' || (last !== undefined && seq <= last)
        || (count === 0 && part.first_seq !== undefined && seq !== part.first_seq)) fail();
      count++; raw += Buffer.byteLength(json) + 1; last = seq;
      check(events.size < MAX_RECORDS, 'imported event bytes exceed bound');
      events.set(seq, json);
    }
  }
  if (!header || count !== part.event_count || last !== part.last_seq || raw !== part.raw_bytes) fail();
}
/** Every cold event of a session, read-only. Stock restores a cold session before it reads it, which writes. */
function readColdEvents(db, scope, sessionId, layout) {
  const parent = db.prepare(`SELECT session_id, generation, archive_name, archive_sha256, event_count, raw_bytes, archive_bytes, last_seq,
    storage, archive_blob FROM session_transcript_cold_archives WHERE session_id = ?`).get(sessionId);
  if (!parent) throw coldError(`for ${sessionId} is missing`);
  const events = new Map();
  const chunks = coldChunks(db, parent, layout);
  for (const part of chunks.length ? chunks : [parent]) decodeColdArchive(coldArchiveBytes(scope, parent.storage, part), part, parent, events);
  return events;
}

/** Exact-2026.8.1 integrity metadata, not a transcript projection. The public
 * raw-events/stats SDK joins a writable lifecycle, so evidence uses a fixed,
 * scoped read-only connection. It never creates, migrates or writes a DB. */
function withEvidenceDatabase({ stateDir, agentId, sessionKey, sessionId }, read) {
  check(typeof stateDir === 'string' && path.isAbsolute(stateDir) && typeof agentId === 'string' && /^[A-Za-z0-9_-]+$/.test(agentId)
    && typeof sessionKey === 'string' && sessionKey.length <= 1024 && sessionKey.length > agentId.length + 7
    && sessionKey.startsWith(`agent:${agentId}:`) && !/[\r\n]/.test(sessionKey)
    && typeof sessionId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(sessionId), 'invalid evidence scope');
  const filename = path.join(stateDir, 'agents', agentId, 'agent', 'openclaw-agent.sqlite');
  const before = fs.lstatSync(filename);
  check(before.isFile() && !before.isSymbolicLink() && fs.realpathSync(filename) === filename, 'database path is not fixed');
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    db.exec('BEGIN');
    const result = read(db, storageLayout(db));
    db.exec('COMMIT');
    const after = fs.lstatSync(filename);
    check(after.dev === before.dev && after.ino === before.ino && !after.isSymbolicLink(), 'database replaced during verification');
    return result;
  } finally { db.close(); }
}
export function readSqliteArchiveEvidence(scope, includeRecords = false) {
  const { sessionKey, sessionId } = scope;
  return withEvidenceDatabase(scope, (db, layout) => {
    // Matches native JSONL-accounting bytes: UTF-8 JSON plus inter-row newlines.
    const owned = db.prepare('SELECT 1 FROM session_windows WHERE session_key = ? AND session_id = ?').get(sessionKey, sessionId);
    const size = owned ? eventStats(db, sessionId, layout) : { count: 0, maxSeq: 0, bytes: 0 };
    const stats = { eventCount: size.count, maxSeq: size.maxSeq,
      sizeBytes: size.bytes + Math.max(size.count - 1, 0) };
    const records = [];
    if (includeRecords) {
      check(stats.eventCount <= MAX_RECORDS && stats.sizeBytes <= MAX_BYTES, 'imported event bytes exceed bound');
      if (owned) for (const row of readEvents(db, scope, sessionId, size.count, 'imported event bytes exceed bound', layout))
        records.push({ seq: row.seq, event: row.event });
    }
    return { stats, records };
  });
}

/** Native previous_session_id is ancestry, not permission to concatenate.
 * Rewind/switch copies every non-header event at its original seq, then adds a
 * leaf control. Suppress that predecessor only after exact prefix proof. */
export function readSqliteNativeSegments(scope, anchorSessionId) {
  return withEvidenceDatabase(scope, (db, layout) => {
    const window = db.prepare('SELECT session_key, previous_session_id FROM session_windows WHERE session_id = ?');
    const seen = new Set(), segments = [];
    let id = scope.sessionId;
    for (let depth = 0; depth < 128; depth++) {
      check(!seen.has(id), 'native ancestry cycle'); seen.add(id);
      const row = window.get(id);
      check(row?.session_key === scope.sessionKey, 'native ancestor belongs to another route or is missing');
      const size = eventStats(db, id, layout);
      check(size.count <= MAX_RECORDS && size.bytes <= MAX_BYTES, 'native ancestry exceeds bounds');
      if (id === anchorSessionId) return segments.reverse();
      const previous = row.previous_session_id;
      if (!previous) {
        check(anchorSessionId === undefined, 'import anchor changed without native ancestry');
        return segments.reverse();
      }
      check(window.get(previous)?.session_key === scope.sessionKey, 'native ancestor belongs to another route or is missing');
      const priorSize = eventStats(db, previous, layout);
      check(priorSize.count <= MAX_RECORDS && priorSize.bytes <= MAX_BYTES, 'native ancestry exceeds bounds');
      const current = readEvents(db, scope, id, size.count, 'native ancestry exceeds bounds', layout);
      const prior = readEvents(db, scope, previous, priorSize.count, 'native ancestry exceeds bounds', layout);
      const bySeq = new Map(current.map(event => [event.seq, event.json]));
      const ids = new Set(current.map(row => row.event?.id).filter(value => value != null));
      const body = prior.filter(row => row.event?.type !== 'session');
      check(body.every(row => typeof row.event?.type === 'string'), 'invalid transcript event storage');
      const isCopy = body.length > 0 && body.every(row => bySeq.get(row.seq) === row.json);
      check(isCopy || !body.some(row => row.event?.id != null && ids.has(row.event.id)), 'native ancestry has unproven partial overlap');
      if (!isCopy && body.length > 0) segments.push(previous);
      id = previous;
    }
    throw new Error('native ancestry exceeds window bound');
  });
}

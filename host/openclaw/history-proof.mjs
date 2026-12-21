import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
import { loadSqliteHistoryRuntime, sqliteHistoryRevision } from './sqlite-history-runtime.mjs';
import { visibleSession } from './session-billing.mjs';

/**
 * Read-only completeness proof for `chat.history` (BUG-337). For each visible,
 * idle session it answers an opaque digest over everything a 2026.12.7, 2026.12.10, 2026.12.11,
 * 2026.12.13, 2026.12.14 or 2026.12.15 history read composes that can change a question, a final, an edit, a compaction or a
 * deletion: the stock transcript watermark (rewrite generation and newest
 * sequence), the session's transcript row count, its event identities, its
 * window row and transcript clocks, its retained pending inputs, the session
 * entry fields history reads by (start time, lifecycle revision and model
 * selection, with the described row's effective model) and, for a Claude CLI
 * binding, the binding and the identity of the external JSONL the Gateway
 * merges. Equal digests for one session generation mean a history read taken
 * after the first digest is still complete. No message body is read.
 *
 * Audited against OpenClaw 2026.12.7, 2026.12.10, 2026.12.11, 2026.12.13, 2026.12.14 and 2026.12.15. 12.10 keeps the agent
 * database schema byte for byte and the chat.history composition apart from one
 * new input, the withheld failure notice, which is covered below. 12.11 keeps
 * the 12.10 history handler, failure notice writer and withholding owners equal
 * apart from chunk names. 12.13 keeps the tables read here, the writers of the
 * rewrite generation and the page composition. Its handler adds to a page only
 * for a run in progress (the native reply prefix of the live snapshot,
 * openclaw#211265), which gets no proof, and the withholding helpers move file
 * with the same bytes. An ACP turn now stores its tool calls as transcript rows,
 * which move the event count like any other row. 12.14 keeps the same tables,
 * the history handler's statements and the withholding helpers' bytes. Its
 * changes on this path page the startup session list, delete or reset only the
 * exact key a caller names (openclaw#223781) and add one stored entry field
 * (`ultrafastFallbackNotice`) that the proof does not read. 12.15 advances the
 * agent database schema from 47 to 48 with additive trajectory archive and
 * cold-cleanup tables while keeping every table and column read here unchanged.
 * Its history handler skips live pending inputs and in-flight snapshots only
 * when reading a retained transcript, leaving ordinary current-session reads
 * equal to 12.14, and the withholding helpers keep their exact bodies. Any other runtime answers
 * UNAVAILABLE until its history composition is audited and listed.
 *
 * Any doubt answers no proof for that key, never a guess: a hidden, missing,
 * replaced or incognito session, a run in progress, a queued input (its queued
 * and steer state live in memory), a watermark or description that moved while
 * reading, a withheld failure notice, an unexpected storage layout or an
 * unresolvable CLI transcript. It
 * never writes and returns no paths, counts or error text.
 */
export const HISTORY_PROOF_METHOD = 'vimicate.history.proof';
export const HISTORY_PROOF_SCHEMA = 1;
export const HISTORY_PROOF_UNAVAILABLE = 'History proof unavailable.';
export const MAX_PROOF_ROUTES = 32;
/** Runtimes whose `chat.history` composition this proof was audited against. */
export const HISTORY_PROOF_AUDITED_RUNTIMES = Object.freeze(['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);
/** A failed load (unaudited runtime, closure or pin mismatch) is not retried for this long, so no call re-hashes the closure. */
export const FAILED_LOAD_RETRY_MS = 60_000;
const ROUTE = /^agent:([A-Za-z0-9_-]+):.+$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_PENDING_ROWS = 256;
const MAX_PROJECT_DIRS = 4096;
export const CLI_PATH_CACHE_MS = 60_000;
const CLAUDE_CLI = 'claude-cli';
const plain = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** JSON with sorted object keys, so equal bindings hash equally whatever their insertion order. */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (plain(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** Idle for this caller: described, with a concrete generation and no run in progress. */
export function idleGeneration(session) {
  if (!plain(session) || typeof session.sessionId !== 'string' || !UUID.test(session.sessionId)) return undefined;
  if (session.hasActiveRun !== false || session.status === 'running' || session.activeRunId
    || (Array.isArray(session.activeRunIds) && session.activeRunIds.length > 0)) return undefined;
  return session.sessionId.toLowerCase();
}

/**
 * One read-only snapshot of the session's rows in the agent database. Throws on
 * any unexpected layout. Returns undefined when the window belongs to another
 * route or a queued input exists.
 */
export function readProofSnapshot(db, { sessionKey, sessionId }) {
  const window = db.prepare(`SELECT session_key, transcript_updated_at, row_transcript_updated_at
    FROM session_windows WHERE session_id = ?`).get(sessionId);
  if (!window || window.session_key !== sessionKey) return undefined;
  // Index-only aggregates. Summing payload bytes reads every row page (4 s cold on a 99k-event session).
  // A rewrite that changes reply text (suffix replacement, deletion, compaction) moves the count, the newest
  // sequence or the rewrite generation. Stock keeps the rewrite generation for an admission-preserving rewrite
  // (steer target, model prompt projection, CLI identity on a delivery mirror), which changes no reply text, and
  // moves the window's transcript clock below unless its caller opts out.
  const events = db.prepare(`SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS maxSeq
    FROM transcript_events WHERE session_id = ?`).get(sessionId);
  const rewrite = db.prepare('SELECT generation FROM transcript_rewrite_watermarks WHERE session_id = ?').get(sessionId);
  const identities = db.prepare(`SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS maxSeq
    FROM transcript_event_identities WHERE session_id = ?`).get(sessionId);
  const cold = db.prepare(`SELECT generation, last_seq, event_count, archive_sha256 FROM session_transcript_cold_archives
    WHERE session_id = ?`).get(sessionId);
  const pending = db.prepare(`SELECT seq, input_id, state, end_cause, consumed_event_id, lifecycle_generation, accepted_at
    FROM session_pending_inputs WHERE session_key = ? AND session_id = ? ORDER BY seq LIMIT ${MAX_PENDING_ROWS + 1}`).all(sessionKey, sessionId);
  if (pending.length > MAX_PENDING_ROWS) throw new Error('too many pending inputs');
  if (pending.some(row => row.state !== 'interrupted' && row.state !== 'cancelled')) return undefined;
  return {
    window: [window.transcript_updated_at, window.row_transcript_updated_at],
    events: [events.count, events.maxSeq],
    rewrite: rewrite?.generation ?? null,
    identities: [identities.count, identities.maxSeq],
    cold: cold ? [cold.generation, cold.last_seq, cold.event_count, cold.archive_sha256] : null,
    pending: pending.map(row => [row.seq, row.input_id, row.state, row.end_cause, row.consumed_event_id, row.lifecycle_generation, row.accepted_at]),
  };
}

/**
 * Opens the agent's database read-only once per agent and call, as the
 * evidence reader does: a fixed regular file, never created or migrated. Every
 * snapshot runs in its own read transaction.
 */
export function createProofDatabases(stateDir, { Database = DatabaseSync } = {}) {
  const open = new Map();
  return {
    snapshot(agentId, scope) {
      let db = open.get(agentId);
      if (!db) {
        const filename = path.join(stateDir, 'agents', agentId, 'agent', 'openclaw-agent.sqlite');
        const stat = fs.lstatSync(filename);
        if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(filename) !== filename) throw new Error('database path is not fixed');
        db = new Database(filename, { readOnly: true });
        open.set(agentId, db);
      }
      db.exec('BEGIN');
      try { return readProofSnapshot(db, scope); } finally { db.exec('COMMIT'); }
    },
    close() { for (const db of open.values()) db.close(); open.clear(); },
  };
}

/** Stock 12.7 `resolveClaudeCliProjectsDir()` with no argument. */
export function claudeProjectsDir(env = process.env) {
  const configured = env.CLAUDE_CONFIG_DIR?.trim();
  const base = configured ? path.resolve(configured) : path.join(env.HOME || os.homedir(), '.claude');
  return path.join(base.normalize('NFC'), 'projects');
}

/** The Claude CLI session ids a 12.7 history read could merge: the bound one and any legacy id. */
export function claudeCliSessionIds(entry) {
  const ids = [];
  for (const field of ['cliSessionBindings', 'cliSessionIds']) {
    const map = entry?.[field];
    if (!plain(map)) continue;
    for (const [provider, value] of Object.entries(map)) {
      if (provider.trim().toLowerCase() !== CLAUDE_CLI) continue;
      const id = field === 'cliSessionBindings' ? value?.sessionId : value;
      if (typeof id === 'string' && id.trim()) ids.push(id.trim());
    }
  }
  return [...new Set(ids)];
}

/**
 * The identity of each external transcript, as stock finds it: `<id>.jsonl` in
 * one directory under the projects directory. Answers undefined (no proof) when
 * an id is unsafe, no file or more than one file matches, or the directory
 * cannot be listed. A found path is reused for up to a minute while it still
 * resolves to a file. Only `stat` is used, never the file's contents. The
 * identity matches stock's own key for the file: its real path with
 * `dev:ino:size:mtimeMs:ctimeMs`.
 */
export function createCliTranscriptWitness({ projectsDir = () => claudeProjectsDir(), now = () => Date.now(), fsp = fs.promises } = {}) {
  const found = new Map();
  async function locate(root, id) {
    const cached = found.get(id);
    if (cached && cached.root === root && now() - cached.at < CLI_PATH_CACHE_MS) {
      const stat = await fsp.stat(cached.file).catch(() => undefined);
      if (stat?.isFile()) return { file: cached.file, stat };
    }
    found.delete(id);
    const entries = await fsp.readdir(root, { withFileTypes: true });
    if (entries.length > MAX_PROJECT_DIRS) throw new Error('too many Claude project directories');
    const matches = [];
    for (let at = 0; at < entries.length; at += 16) {
      const batch = await Promise.all(entries.slice(at, at + 16).map(async entry => {
        if (!entry.isDirectory()) return undefined;
        const file = path.resolve(root, entry.name, `${id}.jsonl`);
        const stat = await fsp.stat(file).catch(() => undefined);
        return stat?.isFile() ? { file, stat } : undefined;
      }));
      matches.push(...batch.filter(Boolean));
    }
    if (matches.length !== 1) return undefined;
    found.set(id, { root, file: matches[0].file, at: now() });
    if (found.size > 512) found.delete(found.keys().next().value);
    return matches[0];
  }
  return async entry => {
    const bindings = { cliSessionBindings: entry?.cliSessionBindings ?? null, cliSessionIds: entry?.cliSessionIds ?? null };
    const ids = claudeCliSessionIds(entry);
    if (ids.length === 0) return { binding: stableJson(bindings), files: [] };
    const root = projectsDir();
    const files = [];
    for (const id of ids) {
      if (id === '.' || id === '..' || path.isAbsolute(id) || id.includes('/') || id.includes('\\')) return undefined;
      const match = await locate(root, id);
      if (!match) return undefined;
      const real = await fsp.realpath(match.file);
      const stat = await fsp.stat(real);
      if (!stat.isFile()) return undefined;
      files.push([id, real, String(stat.dev), String(stat.ino), stat.size, stat.mtimeMs, stat.ctimeMs]);
    }
    return { binding: stableJson(bindings), files };
  };
}

/**
 * The session fields a 12.7 history read depends on beyond its rows: the start
 * time (announce pairs before it are dropped, and the merged CLI index is keyed
 * on it), the lifecycle revision (stock's own "session changed while reading"
 * check), and the model selection, since the CLI merge is skipped when the
 * session's provider is neither `claude-cli` nor `anthropic`. The described
 * row's model is the effective one, so a changed configured default moves it
 * too. From 2026.12.10 the last run and its error are inputs as well: stock
 * withholds that run's failure notice while its failure presentation is pending
 * in memory (`pendingSessionFailure`), and the history read checks both fields
 * did not change while it read.
 */
export function sessionHistoryInputs(entry, described) {
  const pick = (value, names) => names.map(name => value?.[name] ?? null);
  return stableJson([pick(entry, ['sessionStartedAt', 'lifecycleRevision', 'modelProvider', 'model', 'providerOverride', 'modelOverride',
    'modelOverrideSource', 'modelOverrideRouteResolution', 'lastRunId', 'lastRunError']),
  pick(described, ['modelProvider', 'model', 'sessionModelRevision', 'lastRunError'])]);
}

/** The run statuses stock records a failure notice for (`failed` and `timeout`). */
const FAILED_STATUSES = new Set(['failed', 'timeout']);

/**
 * True while stock 2026.12.10, 2026.12.11, 2026.12.13, 2026.12.14 or 2026.12.15 withholds the
 * last run's failure notice. The described row carries the entry's `lastRunError` except during a
 * pending failure presentation, when it is blank. Held in memory, so no row
 * moves when it settles and the notice appears. Any mismatch answers no proof.
 * 12.11 passes a native harness's own failure reason as the public notice
 * (openclaw#217974), which becomes both the notice text and `lastRunError`, so
 * more failures carry a summary. The withholding itself is unchanged there and in
 * 2026.12.13, where a failure with an observed provider code or reason is also
 * worded from it. 2026.12.14 keeps the 12.13 owners byte for byte, and 2026.12.15
 * keeps the withholding helpers and terminal-status owner unchanged.
 */
export function failureNoticeWithheld(entry, described) {
  if (stableJson(entry?.lastRunError ?? null) !== stableJson(described?.lastRunError ?? null)) return true;
  // A failed or timed out run with no error summary still gets a withheld notice, but stock blanks nothing on the row
  // then, so the two agree. Refuse whenever the last run failed or timed out without a summary.
  const failed = FAILED_STATUSES.has(entry?.status) || FAILED_STATUSES.has(described?.status);
  return failed && !entry?.lastRunError;
}

/**
 * The proof of one key, or undefined. `describe` is native `sessions.describe`
 * for the original caller. `readWatermark` is the stock accessor. Both bracket
 * the snapshot and the CLI witness, so a change during the read refuses.
 */
export async function proveSession({ sessionKey, describe, options, getSessionEntry, readWatermark, snapshot, cliWitness, current }) {
  const agentId = ROUTE.exec(sessionKey)[1];
  const described = await visibleSession(describe, options, sessionKey);
  const before = idleGeneration(described);
  current();
  if (!before) return undefined;
  const entry = await getSessionEntry({ agentId, sessionKey });
  current();
  if (!plain(entry) || typeof entry.sessionId !== 'string' || entry.sessionId.toLowerCase() !== before || entry.incognito === true
    || failureNoticeWithheld(entry, described)) return undefined;
  const scope = { agentId, sessionKey, sessionId: before };
  const first = sqliteHistoryRevision(readWatermark(scope));
  const rows = snapshot(agentId, scope);
  if (!rows) return undefined;
  const cli = await cliWitness(entry);
  current();
  if (!cli) return undefined;
  const second = sqliteHistoryRevision(readWatermark(scope));
  const redescribed = await visibleSession(describe, options, sessionKey);
  const after = idleGeneration(redescribed);
  current();
  const inputs = sessionHistoryInputs(entry, described);
  if (first !== second || after !== before || sessionHistoryInputs(entry, redescribed) !== inputs) return undefined;
  return { sessionId: before, proof: digest([HISTORY_PROOF_SCHEMA, before, first, rows, cli, inputs]) };
}

/** Up to 32 routes per call, one at a time with a turn yielded between them. */
export function createHistoryProofReader({ describe, getSessionEntry, readWatermark, openDatabases, cliWitness }) {
  return async options => {
    const { params, respond, signal } = options;
    const keys = params?.routes;
    if (!plain(params) || Object.keys(params).some(name => name !== 'routes') || !Array.isArray(keys) || keys.length === 0
      || keys.length > MAX_PROOF_ROUTES || !keys.every(key => typeof key === 'string' && key.length <= 1024 && !/[\r\n]/u.test(key) && ROUTE.test(key))) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: `${HISTORY_PROOF_METHOD} takes 1 to ${MAX_PROOF_ROUTES} canonical session routes.` });
      return;
    }
    const current = () => {
      signal?.throwIfAborted();
      if (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority()) throw new Error('Gateway read authority retired.');
    };
    const databases = openDatabases();
    const sessions = [];
    try {
      for (const sessionKey of new Set(keys)) {
        current();
        let proved;
        try {
          proved = await proveSession({ sessionKey, describe, options, getSessionEntry, readWatermark, cliWitness, current,
            snapshot: (agentId, scope) => databases.snapshot(agentId, scope) });
        } catch (error) {
          // A retired caller stops the whole call. Anything else refuses this key only.
          if (signal?.aborted || (options.hasCurrentClientAuthority && !options.hasCurrentClientAuthority())) throw error;
          proved = undefined;
        }
        sessions.push(proved ? { sessionKey, ...proved } : { sessionKey });
        await yieldTurn();
      }
    } finally { databases.close(); }
    current();
    respond(true, { schemaVersion: HISTORY_PROOF_SCHEMA, sessions }, undefined);
  };
}

/** Throws unless the package is an audited OpenClaw runtime. */
export async function assertAuditedHistoryProofRuntime(packageRoot, audited = HISTORY_PROOF_AUDITED_RUNTIMES) {
  const info = JSON.parse(await fs.promises.readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  if (info?.name !== 'openclaw' || !audited.includes(info.version)) throw new Error('history proof: runtime not audited');
}

/** Failures answer one fixed message: no error text, path or count leaves the host. */
export function registerHistoryProof(api, { packageRoot, stateDir, loadRunTruth = loadSessionRunTruthRuntime, loadHistoryRuntime = loadSqliteHistoryRuntime,
  createWitness = createCliTranscriptWitness, audited = HISTORY_PROOF_AUDITED_RUNTIMES, now = () => Date.now() }) {
  if (typeof stateDir !== 'string' || !path.isAbsolute(stateDir)) throw new Error('history proof: absolute state directory required');
  const cliWitness = createWitness();
  let pending, failedAt;
  const load = () => {
    if (failedAt !== undefined && now() - failedAt < FAILED_LOAD_RETRY_MS) return Promise.reject(new Error('history proof unavailable'));
    pending ??= assertAuditedHistoryProofRuntime(packageRoot, audited)
      .then(() => Promise.all([loadRunTruth(packageRoot), loadHistoryRuntime(packageRoot)]))
      .then(([{ describe }, { readRevision }]) => {
        if (typeof describe !== 'function' || typeof readRevision !== 'function') throw new Error('history proof read ports unavailable');
        return createHistoryProofReader({
          describe,
          getSessionEntry: params => api.runtime.agent.session.getSessionEntryAsync(params),
          readWatermark: ({ agentId, sessionKey, sessionId }) => readRevision({ agentId, sessionKey, sessionId,
            storePath: path.join(stateDir, 'agents', agentId, 'sessions', 'sessions.json'), env: process.env }),
          openDatabases: () => createProofDatabases(stateDir),
          cliWitness,
        });
      })
      // A failed load answers UNAVAILABLE without retrying for a minute, then loads again.
      .then(reader => { failedAt = undefined; return reader; }, error => { pending = undefined; failedAt = now(); throw error; });
    return pending;
  };
  api.registerGatewayMethod(HISTORY_PROOF_METHOD, async options => {
    try {
      await (await load())(options);
    } catch {
      options.respond(false, undefined, { code: 'UNAVAILABLE', message: HISTORY_PROOF_UNAVAILABLE });
    }
  }, { scope: 'operator.read' });
}

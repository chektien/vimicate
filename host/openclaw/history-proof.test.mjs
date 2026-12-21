import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  FAILED_LOAD_RETRY_MS, HISTORY_PROOF_AUDITED_RUNTIMES, HISTORY_PROOF_METHOD, HISTORY_PROOF_UNAVAILABLE, MAX_PROOF_ROUTES, claudeCliSessionIds,
  claudeProjectsDir, createCliTranscriptWitness, createHistoryProofReader, createProofDatabases, proveSession, readProofSnapshot, registerHistoryProof, stableJson,
} from './history-proof.mjs';

const KEY = 'agent:main:vimicate:notes';
const SID = '0b1c2d3e-4f50-4a61-8b72-9c8d7e6f5a40';
const OTHER = '1b1c2d3e-4f50-4a61-8b72-9c8d7e6f5a41';

/** The 12.7 columns the proof reads, nothing more. */
function createSchema(db) {
  db.exec(`CREATE TABLE session_windows (session_id TEXT PRIMARY KEY, session_key TEXT NOT NULL, transcript_updated_at INTEGER, row_transcript_updated_at INTEGER);
    CREATE TABLE transcript_events (session_id TEXT NOT NULL, seq INTEGER NOT NULL, event_json TEXT, event_zstd BLOB, event_utf8_bytes INTEGER, PRIMARY KEY (session_id, seq));
    CREATE TABLE transcript_rewrite_watermarks (session_id TEXT PRIMARY KEY, generation TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE transcript_event_identities (session_id TEXT NOT NULL, event_id TEXT NOT NULL, seq INTEGER NOT NULL, message_idempotency_key TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (session_id, event_id));
    CREATE TABLE session_transcript_cold_archives (session_id TEXT PRIMARY KEY, generation TEXT, last_seq INTEGER, event_count INTEGER, archive_sha256 TEXT);
    CREATE TABLE session_pending_inputs (seq INTEGER PRIMARY KEY AUTOINCREMENT, input_id TEXT NOT NULL UNIQUE, session_key TEXT NOT NULL, session_id TEXT NOT NULL,
      message_json TEXT NOT NULL, lifecycle_generation TEXT NOT NULL, state TEXT NOT NULL, accepted_at INTEGER NOT NULL, consumed_event_id TEXT, end_cause TEXT);`);
  db.prepare('INSERT INTO session_windows VALUES (?, ?, 10, 10)').run(SID, KEY);
  db.prepare('INSERT INTO transcript_events (session_id, seq, event_json) VALUES (?, 1, ?)').run(SID, '{"type":"message","role":"user"}');
}

function database(t) {
  const db = new DatabaseSync(':memory:');
  createSchema(db);
  t.after(() => db.close());
  return db;
}
const snap = db => readProofSnapshot(db, { sessionKey: KEY, sessionId: SID });

test('every covered source moves the snapshot, and nothing else does', t => {
  const db = database(t);
  const base = JSON.stringify(snap(db));
  const changes = {
    'appended row': () => db.prepare('INSERT INTO transcript_events (session_id, seq, event_json) VALUES (?, 2, ?)').run(SID, '{"type":"message","role":"assistant"}'),
    'deleted row': () => db.prepare('DELETE FROM transcript_events WHERE seq = 1').run(),
    'rewrite generation': () => db.prepare('INSERT INTO transcript_rewrite_watermarks VALUES (?, ?, 1)').run(SID, 'g2'),
    'event identity': () => db.prepare('INSERT INTO transcript_event_identities VALUES (?, ?, 1, ?, 5)').run(SID, 'e1', 'idem'),
    // An in-place edit is witnessed by the rewrite generation stock bumps with it, not by payload bytes.
    'window transcript clock': () => db.prepare('UPDATE session_windows SET transcript_updated_at = 11').run(),
    'cold archive': () => db.prepare('INSERT INTO session_transcript_cold_archives VALUES (?, ?, 1, 1, ?)').run(SID, 'g', 'abc'),
    'cancelled pending input': () => db.prepare(`INSERT INTO session_pending_inputs (input_id, session_key, session_id, message_json, lifecycle_generation, state, accepted_at)
      VALUES ('i1', ?, ?, '{}', 'l', 'cancelled', 1)`).run(KEY, SID),
  };
  for (const [label, change] of Object.entries(changes)) {
    db.exec('SAVEPOINT s');
    change();
    assert.notEqual(JSON.stringify(snap(db)), base, label);
    db.exec('ROLLBACK TO s; RELEASE s');
    assert.equal(JSON.stringify(snap(db)), base, `${label} rolled back`);
  }
  // Another session's rows and a pending input's message body are not part of this session's proof.
  db.prepare('INSERT INTO session_windows VALUES (?, ?, 1, 1)').run(OTHER, KEY);
  db.prepare('INSERT INTO transcript_events (session_id, seq, event_json) VALUES (?, 9, ?)').run(OTHER, '{}');
  assert.equal(JSON.stringify(snap(db)), base);
  db.prepare(`INSERT INTO session_pending_inputs (input_id, session_key, session_id, message_json, lifecycle_generation, state, accepted_at)
    VALUES ('i2', ?, ?, '{"a":1}', 'l', 'interrupted', 1)`).run(KEY, SID);
  const withInput = JSON.stringify(snap(db));
  db.prepare("UPDATE session_pending_inputs SET message_json = '{\"a\":2}' WHERE input_id = 'i2'").run();
  assert.equal(JSON.stringify(snap(db)), withInput);
  assert.ok(!withInput.includes('"a"'), 'no message body enters the proof');
});

test('a queued input, a window of another route or an unknown layout gives no snapshot', t => {
  const db = database(t);
  db.prepare(`INSERT INTO session_pending_inputs (input_id, session_key, session_id, message_json, lifecycle_generation, state, accepted_at)
    VALUES ('q', ?, ?, '{}', 'l', 'queued', 1)`).run(KEY, SID);
  assert.equal(snap(db), undefined);
  assert.equal(readProofSnapshot(db, { sessionKey: 'agent:main:other', sessionId: SID }), undefined);
  assert.equal(readProofSnapshot(db, { sessionKey: KEY, sessionId: OTHER }), undefined);
  db.exec('DROP TABLE transcript_event_identities');
  assert.throws(() => readProofSnapshot(db, { sessionKey: KEY, sessionId: SID }));
});

test('the agent database opens read-only from its fixed path and refuses a link', t => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-proof-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const dir = path.join(fs.realpathSync(state), 'agents', 'main', 'agent');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'openclaw-agent.sqlite');
  const writer = new DatabaseSync(file);
  createSchema(writer);
  writer.close();
  const databases = createProofDatabases(fs.realpathSync(state));
  try {
    assert.deepEqual(databases.snapshot('main', { sessionKey: KEY, sessionId: SID }).events, [1, 1]);
    assert.equal(databases.snapshot('main', { sessionKey: 'agent:main:x', sessionId: SID }), undefined);
    assert.throws(() => databases.snapshot('other', { sessionKey: KEY, sessionId: SID }), /ENOENT/);
  } finally { databases.close(); }
  // Opened read-only: a writable handle is never created (Fable S5 H23).
  const opened = [];
  class Spy extends DatabaseSync { constructor(name, options) { super(name, options); opened.push(options); } }
  const spied = createProofDatabases(fs.realpathSync(state), { Database: Spy });
  try { spied.snapshot('main', { sessionKey: KEY, sessionId: SID }); } finally { spied.close(); }
  assert.deepEqual(opened, [{ readOnly: true }]);
  fs.renameSync(file, `${file}.real`);
  fs.symlinkSync(`${file}.real`, file);
  const linked = createProofDatabases(fs.realpathSync(state));
  assert.throws(() => linked.snapshot('main', { sessionKey: KEY, sessionId: SID }), /not fixed/);
  linked.close();
});

function cliFixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-proof-cli-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const projects = path.join(home, 'projects');
  fs.mkdirSync(path.join(projects, '-Users-x-notes'), { recursive: true });
  fs.mkdirSync(path.join(projects, '-Users-x-other'), { recursive: true });
  return { projects, file: path.join(projects, '-Users-x-notes', 'cli-1.jsonl') };
}
const cliEntry = (id = 'cli-1') => ({ sessionId: SID, cliSessionBindings: { 'claude-cli': { sessionId: id, transcriptCursor: { runId: 'r' } } } });

test('a Claude CLI binding is witnessed by its external transcript identity, never its contents', async t => {
  const { projects, file } = cliFixture(t);
  let clock = 0;
  const witness = createCliTranscriptWitness({ projectsDir: () => projects, now: () => clock });
  fs.writeFileSync(file, '{"type":"user"}\n');
  const first = await witness(cliEntry());
  assert.equal(first.files.length, 1);
  assert.ok(!JSON.stringify(first).includes('"type"'));
  assert.deepEqual(await witness(cliEntry()), first);
  // A line appended mid-turn (an ask_user call, an interim) moves the witness.
  fs.appendFileSync(file, '{"type":"assistant"}\n');
  assert.notDeepEqual(await witness(cliEntry()), first);
  // A changed binding moves it too.
  const moved = await witness(cliEntry());
  assert.notEqual((await witness({ ...cliEntry(), cliSessionBindings: { 'claude-cli': { sessionId: 'cli-1', transcriptCursor: { runId: 's' } } } })).binding, moved.binding);
  // Missing, duplicated or unsafe transcripts give no witness.
  assert.equal(await witness(cliEntry('cli-2')), undefined);
  fs.writeFileSync(path.join(projects, '-Users-x-other', 'cli-1.jsonl'), '');
  clock += 60_000;
  assert.equal(await witness(cliEntry()), undefined);
  assert.equal(await witness(cliEntry('../x')), undefined);
  // Without a CLI binding there is nothing to stat.
  assert.deepEqual((await witness({ sessionId: SID })).files, []);
  // An unreadable projects directory refuses the proof (the reader turns the throw into no proof).
  const gone = createCliTranscriptWitness({ projectsDir: () => path.join(projects, 'missing') });
  await assert.rejects(gone(cliEntry()));
});

test('a cached transcript path is rechecked each call and rescanned once it is gone', async t => {
  const { projects, file } = cliFixture(t);
  const witness = createCliTranscriptWitness({ projectsDir: () => projects, now: () => 0 });
  fs.writeFileSync(file, 'a');
  assert.ok(await witness(cliEntry()));
  fs.rmSync(file);
  assert.equal(await witness(cliEntry()), undefined);
  const moved = path.join(projects, '-Users-x-other', 'cli-1.jsonl');
  fs.writeFileSync(moved, 'a');
  assert.equal((await witness(cliEntry())).files[0][4], 1);
});

test('the transcript identity matches stock: real path, dev, ino, size, mtime and ctime (Fable M1)', async t => {
  const { projects, file } = cliFixture(t);
  const witness = createCliTranscriptWitness({ projectsDir: () => projects, now: () => 0 });
  fs.writeFileSync(file, 'a');
  // A fixed whole-second mtime, so only ctime can differ below.
  fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  const first = await witness(cliEntry());
  assert.equal(first.files[0][1], fs.realpathSync(file));
  // A metadata change alone (a permission change moves ctime, not mtime or size) moves it.
  await new Promise(resolve => setTimeout(resolve, 20));
  fs.chmodSync(file, 0o600);
  fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  const second = await witness(cliEntry());
  assert.deepEqual([second.files[0][4], second.files[0][5]], [first.files[0][4], first.files[0][5]], 'same size and mtime');
  assert.notDeepEqual(second, first);
});

test('an unsafe CLI session id is refused before any filesystem access (Fable S5 H26)', async t => {
  const { projects } = cliFixture(t);
  const calls = [];
  const spy = Object.fromEntries(['readdir', 'stat', 'realpath'].map(name => [name, (...args) => { calls.push(name); return fs.promises[name](...args); }]));
  const witness = createCliTranscriptWitness({ projectsDir: () => projects, now: () => 0, fsp: spy });
  for (const id of ['.', '..', '../x', '/abs', 'a/b', 'a\\b']) assert.equal(await witness(cliEntry(id)), undefined, id);
  assert.deepEqual(calls, []);
});

test('stock resolution rules: projects directory and session ids', () => {
  assert.equal(claudeProjectsDir({ HOME: '/h' }), '/h/.claude/projects');
  assert.equal(claudeProjectsDir({ HOME: '/h', CLAUDE_CONFIG_DIR: ' /c ' }), '/c/projects');
  assert.deepEqual(claudeCliSessionIds({ cliSessionBindings: { 'Claude-CLI': { sessionId: 'a' }, codex: { sessionId: 'z' } }, cliSessionIds: { 'claude-cli': 'b' } }), ['a', 'b']);
  assert.equal(stableJson({ b: 1, a: [{ d: 1, c: 2 }] }), '{"a":[{"c":2,"d":1}],"b":1}');
});

function harness(overrides = {}) {
  const state = { session: { key: KEY, sessionId: SID, hasActiveRun: false, status: 'done' }, entry: { sessionId: SID }, watermark: { generation: 'g', maxSeq: 1 },
    rows: { events: [1, 1, 10] }, cli: { binding: '{}', files: [] }, describes: 0, ...overrides };
  const describe = async ({ params, respond }) => {
    state.describes += 1;
    state.onDescribe?.(state.describes);
    const session = typeof state.session === 'function' ? state.session(params.key) : state.session;
    if (session === 'hidden') respond(false, undefined, { code: 'NOT_FOUND' });
    else respond(true, { session });
  };
  const deps = {
    describe,
    getSessionEntry: async () => state.entry,
    readWatermark: () => (typeof state.watermark === 'function' ? state.watermark() : state.watermark),
    snapshot: () => (typeof state.rows === 'function' ? state.rows() : state.rows),
    cliWitness: async () => state.cli,
  };
  const prove = () => proveSession({ sessionKey: KEY, options: {}, current: () => undefined, ...deps });
  return { state, deps, prove };
}

test('the session start, lifecycle revision and model selection each move the proof on their own (Fable S2, r2 SF4)', async () => {
  const { state, prove } = harness();
  const first = await prove();
  // One input at a time, so dropping any one of them from the digest fails here. `modelOverrideSource` matters alone:
  // stock resolves the configured default when it is `default`.
  for (const [label, entry] of [['sessionStartedAt', { sessionStartedAt: 5 }], ['lifecycleRevision', { lifecycleRevision: 2 }],
    ['modelProvider', { modelProvider: 'openai' }], ['model', { model: 'gpt' }], ['providerOverride', { providerOverride: 'openai' }],
    ['modelOverride', { modelOverride: 'gpt' }], ['modelOverrideSource', { modelOverrideSource: 'default' }],
    ['modelOverrideRouteResolution', { modelOverrideRouteResolution: 'route' }]]) {
    state.entry = { sessionId: SID, ...entry };
    assert.notEqual((await prove()).proof, first.proof, `entry ${label}`);
  }
  state.entry = { sessionId: SID };
  assert.deepEqual(await prove(), first);
  const idle = state.session;
  for (const [label, fields] of [['modelProvider', { modelProvider: 'openai' }], ['model', { model: 'gpt' }], ['sessionModelRevision', { sessionModelRevision: 2 }]]) {
    state.session = { ...idle, ...fields };
    assert.notEqual((await prove()).proof, first.proof, `described ${label}`);
  }
  state.session = idle;
  assert.deepEqual(await prove(), first);
  // Switching a CLI-bound thread's model away and back is seen while it is away. The described row carries the effective model.
  state.session = { key: KEY, sessionId: SID, hasActiveRun: false, status: 'done', modelProvider: 'openai', model: 'gpt' };
  assert.notEqual((await prove()).proof, first.proof);
  state.session = { key: KEY, sessionId: SID, hasActiveRun: false, status: 'done' };
  assert.deepEqual(await prove(), first);
  // A model change between the two descriptions refuses.
  state.onDescribe = n => { if (n % 2 === 0) state.session = { ...state.session, modelProvider: 'claude-cli' }; };
  assert.equal(await prove(), undefined);
});

test('equal sources give equal proofs, and any moved source a different one', async () => {
  const { state, prove } = harness();
  const first = await prove();
  assert.equal(first.sessionId, SID);
  assert.match(first.proof, /^[a-f0-9]{64}$/u);
  assert.deepEqual(await prove(), first);
  for (const [field, value] of [['watermark', { generation: 'g2', maxSeq: 1 }], ['watermark', { generation: 'g', maxSeq: 2 }],
    ['rows', { events: [1, 1, 11] }], ['cli', { binding: '{}', files: [['cli', '1', '2', 3, 4]] }]]) {
    const saved = state[field];
    state[field] = value;
    assert.notEqual((await prove()).proof, first.proof, field);
    state[field] = saved;
  }
});

test('no proof for a hidden, replaced, incognito or running session, or one that changed while it was read', async () => {
  const cases = {
    hidden: { session: 'hidden' },
    'run in progress': { session: { key: KEY, sessionId: SID, hasActiveRun: true } },
    'running status': { session: { key: KEY, sessionId: SID, hasActiveRun: false, status: 'running' } },
    'active run ids': { session: { key: KEY, sessionId: SID, hasActiveRun: false, activeRunIds: ['r'] } },
    'unknown run state': { session: { key: KEY, sessionId: SID } },
    'no generation': { session: { key: KEY, hasActiveRun: false } },
    'entry of another generation': { entry: { sessionId: OTHER } },
    incognito: { entry: { sessionId: SID, incognito: true } },
    'queued input or foreign window': { rows: undefined },
    'unresolved CLI transcript': { cli: undefined },
  };
  for (const [label, overrides] of Object.entries(cases)) assert.equal(await harness(overrides).prove(), undefined, label);
  // The watermark moves between its two reads: a row landed during the snapshot.
  let reads = 0;
  assert.equal(await harness({ watermark: () => ({ generation: 'g', maxSeq: ++reads }) }).prove(), undefined);
  // A run starts, or the session is replaced, after the first description.
  const started = harness();
  started.state.onDescribe = n => { if (n === 2) started.state.session = { key: KEY, sessionId: SID, hasActiveRun: true }; };
  assert.equal(await started.prove(), undefined);
  const replaced = harness();
  replaced.state.onDescribe = n => { if (n === 2) replaced.state.session = { key: KEY, sessionId: OTHER, hasActiveRun: false }; };
  assert.equal(await replaced.prove(), undefined);
});

test('the method answers a bounded batch, refusing a failing key alone and leaking nothing', async () => {
  const { deps } = harness();
  let closed = 0;
  const reader = createHistoryProofReader({ ...deps, openDatabases: () => ({
    snapshot: (agentId, scope) => { if (scope.sessionKey.endsWith('broken')) throw new Error('/secret/path'); return { events: [1] }; },
    close: () => { closed += 1; } }),
    describe: async ({ params, respond }) => respond(true, { session: { key: params.key, sessionId: SID, hasActiveRun: false } }) });
  const call = params => new Promise(resolve => reader({ params, respond: (ok, payload, error) => resolve({ ok, payload, error }) }));
  const result = await call({ routes: [KEY, 'agent:main:broken', KEY] });
  assert.equal(result.ok, true);
  assert.equal(result.payload.schemaVersion, 1);
  assert.deepEqual(result.payload.sessions.map(s => Object.keys(s).sort()), [['proof', 'sessionId', 'sessionKey'], ['sessionKey']]);
  assert.ok(!JSON.stringify(result.payload).includes('secret'));
  assert.equal(closed, 1);
  for (const params of [{}, { routes: [] }, { routes: ['notes'] }, { routes: [KEY], extra: 1 }, { routes: Array(MAX_PROOF_ROUTES + 1).fill(KEY) }, null]) {
    assert.equal((await call(params)).error?.code, 'INVALID_REQUEST');
  }
  // A retired caller stops the call rather than answering for it.
  await assert.rejects(new Promise((resolve, reject) => reader({ params: { routes: [KEY] }, hasCurrentClientAuthority: () => false,
    respond: resolve }).catch(reject)));
});

function packageRoot(t, version) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vimicate-proof-pkg-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'openclaw', version }));
  return root;
}
const registration = options => {
  const methods = new Map();
  const api = { registerGatewayMethod: (name, handler, opts) => methods.set(name, { handler, options: opts }), runtime: { agent: { session: { getSessionEntryAsync: async () => undefined } } } };
  registerHistoryProof(api, { stateDir: '/state', loadHistoryRuntime: async () => ({ readRevision: () => ({}) }), ...options });
  const { handler, options: scope } = methods.get(HISTORY_PROOF_METHOD);
  const call = () => new Promise(resolve => handler({ params: { routes: [KEY] }, respond: (ok, payload, error) => resolve({ ok, error }) }));
  return { call, scope, api };
};
const unavailable = { ok: false, error: { code: 'UNAVAILABLE', message: HISTORY_PROOF_UNAVAILABLE } };

test('registration is read-scoped and a load failure answers one fixed message, cached for a minute (Fable S4)', async t => {
  let loads = 0; let clock = 0;
  const { call, scope, api } = registration({ packageRoot: packageRoot(t, '2026.12.7'), now: () => clock,
    loadRunTruth: async () => { loads += 1; throw new Error('/private/detail'); } });
  assert.deepEqual(scope, { scope: 'operator.read' });
  for (let i = 0; i < 3; i++) assert.deepEqual(await call(), unavailable);
  // The closure is not hashed again on every call while the failure is fresh.
  assert.equal(loads, 1);
  clock += FAILED_LOAD_RETRY_MS - 1;
  assert.deepEqual(await call(), unavailable);
  assert.equal(loads, 1);
  clock += 1;
  assert.deepEqual(await call(), unavailable);
  assert.equal(loads, 2);
  assert.throws(() => registerHistoryProof(api, { packageRoot: '/p', stateDir: 'relative' }), /absolute state directory/);
});

test('only an audited runtime loads the proof; any other answers UNAVAILABLE without loading (Fable S3)', async t => {
  assert.deepEqual(HISTORY_PROOF_AUDITED_RUNTIMES, ['2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']);
  for (const version of ['2026.12.6', '2026.11.7', '2026.12.8']) {
    let loads = 0;
    const { call } = registration({ packageRoot: packageRoot(t, version), loadRunTruth: async () => { loads += 1; return { describe: () => undefined }; } });
    assert.deepEqual(await call(), unavailable, version);
    assert.equal(loads, 0, version);
  }
  let loads = 0;
  const { call } = registration({ packageRoot: packageRoot(t, '2026.12.7'), loadRunTruth: async () => { loads += 1; throw new Error('x'); } });
  await call();
  assert.equal(loads, 1);
});

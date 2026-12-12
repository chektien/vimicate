import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  ACP_IDENTITY_METHOD, ACP_IDENTITY_UNAVAILABLE, ACPX_NATIVE_AGENTS, createAcpIdentityReader, createAcpxRecordReader, decodeAcpxHandle,
  loadAcpEntryReader, readExactly, registerAcpIdentity, resolveAcpChildIdentity,
} from './acp-identity.mjs';

const KEY = 'agent:main:acp:b2f60c31-b193-4830-8cb1-701373d0acd3';
const RECORD_ID = `${KEY}:oneshot:c313908a-ac6b-4f5d-85c7-4f250d11b7a7`;
const handle = (fields = {}) => `acpx:v2:${Buffer.from(JSON.stringify({ name: KEY, agent: 'antigravity', cwd: '/w', mode: 'oneshot', acpxRecordId: RECORD_ID,
  backendSessionId: 'acp-1', ...fields })).toString('base64url')}`;
/** The SDK's `{ entry, acp }` for the case child, shaped like the 12.7 `acp_sessions` row. */
const acpEntry = ({ acp = {}, entry = {} } = {}) => ({
  entry: { sessionId: 'gen-1', ...entry },
  acp: { backend: 'acpx', agent: 'antigravity', runtimeSessionName: handle(), mode: 'oneshot', state: 'idle',
    identity: { state: 'resolved', acpxRecordId: RECORD_ID, acpxSessionId: 'acp-1', source: 'status' },
    runtimeOptions: { model: 'acp-antigravity/gemini-4-neon', thinking: 'high', cwd: '/w' }, ...acp },
});
/** The acpx run record, as `acpx.session.v1` stores it. */
const runRecord = (acpx = {}, fields = {}) => ({ schema: 'acpx.session.v1', acpx_record_id: RECORD_ID, name: KEY, acp_session_id: 'acp-1', cwd: '/w',
  agent_command: 'agy acp', messages: [{ role: 'user' }],
  acpx: { current_model_id: 'gemini-4-neon', session_options: { model: 'gemini-4-neon' }, desired_config_options: { thought_level: 'high' },
    available_model_names: { 'gemini-4-neon': 'Gemini 4 Neon', 'gemini-4-carbon': 'Gemini 4 Carbon' }, ...acpx }, ...fields });
const NEON = { provider: 'acp-antigravity', model: 'gemini-4-neon', modelRef: 'acp-antigravity/gemini-4-neon', runtime: 'acp-antigravity', thinking: 'high' };
const resolve = (entry = acpEntry(), record = runRecord(), sessionId = 'gen-1') => resolveAcpChildIdentity({ sessionKey: KEY, sessionId, acpEntry: entry,
  readRecord: async id => (id === RECORD_ID ? record : undefined) });

test('resolves a spawned Antigravity child to its :model form and runtime', async () => {
  assert.deepEqual(await resolve(), NEON);
  assert.equal(decodeAcpxHandle(handle()).acpxRecordId, RECORD_ID);
  // A bare requested model, or none, still agrees with the record.
  assert.deepEqual(await resolve(acpEntry({ acp: { runtimeOptions: { model: 'gemini-4-neon', thinking: 'high' } } })), NEON);
  const { thinking, ...withoutThinking } = NEON;
  assert.equal(thinking, 'high');
  assert.deepEqual(await resolve(acpEntry({ acp: { runtimeOptions: undefined } })), withoutThinking);
  // A thinking level the harness did not take is dropped, never the identity.
  assert.deepEqual(await resolve(undefined, runRecord({ desired_config_options: { thought_level: 'low' } })), withoutThinking);
  assert.deepEqual(ACPX_NATIVE_AGENTS.includes('antigravity'), true);
});

test('inconsistent or ambiguous facts resolve to nothing', async () => {
  const cases = {
    'requested model differs': [acpEntry({ acp: { runtimeOptions: { model: 'acp-antigravity/gemini-4-carbon' } } })],
    'requested by another provider': [acpEntry({ acp: { runtimeOptions: { model: 'openai/gemini-4-neon' } } })],
    'session options differ': [undefined, runRecord({ session_options: { model: 'gemini-4-carbon' } })],
    'model not offered': [undefined, runRecord({ available_model_names: { 'gemini-4-carbon': 'Gemini 4 Carbon' } })],
    'no current model': [undefined, runRecord({ current_model_id: undefined })],
    'malformed model': [undefined, runRecord({ current_model_id: '../neon', available_model_names: undefined, session_options: undefined })],
    'unknown agent': [acpEntry({ acp: { agent: 'codex', runtimeSessionName: handle({ agent: 'codex' }) } })],
    'handle agent differs': [acpEntry({ acp: { runtimeSessionName: handle({ agent: 'copilot' }) } })],
    'handle names another session': [acpEntry({ acp: { runtimeSessionName: handle({ name: 'agent:main:acp:other' }) } })],
    'undecodable handle': [acpEntry({ acp: { runtimeSessionName: 'acpx:v2:%%%' } })],
    'identity names another record': [acpEntry({ acp: { identity: { state: 'resolved', acpxRecordId: `${KEY}:oneshot:other`, acpxSessionId: 'acp-1' } } })],
    'record unbound to the key': [acpEntry({ acp: { runtimeSessionName: handle({ acpxRecordId: 'agent:main:acp:other:oneshot:x' }),
      identity: { state: 'resolved', acpxRecordId: 'agent:main:acp:other:oneshot:x', acpxSessionId: 'acp-1' } } })],
    'oneshot without a record id': [acpEntry({ acp: { runtimeSessionName: handle({ acpxRecordId: undefined }) } })],
    'handle without a working directory': [acpEntry({ acp: { runtimeSessionName: handle({ cwd: undefined }) } })],
    'not the acpx backend': [acpEntry({ acp: { backend: 'other' } })],
    'record for another session': [undefined, runRecord({}, { name: 'agent:main:acp:other' })],
    'record of another id': [undefined, runRecord({}, { acpx_record_id: `${KEY}:oneshot:other` })],
    'unknown record schema': [undefined, runRecord({}, { schema: 'acpx.session.v2' })],
    'store read failed': [{ ...acpEntry(), storeReadFailed: true }],
  };
  for (const [name, [entry, record]] of Object.entries(cases)) assert.equal(await resolve(entry, record), undefined, name);
});

test('missing records and replaced generations resolve to nothing', async () => {
  assert.equal(await resolve({ entry: { sessionId: 'gen-1' } }), undefined, 'no ACP metadata');
  assert.equal(await resolve(null), undefined, 'no entry at all');
  assert.equal(await resolve(acpEntry(), null), undefined, 'no run record');
  assert.equal(await resolve(acpEntry({ entry: { sessionId: 'gen-0' } })), undefined, 'entry of an older generation');
  assert.equal(await resolve(acpEntry(), runRecord(), ''), undefined, 'no described generation');
});

test('a stale, reset or replaced run record answers nothing (acpx reuse rules)', async () => {
  const cases = {
    // acpx refuses to reuse a record with a reset pending, and starts a fresh backend session.
    'reset pending on the record': [undefined, runRecord({ reset_on_next_ensure: true })],
    // A reset leaves the identity pending with its backend session cleared until the next ensure.
    'identity pending after a reset': [acpEntry({ acp: { identity: { state: 'pending', acpxRecordId: RECORD_ID, source: 'ensure' } } })],
    // Pending even while it still names the old backend session: only a resolved identity owns a session.
    'identity pending with its old session': [acpEntry({ acp: { identity: { state: 'pending', acpxRecordId: RECORD_ID, acpxSessionId: 'acp-1', source: 'ensure' } } })],
    'resolved identity without a backend session': [acpEntry({ acp: { identity: { state: 'resolved', acpxRecordId: RECORD_ID } } })],
    'identity without a record id': [acpEntry({ acp: { identity: { state: 'resolved', acpxSessionId: 'acp-1' } } })],
    'no identity': [acpEntry({ acp: { identity: undefined } })],
    // The child moved to a new backend session while the file on disk still belongs to the old one.
    'replaced backend session': [acpEntry({ acp: { runtimeSessionName: handle({ backendSessionId: 'acp-2' }),
      identity: { state: 'resolved', acpxRecordId: RECORD_ID, acpxSessionId: 'acp-2' } } })],
    'handle and identity name different sessions': [acpEntry({ acp: { runtimeSessionName: handle({ backendSessionId: 'acp-2' }) } })],
    'handle without a backend session': [acpEntry({ acp: { runtimeSessionName: handle({ backendSessionId: undefined }) } })],
    'record of another backend session': [undefined, runRecord({}, { acp_session_id: 'acp-0' })],
    'record without a backend session': [undefined, runRecord({}, { acp_session_id: undefined })],
    'record of another agent session': [acpEntry({ acp: { runtimeSessionName: handle({ agentSessionId: 'agent-1' }) } }), runRecord({}, { agent_session_id: 'agent-0' })],
    'identity names an agent session the record lacks': [acpEntry({ acp: { identity: { state: 'resolved', acpxRecordId: RECORD_ID, acpxSessionId: 'acp-1', agentSessionId: 'agent-1' } } })],
    'record in another working directory': [undefined, runRecord({}, { cwd: '/elsewhere' })],
    'record without a working directory': [undefined, runRecord({}, { cwd: undefined })],
    'metadata run mode differs from the handle': [acpEntry({ acp: { mode: 'persistent' } })],
  };
  for (const [name, [entry, record]] of Object.entries(cases)) assert.equal(await resolve(entry, record), undefined, name);
  // The same bound record with an agent session on both sides, or a working directory acpx would resolve alike, still answers.
  assert.deepEqual(await resolve(acpEntry({ acp: { runtimeSessionName: handle({ agentSessionId: 'agent-1' }) } }), runRecord({}, { agent_session_id: 'agent-1' })), NEON);
  assert.deepEqual(await resolve(undefined, runRecord({}, { cwd: '/w/' })), NEON);
});

test('a persistent child reuses one record file, so only its current backend session answers', async () => {
  const persistent = (identity = {}, fields = {}) => ({
    entry: { sessionId: 'gen-1' },
    acp: { backend: 'acpx', agent: 'antigravity', mode: 'persistent', runtimeSessionName: handle({ mode: 'persistent', acpxRecordId: KEY, ...fields }),
      identity: { state: 'resolved', acpxRecordId: KEY, acpxSessionId: 'acp-1', ...identity } },
  });
  const carbon = (acpx = {}, fields = {}) => runRecord({ current_model_id: 'gemini-4-carbon', session_options: { model: 'gemini-4-carbon' }, desired_config_options: undefined, ...acpx },
    { acpx_record_id: KEY, ...fields });
  const read = (entry, record) => resolveAcpChildIdentity({ sessionKey: KEY, sessionId: 'gen-1', acpEntry: entry, readRecord: async id => (id === KEY ? record : undefined) });
  const CARBON = { provider: 'acp-antigravity', model: 'gemini-4-carbon', modelRef: 'acp-antigravity/gemini-4-carbon', runtime: 'acp-antigravity' };
  assert.deepEqual(await read(persistent(), carbon()), CARBON);
  // Reset (prepare-fresh): the record keeps its old model with a reset pending, and the identity goes pending.
  assert.equal(await read(persistent(), carbon({ reset_on_next_ensure: true })), undefined, 'reset pending on disk');
  assert.equal(await read(persistent({ state: 'pending', acpxSessionId: undefined }), carbon()), undefined, 'identity pending');
  assert.equal(await read(persistent({ state: 'pending' }), carbon()), undefined, 'identity pending, old session still named');
  // Replaced: the child now runs backend session acp-2, the file still belongs to acp-1.
  assert.equal(await read(persistent({ acpxSessionId: 'acp-2' }, { backendSessionId: 'acp-2' }), carbon()), undefined, 'replaced backend session');
  // A persistent run is keyed by the session key only.
  assert.equal(await read(persistent({ acpxRecordId: `${KEY}:oneshot:x` }, { acpxRecordId: `${KEY}:oneshot:x` }), carbon()), undefined, 'persistent with a oneshot id');
});

test('a bound record answers without a stored model option, and an unbound one never does', async () => {
  // Spawned on the harness default: neither the spawn nor the record stores a model option.
  const noOption = acpEntry({ acp: { runtimeOptions: undefined } });
  const { thinking: _thinking, ...neon } = NEON;
  assert.deepEqual(await resolve(noOption, runRecord({ session_options: undefined })), neon);
  assert.equal(await resolve(noOption, runRecord({ session_options: undefined }, { acp_session_id: 'acp-0' })), undefined, 'unbound record');
  assert.equal(await resolve(noOption, runRecord({ session_options: undefined, reset_on_next_ensure: true })), undefined, 'reset record');
});

function reader({ visible = true, entry = acpEntry(), record = runRecord() } = {}) {
  const calls = { describe: 0, entry: 0, record: 0 };
  const read = createAcpIdentityReader({
    describe: async ({ params, respond }) => { calls.describe += 1; if (visible) respond(true, { session: { key: params.key, sessionId: 'gen-1' } }); else respond(false, undefined, { code: 'NOT_FOUND', message: 'Session not found.' }); },
    readAcpEntry: async key => { calls.entry += 1; assert.equal(key, KEY); return entry; },
    readRecord: async id => { calls.record += 1; return id === RECORD_ID ? record : undefined; },
  });
  return { calls, call: async params => { let result; await read({ params, respond: (ok, payload, error) => { result = { ok, payload, error }; } }); return result; } };
}

test('the method answers the identity with its generation, and nothing else', async () => {
  const { call } = reader();
  const { ok, payload } = await call({ sessionKey: KEY });
  assert.equal(ok, true);
  assert.deepEqual(payload, { schemaVersion: 1, sessionKey: KEY, sessionId: 'gen-1', identity: NEON });
  // No record content, command, path or message leaves the host.
  assert.doesNotMatch(JSON.stringify(payload), /agy|messages|\/w|oneshot/u);
});

test('hidden, missing and unresolved children answer identically, and a hidden one is never read', async () => {
  const hidden = reader({ visible: false });
  assert.deepEqual((await hidden.call({ sessionKey: KEY })).payload, { schemaVersion: 1, sessionKey: KEY });
  assert.deepEqual(hidden.calls, { describe: 1, entry: 0, record: 0 });
  const unresolved = reader({ record: runRecord({ current_model_id: 'gemini-4-carbon' }) });
  assert.deepEqual((await unresolved.call({ sessionKey: KEY })).payload, { schemaVersion: 1, sessionKey: KEY });
  const missing = reader({ entry: null });
  assert.deepEqual((await missing.call({ sessionKey: KEY })).payload, { schemaVersion: 1, sessionKey: KEY });
});

test('non-ACP keys and malformed requests are rejected before any read', async () => {
  const { call, calls } = reader();
  for (const params of [{ sessionKey: 'agent:main:direct:vimicate-ios:project:example' }, { sessionKey: 'agent:main:dashboard:00000001' }, { sessionKey: RECORD_ID },
    { sessionKey: 'agent:main:subagent:acp:x' }, { sessionKey: `${KEY}\n` }, { sessionKey: KEY, extra: 1 }, { sessionKeys: [KEY] }, [KEY], null, undefined]) {
    const { ok, error } = await call(params);
    assert.equal(ok, false); assert.equal(error.code, 'INVALID_REQUEST');
  }
  assert.deepEqual(calls, { describe: 0, entry: 0, record: 0 });
});

test('the method is operator-read, loads lazily and reports an unavailable runtime without caching it or leaking its error', async () => {
  const methods = new Map();
  let loads = 0;
  const api = { registerGatewayMethod: (name, handler, options) => methods.set(name, { handler, options }), runtime: { config: { current: () => ({}) } } };
  registerAcpIdentity(api, { packageRoot: path.join(os.tmpdir(), 'no-openclaw-package'), stateDir: os.tmpdir(), loadEntryReader: async () => { loads += 1; return async () => undefined; } });
  assert.equal(methods.get(ACP_IDENTITY_METHOD).options.scope, 'operator.read');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let result;
    await methods.get(ACP_IDENTITY_METHOD).handler({ params: { sessionKey: KEY }, respond: (ok, payload, error) => { result = { ok, error }; } });
    assert.equal(result.ok, false); assert.equal(result.error.code, 'UNAVAILABLE');
    // The missing package's module path never reaches the caller.
    assert.deepEqual(result.error, { code: 'UNAVAILABLE', message: ACP_IDENTITY_UNAVAILABLE });
  }
  assert.equal(loads, 2);
});

test('a failing metadata read answers the fixed message, never its error text or paths', async () => {
  const methods = new Map();
  const api = { registerGatewayMethod: (name, handler, options) => methods.set(name, { handler, options }), runtime: { config: { current: () => ({}) } } };
  const thrown = Object.assign(new Error("ENOENT: no such file or directory, open '/Users/someone/.openclaw/state/openclaw.sqlite'"), { code: 'ENOENT' });
  registerAcpIdentity(api, { packageRoot: '/nonexistent', stateDir: os.tmpdir(), loadEntryReader: async () => async () => { throw thrown; } });
  let result;
  await methods.get(ACP_IDENTITY_METHOD).handler({ params: { sessionKey: KEY }, respond: (ok, payload, error) => { result = { ok, payload, error }; } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.error, { code: 'UNAVAILABLE', message: 'ACP identity unavailable.' });
  assert.doesNotMatch(JSON.stringify(result), /Users|openclaw|ENOENT|sqlite/u);
});

test('the SDK metadata read gets the live config and the plugin state directory', async t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'acp-sdk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'dist', 'plugin-sdk'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist', 'plugin-sdk', 'acp-runtime.js'),
    'export const calls = []; export async function readAcpSessionEntryAsync(params) { calls.push(params); return { entry: null }; }\n');
  const cfg = { plugins: { entries: {} } };
  const read = await loadAcpEntryReader(root, { config: () => cfg, stateDir: '/state/dir' });
  assert.deepEqual(await read(KEY), { entry: null });
  const { calls } = await import(new URL(`file://${path.join(root, 'dist', 'plugin-sdk', 'acp-runtime.js')}`).href);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessionKey, KEY);
  assert.equal(calls[0].cfg, cfg);
  assert.equal(calls[0].env.OPENCLAW_STATE_DIR, '/state/dir');
  // Without a live config the SDK keeps its own reader.
  const bare = await loadAcpEntryReader(root, { stateDir: '/state/dir' });
  await bare(KEY);
  assert.equal(Object.hasOwn(calls[1], 'cfg'), false);
});

function store() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'acp-identity-'));
  const stateDir = path.join(root, 'state'), sessions = path.join(stateDir, 'acpx', 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  const file = path.join(sessions, `${encodeURIComponent(RECORD_ID)}.json`);
  return { root, stateDir, sessions, file, write: (value, target = file) => fs.writeFileSync(target, JSON.stringify(value), { mode: 0o600 }), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('records are read from the state directory by acpx file name, and only the needed fields are kept', async () => {
  const s = store();
  try {
    s.write(runRecord());
    const records = createAcpxRecordReader({ stateDir: s.stateDir });
    const record = await records.read(RECORD_ID);
    assert.equal(record.acpx.current_model_id, 'gemini-4-neon');
    assert.equal(record.messages, undefined); assert.equal(record.agent_command, undefined);
    assert.equal(await records.read(`${KEY}:oneshot:absent`), undefined);
    // A changed record is reread rather than served from the cache.
    s.write(runRecord({ current_model_id: 'gemini-4-carbon', session_options: undefined }));
    fs.utimesSync(s.file, new Date(), new Date(Date.now() + 5000));
    assert.equal((await records.read(RECORD_ID)).acpx.current_model_id, 'gemini-4-carbon');
    // The resolver sees the real store end to end.
    s.write(runRecord());
    assert.deepEqual(await resolveAcpChildIdentity({ sessionKey: KEY, sessionId: 'gen-1', acpEntry: acpEntry(), readRecord: id => records.read(id) }), NEON);
  } finally { s.done(); }
});

test('record reads cannot escape the store, follow links, read oversized files or guess a custom store', async () => {
  const s = store();
  try {
    const outside = path.join(s.root, 'outside.json');
    s.write(runRecord(), outside);
    const records = createAcpxRecordReader({ stateDir: s.stateDir });
    // Separators and dot segments stay inside one encoded file name.
    for (const id of ['../../outside', '../outside.json', `${KEY}/../../../outside`]) assert.equal(await records.read(id), undefined, id);
    fs.symlinkSync(outside, s.file);
    assert.equal(await records.read(RECORD_ID), undefined, 'symlinked record');
    fs.unlinkSync(s.file);
    s.write({ ...runRecord(), padding: 'x'.repeat(2048) });
    assert.equal(await createAcpxRecordReader({ stateDir: s.stateDir, limit: 1024 }).read(RECORD_ID), undefined, 'oversized record');
    assert.equal(await createAcpxRecordReader({ stateDir: s.stateDir, acpxStateDir: () => '/elsewhere' }).read(RECORD_ID), undefined, 'custom acpx store');
    fs.writeFileSync(s.file, '{not json', { mode: 0o600 });
    assert.equal(await records.read(RECORD_ID), undefined, 'unreadable record');
    // A store that resolves outside the state directory is refused.
    const moved = path.join(s.root, 'moved');
    fs.renameSync(path.join(s.stateDir, 'acpx'), moved);
    fs.symlinkSync(moved, path.join(s.stateDir, 'acpx'));
    s.write(runRecord(), path.join(moved, 'sessions', path.basename(s.file)));
    assert.equal(await records.read(RECORD_ID), undefined, 'store outside the state directory');
  } finally { s.done(); }
});

test('a record that grows after its size check is refused without buffering past the checked size', async () => {
  let requested = 0;
  // A file that keeps growing: every read returns as many bytes as asked for.
  const growing = { read: async (buffer, offset, length) => { requested += length; buffer.fill(0x20, offset, offset + length); return { bytesRead: length }; } };
  assert.equal(await readExactly(growing, 10), undefined);
  assert.equal(requested, 11, 'at most size + 1 bytes are read');
  const shrunk = { read: async (buffer, offset) => (offset === 0 ? (buffer.write('abc', 0), { bytesRead: 3 }) : { bytesRead: 0 }) };
  assert.equal(await readExactly(shrunk, 10), undefined, 'a shrunken file is refused');
  const exact = { read: async (buffer, offset) => (offset === 0 ? (buffer.write('0123456789', 0), { bytesRead: 10 }) : { bytesRead: 0 }) };
  assert.equal((await readExactly(exact, 10)).toString(), '0123456789');
});

test('a FIFO in place of a record is refused without blocking', { timeout: 5000 }, async () => {
  const s = store();
  try {
    execFileSync('/usr/bin/mkfifo', [s.file]);
    assert.equal(await createAcpxRecordReader({ stateDir: s.stateDir }).read(RECORD_ID), undefined);
  } finally { s.done(); }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { loadSqliteHistoryRuntime } from './sqlite-history-runtime.mjs';
import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
import { createDispatchRunTruthReader, DISPATCH_PROFILES } from './session-run-truth-dispatch.mjs';

// Point OPENCLAW_PROFILE_BYTES at an installed-layout 2026.11.6 tree to run the byte audits.
const supplied = process.env.OPENCLAW_PROFILE_BYTES;
const root = supplied && JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === '2026.11.6' ? supplied : undefined;
const profile = PROFILES['2026.11.6'];
const named = {
  'chat-history-pages-CO7zt0Zq.mjs:n': 'readChatHistoryPage',
  'chat-history-pages-CO7zt0Zq.mjs:r': 'enrichChatHistoryCompactionMarkers',
  'chat-history-pages-CO7zt0Zq.mjs:i': 'prepareChatHistoryResponsePage',
  'chat-history-budget-Bpjc3wRj.mjs:l': 'replaceOversizedChatHistoryMessages',
  'session-utils.fs-DampBltq.mjs:t': 'capArrayByJsonBytes',
  'transcript-image-artifacts-CcmdOg97.mjs:i': 'composeTranscriptDisplay',
  'session-accessor.sqlite-transcript-watermark-CZL3fh2U.mjs:t': 'readSessionTranscriptWatermark',
  'runtime-process-entrypoints-B7gUp0Rn.mjs:n': 'runtimeProcessEntrypoints',
  'sessions-read-D2gBer2d.mjs:t': 'sessionReadHandlers',
  'gateway-method-runtime-D1CJ_twa.mjs:t': 'dispatchGatewayMethod',
};

test('11.6 bindings name the audited functions and every pin matches the bytes', { skip: !root }, async () => {
  for (const [binding, name] of Object.entries(named)) {
    const [filename, key] = binding.split(':');
    assert.match(await fs.readFile(path.join(root, 'dist', filename), 'utf8'), new RegExp(`export \\{[^}]*\\b${name} as ${key}\\b`), binding);
  }
  for (const [filename, pin] of Object.entries({ ...profile.pins, ...DISPATCH_PROFILES['2026.11.6'].pins })) {
    assert.ok((Array.isArray(pin) ? pin : [pin]).includes(crypto.createHash('sha256')
      .update(await fs.readFile(path.join(root, 'dist', filename))).digest('hex')), filename);
  }
});

test('11.6 loads only main-thread bound modules and pins the transcript worker copies', async () => {
  const bound = [...Object.values(profile.bindings.chat), profile.bindings.preparePage, profile.bindings.readers,
    profile.bindings.display, profile.bindings.accessor].map(([filename]) => filename);
  assert.deepEqual([...new Set(bound)].sort(), [...profile.loads].sort());
  for (const filename of profile.loads) {
    assert.ok(Object.hasOwn(profile.pins, filename), `${filename} is pinned`);
    assert.ok(!filename.startsWith('config/'), `${filename} is not a worker module`);
  }
  for (const worker of ['config/sessions/session-transcript.worker.js', 'config/sessions/transcript-chat-history-page-kernel-DYrCQ3HX.mjs',
    'session-accessor.sqlite-exact-read-DKnrD25b.mjs', 'config/sessions/transcript-session-transcript-read-kernel-D3xZbkmt.mjs',
    'config/sessions/transcript-session-accessor.sqlite-history-projection.worker-DvxbigDG.mjs',
    'config/sessions/transcript-session-history-worker-reader-BAneq5Y9.mjs', 'config/sessions/transcript-cli-session-history-NZRv6SgL.mjs']) {
    assert.ok(Object.hasOwn(profile.pins, worker), `${worker} is pinned`);
  }
});

test('the Claude history repairs\' worker dependencies are pinned at pristine bytes', () => {
  const deps = {"config/sessions/transcript-json-coercion-Cy9rPWP2.mjs": "02935d4fa5a96f63d9dd27d67b2c0bf721edc306d96d9054d319ef7551e78c47", "config/sessions/transcript-kysely-sync-CcHk_Ip-.mjs": "d29530553eb761d63b37cf880b16ace763bf85fcdd5dda881431b517d1e400c1", "config/sessions/transcript-kysely-sync-cache-state-D3Eq5AHl.mjs": "1210db58c723b723d622351a46b33a35b837ca9e45bb80684e173aabd18b14bc", "config/sessions/transcript-number-coercion-Bu0-7jv_.mjs": "1fe998de58188340ea97a919353b69e97c8c6b834300491d6fa936e97c7bca88", "config/sessions/transcript-record-coerce-CPLgmAk9.mjs": "cf64647742a97f34c170bbd07efb08ccb36c74e194a1ac83b6759106860bc26c", "config/sessions/transcript-session-transcript-projection-error-BJpBXQR9.mjs": "0efbcd9a284f271729bb9ffcd8468cb9ab13ce6c4b08ea98980cc50ce870c994", "config/sessions/transcript-sqlite-post-commit-CuHlZCOV.mjs": "8259d91171dbc02f50befafdb986d39c147ec7fb04b9c9a9df35ae89e02b85ff", "config/sessions/transcript-string-coerce-DTk-8HSr.mjs": "7c03ee79d0f4b7f8b426c5970caadacb65e12337b212c7ad6041a0cd5da023e3", "config/sessions/transcript-tool-call-xml-B3d_c5Sm.mjs": "c8859144f8e576dbf3daeca08b68f23a41a071929f3a52f71ad8959f7bd40af3", "config/sessions/transcript-tool-content-DtMBDv21.mjs": "0b40bf31a7ca0e10de6c79735498bb70565e0fe4fae9853c0dafffb7dbca442b"};
  Object.assign(deps, {
    'config/sessions/transcript-chat-display-projection.canvas-V5uMvKcr.mjs': '30eda60631588e7f47119cb1387299ea6afa9c6a04cd7f751d34d5881b94ea2e',
    'config/sessions/transcript-internal-runtime-context-C23WIc16.mjs': 'c3a062472da4899c632179093fe4fc46096b0ea8d64f61d39cb01b427d57227a',
    'config/sessions/transcript-url-protocol-CnQQ1MsG.mjs': '3c20a525ec130edb721a78c88bb87a1c370ecc2f8cdad4c6359c96f8a4d37fe1' });
  for (const [file, hash] of Object.entries(deps)) assert.equal(profile.pins[file], hash, file);
  for (const file of Object.keys(deps)) assert.ok(!profile.loads.includes(file), `${file} is not loaded on the main thread`);
});

test('every module the Claude history worker statically reaches is pinned', { skip: !root }, async () => {
  // Same scan as the update prep: static and minified `import{…}from"…"`, side-effect imports, re-exports and literal dynamic imports.
  const pattern = /(?:import|export)\s*(?:[^'"`]*?from\s*)?["'](\.{1,2}\/[^"']+)["']|import\(\s*["'`](\.{1,2}\/[^"'`$]+)["'`]\s*\)/g;
  const seen = new Set(), stack = ['config/sessions/transcript-cli-session-history-NZRv6SgL.mjs'];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = await fs.readFile(path.join(root, 'dist', file), 'utf8');
    for (const match of text.matchAll(pattern)) stack.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1] ?? match[2])));
  }
  assert.ok(seen.size > 100, `closure has ${seen.size} modules`);
  for (const file of seen) assert.ok(Object.hasOwn(profile.pins, file), `${file} is pinned`);
});

test('the Claude history worker admits exactly the pristine and composed repair bytes', () => {
  assert.deepEqual(profile.pins['config/sessions/transcript-cli-session-history-NZRv6SgL.mjs'], [
    'a685de29a41ae6fa411d00d75f9dfd776e9715b6fa50751f4676b5843a854195',
    'd96d17533cf24b05cf2b3977967bc7286d856d821492596e9b62d7e208ab8ec3']);
});

test('11.6 history and run identity load from a real tree, and one-byte drift is refused', { skip: !root, timeout: 600_000 }, async t => {
  const history = await loadSqliteHistoryRuntime(root);
  assert.equal(typeof history.chat.i, 'function');
  assert.equal(typeof history.preparePage, 'function');
  const runtime = await loadSessionRunTruthRuntime(root);
  assert.equal(runtime.dispatch, true);
  // Outside an authenticated plugin request scope, dispatch must refuse rather than act.
  await assert.rejects(runtime.describe({ params: { key: 'agent:main:x' }, respond: () => {} }), /Gateway method dispatch is reserved/);
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-116-pins-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.6' }));
  for (const name of [...Object.keys(profile.pins), ...Object.keys(DISPATCH_PROFILES['2026.11.6'].pins)]) {
    const target = path.join(fixture, 'dist', name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), target);
  }
  for (const name of Object.keys(profile.pins)) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSqliteHistoryRuntime(fixture), new RegExp(`fingerprint mismatch: ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), name);
    await fs.writeFile(target, bytes);
  }
  for (const name of Object.keys(DISPATCH_PROFILES['2026.11.6'].pins)) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSessionRunTruthRuntime(fixture), /integrity mismatch/, name);
    await fs.writeFile(target, bytes);
  }
});

function readWith(payload, ok = true, error = { code: 'FORBIDDEN' }) {
  const reader = createDispatchRunTruthReader({ describe: async ({ respond }) => ok ? respond(true, payload) : respond(false, undefined, error) });
  let result;
  return reader({ params: { sessionKey: 'agent:main:direct:x' }, respond: (...args) => { result = args; } }).then(() => result);
}

test('dispatch run truth never publishes run identity, even for a native singleton', async () => {
  const base = { key: 'agent:main:direct:x', sessionId: 's1', status: 'queued', hasActiveRun: true };
  // A queued singleton must stay queued with no addressable run.
  assert.deepEqual((await readWith({ session: { ...base, activeRunIds: ['r1'] } }))[1].session, { key: base.key, sessionId: 's1', hasActiveRun: true, status: 'queued' });
  assert.deepEqual((await readWith({ session: { ...base, status: 'running', activeRunIds: ['r1', 'r2'] } }))[1].session, { key: base.key, sessionId: 's1', hasActiveRun: true, status: 'running' });
  assert.deepEqual((await readWith({ session: { ...base, status: 'done', hasActiveRun: false, activeRunIds: [] } }))[1].session, { key: base.key, sessionId: 's1', hasActiveRun: false, status: 'done' });
  for (const response of await Promise.all([readWith({ session: { ...base, activeRunIds: ['r1'] } })])) {
    for (const field of ['activeRunId', 'attachedRunId', 'activeRunOrigin']) assert.equal(Object.hasOwn(response[1].session, field), false, field);
  }
});

test('dispatch run truth rejects malformed replies intact and passes hidden sessions through', async () => {
  assert.deepEqual(await readWith({ session: null }), [true, { session: null }, undefined]);
  assert.deepEqual(await readWith(undefined, false), [false, undefined, { code: 'FORBIDDEN' }]);
  const hidden = { code: 'INVALID_REQUEST', message: 'Session "agent:main:direct:x" was not found.' };
  assert.deepEqual(await readWith(undefined, false, hidden), [false, undefined, hidden]);
  for (const payload of [null, {}, { session: undefined }, { session: { key: 'agent:main:direct:other' } },
    { session: { key: 'agent:main:direct:x', activeRunIds: ['run-1', null] } }, { session: { key: 'agent:main:direct:x', hasActiveRun: 'yes' } }]) {
    const result = await readWith(payload);
    assert.equal(result[0], false, JSON.stringify(payload));
    assert.equal(result[2].code, 'UNAVAILABLE');
  }
});

test('dispatch run truth checks caller authority before publishing anything', async () => {
  const reader = createDispatchRunTruthReader({ describe: async ({ respond }) => respond(true, { session: { key: 'agent:main:direct:x', status: 'done' } }) });
  let responded = false;
  await assert.rejects(reader({ params: { sessionKey: 'agent:main:direct:x' }, hasCurrentClientAuthority: () => false, respond: () => { responded = true; } }), /authority retired/);
  assert.equal(responded, false);
});

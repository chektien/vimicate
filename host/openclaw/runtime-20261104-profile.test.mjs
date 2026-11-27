import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { PROFILES } from './sqlite-history-profiles.mjs';
import { loadSqliteHistoryRuntime } from './sqlite-history-runtime.mjs';
import { loadSessionRunTruthRuntime } from './session-run-truth.mjs';
const supplied = process.env.OPENCLAW_PROFILE_BYTES;
const root = supplied && JSON.parse(await fs.readFile(path.join(supplied, 'package.json'))).version === '2026.11.4' ? supplied : undefined;
const named = {
  'chat-history-pages-D6BPz7oD.mjs:n': 'readChatHistoryPage',
  'chat-history-response-page-Cxg_WUck.mjs:n': 'enrichChatHistoryCompactionMarkers',
  'chat-history-response-page-Cxg_WUck.mjs:r': 'prepareChatHistoryResponsePage',
  'chat-history-budget-dMoKaVpG.mjs:c': 'replaceOversizedChatHistoryMessages',
  'session-utils.fs-BgzKdHkd.mjs:t': 'capArrayByJsonBytes',
  'transcript-image-artifacts-BNfLH5hX.mjs:i': 'composeTranscriptDisplay',
  'session-accessor.sqlite-transcript-watermark-CJqDlXbM.mjs:t': 'readSessionTranscriptWatermark',
  'session-accessor.sqlite-read-scope-CZ96-QlZ.mjs:a': 'resolveSqliteTranscriptReadScope',
  'session-accessor.sqlite-read-scope-CZ96-QlZ.mjs:r': 'resolveSqliteScope',
  'sessions-read-Dtk7yx0m.mjs:t': 'sessionReadHandlers',
  'server-methods-Cp2vrNTS.mjs:n': 'handleGatewayRequest',
  'reply-run-registry.registry-B3cxf6i3.mjs:g': 'replyRunRegistry',
  'agent-run-registry-CNPBq0iu.mjs:u': 'getAgentRunContext',
  'agent-run-registry-CNPBq0iu.mjs:m': 'hasLiveAgentRunContext',
  'reply-run-registry.state-D1Ddb-al.mjs:h': 'getAttachedBackend',
  'session-transcript-worker-runtime-BRdDxcO_.mjs:o': 'withSessionHistoryWorkerDatabase',
  'session-actor-memory-owner-BB0qFpdR.mjs:lt': 'projectPublicSessionEntry',
};
test('11.4 exact source exports identify readers, including relocated byte cap', { skip: !root }, async () => {
  for (const [binding, name] of Object.entries(named)) {
    const [filename, key] = binding.split(':');
    const source = await fs.readFile(path.join(root, 'dist', filename), 'utf8');
    assert.match(source, new RegExp(`export \\{[^}]*\\b${name} as ${key}\\b`));
  }
  const source = await fs.readFile(path.join(root, 'dist/session-transcript-readers-B1M36UkX.mjs'), 'utf8');
  assert.match(source, /session_transcript_readers_exports as _/);
  assert.notEqual(PROFILES['2026.11.4'].bindings.readers[0], 'session-transcript-readers-B1M36UkX.mjs');
  for (const [filename, pin] of Object.entries(PROFILES['2026.11.4'].pins)) {
    assert.ok((Array.isArray(pin) ? pin : [pin]).includes(crypto.createHash('sha256')
      .update(await fs.readFile(path.join(root, 'dist', filename))).digest('hex')));
  }
});
test('11.4 read owners take their read scope from the pinned relocated resolver', { skip: !root }, async () => {
  // 11.4 retains the read-scope boundary. Verify implementation imports
  // rather than accepting the new distribution forwarding wrappers.
  const owners = {
    'session-accessor.sqlite-transcript-watermark-CJqDlXbM.mjs': /import \{ a as resolveSqliteTranscriptReadScope \} from "\.\/session-accessor\.sqlite-read-scope-CZ96-QlZ\.mjs";/,
    'session-accessor.sqlite-entry-CGknhFeW.mjs': /import \{ a as resolveSqliteTranscriptReadScope, r as resolveSqliteScope \} from "\.\/session-accessor\.sqlite-read-scope-CZ96-QlZ\.mjs";/,
    'session-accessor.sqlite-entry-list.read-CZs_FETA.mjs': /import \{ r as resolveSqliteScope \} from "\.\/session-accessor\.sqlite-read-scope-CZ96-QlZ\.mjs";/,
    'session-history-worker-runtime-BIKA-eYB.mjs': /import \{ r as resolveSqliteScope \} from "\.\/session-accessor\.sqlite-read-scope-CZ96-QlZ\.mjs";/,
  };
  for (const [filename, binding] of Object.entries(owners)) {
    assert.match(await fs.readFile(path.join(root, 'dist', filename), 'utf8'), binding, filename);
    assert.ok(Object.hasOwn(PROFILES['2026.11.4'].pins, filename), `${filename} is pinned`);
  }
  assert.ok(Object.hasOwn(PROFILES['2026.11.4'].pins, 'session-accessor.sqlite-read-scope-CZ96-QlZ.mjs'));
  const watermark = await fs.readFile(path.join(root, 'dist/session-accessor.sqlite-transcript-watermark-CJqDlXbM.mjs'), 'utf8');
  assert.match(watermark, /withOpenClawAgentDatabaseReadOnly/);
});
test('11.4 SDK and lazy history edges reach pinned implementation owners', { skip: !root }, async () => {
  const edges = {
    'plugin-sdk/session-store-runtime.js': ['session-store-runtime-CnjBamuc.mjs', 'session-store-runtime-internal-DlNAFqL1.mjs'],
    'session-store-runtime-CnjBamuc.mjs': ['session-accessor.sqlite-entry-CGknhFeW.mjs', 'session-accessor.sqlite-entry-list.read-CZs_FETA.mjs'],
    'session-store-runtime-internal-DlNAFqL1.mjs': ['session-actor-memory-owner-BB0qFpdR.mjs'],
    'chat-history-pages-D6BPz7oD.mjs': ['chat-history-response-page-Cxg_WUck.mjs', 'chat-history-page-kernel-B16T-jgM.mjs', 'session-transcript-readers-B1M36UkX.mjs', 'session-history-worker-runtime-BxxAOoJD.mjs'],
    'session-transcript-readers-B1M36UkX.mjs': ['session-history-worker-runtime-BxxAOoJD.mjs'],
    'session-history-worker-runtime-BxxAOoJD.mjs': ['session-history-worker-runtime-BIKA-eYB.mjs'],
    'session-history-worker-runtime-BIKA-eYB.mjs': ['session-transcript-worker-runtime-BRdDxcO_.mjs'],
  };
  for (const [owner, dependencies] of Object.entries(edges)) {
    const source = await fs.readFile(path.join(root, 'dist', owner), 'utf8');
    for (const dependency of dependencies) {
      assert.ok(source.includes(dependency), `${owner} imports ${dependency}`);
      assert.ok(Object.hasOwn(PROFILES['2026.11.4'].pins, dependency), `${dependency} is pinned`);
    }
  }
});
test('every 11.4 history owner rejects one-byte drift before private import', { skip: !root }, async t => {
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-114-pins-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.4' }));
  for (const name of Object.keys(PROFILES['2026.11.4'].pins)) {
    const target = path.join(fixture, 'dist', name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(root, 'dist', name), target);
  }
  for (const name of Object.keys(PROFILES['2026.11.4'].pins)) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSqliteHistoryRuntime(fixture), /fingerprint mismatch/);
    await fs.writeFile(target, bytes);
  }
});
test('every 11.4 run identity owner rejects drift before native registry import', { skip: !root }, async t => {
  const fixture = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-114-run-pins-')));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  await fs.mkdir(path.join(fixture, 'dist'));
  await fs.writeFile(path.join(fixture, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.4' }));
  const names = ['sessions-read-Dtk7yx0m.mjs', 'reply-run-registry.registry-B3cxf6i3.mjs',
    'reply-run-registry.state-D1Ddb-al.mjs', 'run-state-9YRqE2tl.mjs', 'agent-run-registry-CNPBq0iu.mjs'];
  for (const name of names) await fs.copyFile(path.join(root, 'dist', name), path.join(fixture, 'dist', name));
  for (const name of names) {
    const target = path.join(fixture, 'dist', name), bytes = await fs.readFile(target);
    await fs.appendFile(target, '\n');
    await assert.rejects(loadSessionRunTruthRuntime(fixture), /integrity mismatch/);
    await fs.writeFile(target, bytes);
  }
});
test('11.4 profiles retain the 11.3 owner shape and native identity', () => {
  const [old, next] = [PROFILES['2026.11.3'], PROFILES['2026.11.4']];
  assert.equal(next.nativeIdentity, true);
  assert.deepEqual(next.entrypoints, old.entrypoints);
  assert.equal(Object.keys(next.pins).length, Object.keys(old.pins).length + 2);
  for (const [stable, [, key]] of Object.entries(old.bindings.chat)) assert.equal(next.bindings.chat[stable][1], key);
  for (const name of ['preparePage', 'readers', 'display', 'accessor']) assert.equal(next.bindings[name][1], old.bindings[name][1]);
  for (const binding of [...Object.values(next.bindings.chat), next.bindings.preparePage, next.bindings.readers,
    next.bindings.display, next.bindings.accessor]) assert.ok(Object.hasOwn(next.pins, binding[0]), binding[0]);
});

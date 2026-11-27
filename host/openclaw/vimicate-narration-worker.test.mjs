import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createVimicateNarrationWorker } from './vimicate-narration-worker.mjs';

const sessionKey = 'agent:main:direct:worker-proof';
const sessionId = '11111111-1111-4111-8111-111111111111';
const params = { contract: 'shared-narration-v1', stableSessionKey: sessionKey, sessionId, limit: 1 };
const event = (sequence, text, itemId = 'item-a') => ({
  stream: 'item', sessionKey, sessionId, runId: 'run-a', seq: sequence, ts: sequence,
  data: { kind: 'preamble', source: 'codex-app-server', phase: 'update', itemId, progressText: text }
});
async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'narration-worker-')));
  const worker = createVimicateNarrationWorker({ vimicateDir: root });
  t.after(async () => { await worker.stop(); await fs.rm(root, { recursive: true, force: true }); });
  return { root, worker };
}

test('worker drains admitted writes before stop, then a new owner sees exact revisions', async t => {
  const { root, worker } = await fixture(t);
  const first = worker.record(event(1, 'One'));
  const second = worker.record(event(2, 'One two'));
  const stopped = worker.stop();
  assert.equal(await first, 'inserted');
  assert.equal(await second, 'replaced');
  await stopped;
  await assert.rejects(worker.probe(), /stopped/);
  const next = createVimicateNarrationWorker({ vimicateDir: root });
  t.after(() => next.stop());
  const page = await next.request(params);
  assert.equal(page.records[0].text, 'One two');
  assert.equal(page.records[0].revision, 2);
});

test('worker preserves immutable pagination and rechecks external corruption', async t => {
  const { worker } = await fixture(t);
  await worker.record(event(1, 'One', 'a'));
  await worker.record(event(2, 'Two', 'b'));
  const page = await worker.request(params);
  await worker.record(event(3, 'Two extended', 'b'));
  const olderView = await worker.request({ ...params, cursor: 1, snapshotToken: page.snapshotToken });
  assert.equal(olderView.records[0].text, 'Two');
  await fs.writeFile(worker.file, '{"schemaVersion":999}', { mode: 0o600 });
  await assert.rejects(worker.request({ ...params, cursor: 1, snapshotToken: page.snapshotToken }), /state schema/);
});

test('worker ignores irrelevant/oversized event payloads without cloning or writing them', async t => {
  const { worker } = await fixture(t);
  assert.equal(await worker.record({ stream: 'tool', data: { callback() {} } }), 'ignored');
  assert.equal(await worker.record(event(1, 'x'.repeat(65537))), 'ignored');
  await assert.rejects(fs.stat(worker.file), /ENOENT/);
  const valid = event(1, 'Valid');
  valid.unrelatedUncloneable = () => {};
  assert.equal(await worker.record(valid), 'inserted');
});

test('worker bounds pending requests and input size without corrupting the owner', async t => {
  const { worker } = await fixture(t);
  const pending = Array.from({ length: 30 }, () => worker.request(params));
  await assert.rejects(worker.request(params), /capacity/);
  const probes = Array.from({ length: 40 }, () => worker.probe());
  assert.ok(probes.every(probe => probe === probes[0]));
  const write = worker.record(event(1, 'One'));
  await Promise.all(pending);
  await Promise.all(probes);
  await write;
  await assert.rejects(worker.request({ ...params, ignored: 'x'.repeat(1024 * 1024) }), /byte bound/);
  assert.equal((await worker.probe()).segments, 1);
});

test('worker preserves path authority checks after the directory is replaced', async t => {
  const { root, worker } = await fixture(t);
  await worker.probe();
  const retired = root + '-retired';
  await fs.rename(root, retired);
  await fs.mkdir(root, { mode: 0o700 });
  t.after(() => fs.rm(retired, { recursive: true, force: true }));
  await assert.rejects(worker.record(event(1, 'One')), /authority directory changed/);
});

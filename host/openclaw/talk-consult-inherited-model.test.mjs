import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { registerTalkConsultRoute, TALK_ROUTE_METHOD } from './talk-consult-route.mjs';
import { loadTalkConsultRuntime, TALK_CONSULT_RUNTIME_PROFILES } from './talk-consult-runtime.mjs';

// A child thread that has no model of its own inherits its parent's stored override. The Talk route
// must report the model sessions.describe reports for it, not the agent default.
const PARENT = 'agent:main:direct:app:project:parent';
const CHILD = 'agent:main:direct:app:project:child';
const THREAD = `${PARENT}:thread:7`;

/** A fake package whose selector reads the parent synchronously, like the native one. */
async function fakePackage(t, { selector = true } = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'vimicate-talk-inherit-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'dist'));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.11.7' }));
  const files = { 'projection.mjs': 'export const i = 1;\n', 'acp.mjs': 'export const r = 1;\n', 'model.mjs': 'export const m = 1;\n', 'select.mjs': 'export const n = 1;\n' };
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, 'dist', name), text);
  const hash = name => crypto.createHash('sha256').update(files[name]).digest('hex');
  const entries = { projection: ['projection.mjs', 'i', hash('projection.mjs')], acpMeta: ['acp.mjs', 'r', hash('acp.mjs')],
    modelRef: ['model.mjs', 'resolveSessionModelRef', hash('model.mjs')], ...(selector ? { selectedModel: ['select.mjs', 'n', hash('select.mjs')] } : {}) };
  const sorted = Object.values(entries).map(([name]) => [name, hash(name)]).sort(([a], [b]) => (a < b ? -1 : 1));
  const digest = crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
  const profiles = { '2026.11.7': { entries, closure: { paths: sorted.map(([name]) => name), accepted: [{ files: sorted.length, digest }] } } };
  const calls = [];
  const exports = {
    'projection.mjs': { i: () => ({ agentRuntime: { id: 'openclaw' } }) },
    'acp.mjs': { r: async () => null },
    'model.mjs': { resolveSessionModelRef: () => ({ provider: 'openai', model: 'gpt-4.1' }) },
    'select.mjs': { n: async ({ sessionKey, source }) => {
      const parentKey = source.entry?.parentSessionKey ?? (sessionKey.includes(':thread:') ? sessionKey.replace(/:thread:.*$/u, '') : undefined);
      const parent = parentKey ? source.readSourceEntry(parentKey) : undefined;
      calls.push([parentKey, parent?.modelOverride]);
      const own = source.entry?.modelOverride;
      return own ? { provider: 'openai', model: own } : parent?.modelOverride ? { provider: 'openai', model: parent.modelOverride } : { provider: 'openai', model: 'gpt-4.1' };
    } },
  };
  const requireFrom = file => exports[path.basename(file)];
  return { root, profiles, requireFrom, calls };
}

test('the Talk runtime reports the model a child inherits from its parent', async t => {
  const { root, profiles, requireFrom, calls } = await fakePackage(t);
  const runtime = await loadTalkConsultRuntime(root, { profiles, requireFrom });
  const store = { [PARENT]: { sessionId: 'p-1', providerOverride: 'openai', modelOverride: 'gpt-4o' } };
  const reads = [];
  const readEntry = async key => { reads.push(key); return store[key]; };
  const route = async (sessionKey, entry) => runtime.resolveSessionRoute({ cfg: {}, agentId: 'main', sessionKey, entry, readEntry });
  assert.deepEqual(await route(CHILD, { sessionId: 'c-1', parentSessionKey: PARENT }), { provider: 'openai', model: 'gpt-4o', runtime: 'openclaw', acp: false });
  assert.deepEqual(await route(THREAD, { sessionId: 't-1' }), { provider: 'openai', model: 'gpt-4o', runtime: 'openclaw', acp: false });
  assert.deepEqual(reads, [PARENT, PARENT]);
  // The first pass only records the parent key and the second answers it.
  assert.deepEqual(calls.slice(0, 2), [[PARENT, undefined], [PARENT, 'gpt-4o']]);
  // A child with its own model and a thread with no parent entry read nothing more than they need.
  assert.equal((await route(CHILD, { sessionId: 'c-1', parentSessionKey: PARENT, modelOverride: 'gpt-5' })).model, 'gpt-5');
  delete store[PARENT];
  assert.equal((await route(THREAD, { sessionId: 't-1' })).model, 'gpt-4.1');
  await assert.rejects(runtime.resolveSessionRoute({ cfg: {}, agentId: 'main', sessionKey: THREAD, entry: { sessionId: 't-1' } }),
    /parent session reader unavailable/u);
});

test('a profile without the row selector keeps the entry-only model', async t => {
  const { root, profiles, requireFrom, calls } = await fakePackage(t, { selector: false });
  const runtime = await loadTalkConsultRuntime(root, { profiles, requireFrom });
  const readEntry = async () => assert.fail('no parent read without a selector');
  assert.equal((await runtime.resolveSessionRoute({ cfg: {}, agentId: 'main', sessionKey: CHILD, entry: { parentSessionKey: PARENT }, readEntry })).model, 'gpt-4.1');
  assert.equal(calls.length, 0);
});

test('the route read gives the runtime a reader of the parent entry', async () => {
  const entries = { [CHILD]: { sessionId: 'c-1', parentSessionKey: PARENT }, [PARENT]: { sessionId: 'p-1', modelOverride: 'gpt-4o' },
    'agent:ops:direct:app:project:owner': { sessionId: 'o-1', modelOverride: 'gpt-5' } };
  const reads = [];
  const methods = {};
  registerTalkConsultRoute({
    on() {}, registerService() {}, registerGatewayMethod: (name, handler) => { methods[name] = handler; }, logger: { warn() {} },
    runtime: { config: { current: () => ({}) }, agent: { session: { getSessionEntryAsync: async ({ agentId, sessionKey }) => { reads.push([agentId, sessionKey]); return entries[sessionKey]; } } } },
  }, {
    loadRuntime: async () => ({ coreSessionRoute: true, coreRouteRequired: true, async resolveSessionRoute({ entry, readEntry }) {
      const parent = await readEntry(entry.parentSessionKey);
      const owner = await readEntry('agent:ops:direct:app:project:owner');
      return { provider: 'openai', model: parent.modelOverride, runtime: owner ? 'openclaw' : 'unknown' };
    } }),
    loadDescribe: async () => async ({ params, respond }) => respond(true, { session: { key: params.key, sessionId: entries[params.key].sessionId } }),
  });
  let payload;
  await methods[TALK_ROUTE_METHOD]({ params: { sessionKey: CHILD }, respond: (ok, value) => { payload = value; } });
  assert.deepEqual([payload.model, payload.runtime, payload.delegation], ['gpt-4o', 'openclaw', { available: true }]);
  // The parent is read from its own agent's store when its key names one.
  assert.deepEqual(reads.slice(1), [['main', PARENT], ['ops', 'agent:ops:direct:app:project:owner']]);
});

// Opt-in: the pinned Talk loader and the stock session-row reader that sessions.describe uses, on the same child.
const supplied = [...new Set([process.env.OPENCLAW_PROFILE_BYTES, process.env.OPENCLAW_TALK_PROFILE_BYTES].filter(Boolean))];
for (const version of ['2026.12.5', '2026.12.6', '2026.12.7', '2026.12.10', '2026.12.11', '2026.12.13', '2026.12.14', '2026.12.15']) {
  const roots = [];
  for (const dir of supplied) {
    const metadata = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '{}'));
    if (metadata.version === version) roots.push(await fs.realpath(dir));
  }
  test(`${version} Talk reports the model the stock session row reports, including an inherited one`, { skip: roots.length === 0 }, async () => {
    assert.ok(TALK_CONSULT_RUNTIME_PROFILES[version].entries.selectedModel);
    for (const root of roots) {
      const runtime = await loadTalkConsultRuntime(root);
      const dist = path.join(root, 'dist');
      // 12.10 moved the row model facts, body unchanged, from the prepared read into the projection record chunk.
      const rowChunks = (await fs.readdir(dist)).filter(name => /^session-row-(?:prepared-read|projection-record)-[A-Za-z0-9_-]{8}\.mjs$/u.test(name));
      let facts;
      for (const chunk of rowChunks) facts ??= Object.values(await import(path.join(dist, chunk))).find(value => value?.name === 'readSessionRowModelFacts');
      assert.equal(typeof facts, 'function');
      const cfg = { agents: { defaults: { model: { primary: 'openai/gpt-4.1' } } } };
      const store = { [PARENT]: { sessionId: 'p-1', updatedAt: 1, providerOverride: 'openai', modelOverride: 'gpt-4o' } };
      const cases = [
        [CHILD, { sessionId: 'c-1', updatedAt: 2, parentSessionKey: PARENT }, 'gpt-4o', 'parent'],
        [THREAD, { sessionId: 't-1', updatedAt: 2 }, 'gpt-4o', 'parent'],
        [CHILD, { sessionId: 'c-1', updatedAt: 2, parentSessionKey: PARENT, providerOverride: 'openai', modelOverride: 'gpt-5' }, 'gpt-5', 'session'],
        [CHILD, { sessionId: 'c-1', updatedAt: 2, parentSessionKey: PARENT, modelOverrideSource: 'default' }, 'gpt-4.1', null],
        [CHILD, { sessionId: 'c-1', updatedAt: 2, parentSessionKey: 'agent:main:direct:app:project:gone' }, 'gpt-4.1', null],
      ];
      for (const [key, entry, model, source] of cases) {
        const talk = await runtime.resolveSessionRoute({ cfg, agentId: 'main', sessionKey: key, entry, readEntry: async name => store[name] });
        const row = facts({ cfg, key, agentId: 'main', entry, source: { entry, readSourceEntry: name => store[name] }, preparedModelMetadata: null, modelCatalog: [] });
        assert.deepEqual([row.selectedModel.provider, row.selectedModel.model, row.selectedModel.storedOverrideSource], ['openai', model, source], `${key} row`);
        assert.deepEqual([talk.provider, talk.model, talk.runtime], [row.selectedModel.provider, row.selectedModel.model, row.thinkingProjection.agentRuntime.id], `${key} talk`);
      }
    }
  });
}

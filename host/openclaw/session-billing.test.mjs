import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionBillingReader, registerSessionBilling, sessionAuthProfileSource, SESSION_BILLING_METHOD } from './session-billing.mjs';

const ADMIN = 'agent:main:direct:app:project:example-admin';
const APP = 'agent:main:direct:app';
const REVIEW = 'agent:main:dashboard:review';
const HIDDEN = 'agent:main:dashboard:someone-elses-draft';
const REPLACED = 'agent:main:direct:replaced';
const entries = {
  [ADMIN]: { sessionId: 'admin-1', authProfileOverride: 'anthropic:beta', authProfileOverrideSource: 'user' },
  [APP]: { sessionId: 'app-1', authProfileOverride: 'anthropic:alpha', authProfileOverrideSource: 'auto', authProfileOverrideCompactionCount: 41 },
  [REVIEW]: { sessionId: 'review-1', authProfileOverride: 'anthropic:beta', authProfileOverrideSource: 'user-link' },
  [HIDDEN]: { sessionId: 'hidden-1', authProfileOverride: 'anthropic:beta', authProfileOverrideSource: 'user' },
  [REPLACED]: { sessionId: 'replaced-2', authProfileOverride: 'anthropic:beta', authProfileOverrideSource: 'user' },
  'agent:other:direct:unpinned': { sessionId: 'other-1', model: 'claude-opus-5-5' },
};
const described = {
  [ADMIN]: 'admin-1', [APP]: 'app-1', [REVIEW]: 'review-1', [REPLACED]: 'replaced-1', 'agent:other:direct:unpinned': 'other-1',
};

/** Native describe stand-in: visible sessions answer with their generation; hidden and missing ones are refused alike. */
async function describe({ params, respond }) {
  if (Object.hasOwn(described, params.key)) respond(true, { session: { key: params.key, sessionId: described[params.key] } });
  else respond(false, undefined, { code: 'NOT_FOUND', message: 'Session not found.' });
}

function call(params) {
  const lookups = [];
  const reader = createSessionBillingReader({ describe, getSessionEntry: async ({ agentId, sessionKey }) => { lookups.push([agentId, sessionKey]); return entries[sessionKey]; } });
  let result;
  return reader({ params, respond: (ok, payload, error) => { result = { ok, payload, error }; } }).then(() => ({ ...result, lookups }));
}

test('reports visible sessions\' pins with OpenClaw provenance, scoped to the route agent', async () => {
  const { ok, payload, lookups } = await call({ routes: [ADMIN, APP, REVIEW, 'agent:other:direct:unpinned'] });
  assert.equal(ok, true);
  assert.deepEqual(payload.sessions, [
    { sessionKey: ADMIN, found: true, sessionId: 'admin-1', authProfileId: 'anthropic:beta', authProfileSource: 'user' },
    { sessionKey: APP, found: true, sessionId: 'app-1', authProfileId: 'anthropic:alpha', authProfileSource: 'auto' },
    { sessionKey: REVIEW, found: true, sessionId: 'review-1', authProfileId: 'anthropic:beta', authProfileSource: 'user' },
    { sessionKey: 'agent:other:direct:unpinned', found: true, sessionId: 'other-1' },
  ]);
  assert.deepEqual(lookups.map(([agentId]) => agentId), ['main', 'main', 'main', 'other']);
});

test('answers a hidden, missing or replaced session identically and never reads a hidden entry', async () => {
  const { payload, lookups } = await call({ routes: [HIDDEN, 'agent:main:direct:missing', REPLACED] });
  assert.deepEqual(payload.sessions, [
    { sessionKey: HIDDEN, found: false },
    { sessionKey: 'agent:main:direct:missing', found: false },
    { sessionKey: REPLACED, found: false },
  ]);
  // Visibility is decided before the store is consulted.
  assert.deepEqual(lookups.map(([, key]) => key), [REPLACED]);
});

test('names no pin for a session described without a generation, and stops when aborted mid-read', async () => {
  const reader = createSessionBillingReader({ describe: async ({ params, respond }) => respond(true, { session: { key: params.key } }),
    getSessionEntry: async () => { throw new Error('entry must not be read without a generation'); } });
  let result;
  await reader({ params: { routes: [ADMIN] }, respond: (...args) => { result = args; } });
  assert.deepEqual(result[1].sessions, [{ sessionKey: ADMIN, found: false }]);
  const controller = new AbortController();
  const aborting = createSessionBillingReader({ describe, getSessionEntry: async ({ sessionKey }) => { controller.abort(); return entries[sessionKey]; } });
  let responded = false;
  await assert.rejects(aborting({ params: { routes: [ADMIN] }, signal: controller.signal, respond: () => { responded = true; } }));
  assert.equal(responded, false);
});

test('treats native hidden-session refusals as not found and fails the call on operational errors', async () => {
  const run = (error) => {
    const reader = createSessionBillingReader({ describe: async ({ respond }) => respond(false, undefined, error), getSessionEntry: async () => { throw new Error('must not read'); } });
    let result;
    return reader({ params: { routes: [ADMIN] }, respond: (...args) => { result = args; } }).then(() => result);
  };
  assert.deepEqual((await run({ code: 'INVALID_REQUEST', message: `Session "${ADMIN}" was not found.` }))[1].sessions, [{ sessionKey: ADMIN, found: false }]);
  await assert.rejects(run({ code: 'UNAVAILABLE', message: 'Session projection is unavailable before Gateway startup completes' }), /unavailable before Gateway startup/);
});

test('deduplicates keys and rejects malformed or oversized requests without lookups', async () => {
  const twice = await call({ routes: [APP, APP] });
  assert.equal(twice.payload.sessions.length, 1);
  for (const params of [undefined, {}, { routes: [] }, { routes: 'agent:main:x' }, { routes: ['main:x'] },
    { routes: ['agent:main:x\ny'] }, { routes: ['agent:main:x'], extra: true }, { sessionKeys: ['agent:main:x'] }, { routes: Array.from({ length: 51 }, (_, i) => `agent:main:${i}`) }]) {
    const result = await call(params);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_REQUEST');
    assert.equal(result.lookups.length, 0);
  }
});

test('treats an entry without a pin as unpinned and keeps legacy provenance rules', () => {
  assert.equal(sessionAuthProfileSource({}), undefined);
  assert.equal(sessionAuthProfileSource({ authProfileOverride: '  ' }), undefined);
  assert.deepEqual(sessionAuthProfileSource({ authProfileOverride: ' anthropic:beta ' }), { authProfileId: 'anthropic:beta', authProfileSource: 'user' });
  assert.deepEqual(sessionAuthProfileSource({ authProfileOverride: 'anthropic:alpha', authProfileOverrideCompactionCount: 0 }), { authProfileId: 'anthropic:alpha', authProfileSource: 'auto' });
});

test('registers one read-scoped method that fails closed and retries an unaudited runtime load', async () => {
  const registered = [];
  registerSessionBilling({ registerGatewayMethod: (name, handler, options) => registered.push({ name, handler, options }),
    runtime: { agent: { session: { getSessionEntryAsync: async () => ({}) } } } }, { packageRoot: '/nonexistent/openclaw' });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, SESSION_BILLING_METHOD);
  assert.deepEqual(registered[0].options, { scope: 'operator.read' });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    await registered[0].handler({ params: { routes: [APP] }, respond: (...args) => { response = args; } });
    assert.equal(response[0], false);
    assert.equal(response[2].code, 'UNAVAILABLE');
  }
});

import assert from 'node:assert/strict';

const TALK = 'vimicate.talk.route.read';

/**
 * What `vimicate.talk.route.read` reports for an embedded fixture thread. `loads` is whether the
 * plugin's own Talk loader accepts the tree, `admitted` whether every core-route owner matches, `stock`
 * whether the release's route owner keeps the stock session-route shape, `coreRouteRequired` the
 * release's policy and `grant` the conversation-access hook grant.
 */
export function expectedTalkRoute({ loads, admitted, stock, coreRouteRequired, grant }) {
  if (loads && admitted) return { label: 'exact Talk owners admit the native route without the conversation hook grant',
    route: true, delegation: { available: true }, enforcement: { active: true, reason: 'core-session-route' } };
  if (loads && stock) return { label: 'the stock Talk session route admits the embedded thread without the conversation hook grant',
    route: true, delegation: { available: true }, enforcement: { active: true, reason: 'stock-session-route' } };
  if (loads && coreRouteRequired) return { label: 'without the exact Talk owners the route is refused as core-route-unverified',
    route: true, delegation: { available: false, reason: 'core-route-unverified' }, enforcement: { active: false, reason: 'runtime-unavailable' } };
  // The plugin's own hook guard (2026.11.7). A Talk runtime that does not load resolves no route.
  return { label: `the hook guard ${loads ? 'resolves the thread route' : 'resolves no route on an unaccepted Talk closure'} and is ${grant ? '' : 'not '}enforced${grant ? ' with' : ' without'} the hook grant`,
    route: loads, delegation: loads ? { available: true } : { available: false, reason: 'unresolved' },
    enforcement: !grant ? { active: false, reason: 'hook-grant-missing' } : loads ? { active: true } : { active: false, reason: 'runtime-unavailable' } };
}

export async function checkTalkAdmission({ owner, other, sessionKey, expected }) {
  const read = (client, key) => client.call(TALK, { sessionKey: key });
  const native = (await owner.call('sessions.describe', { key: sessionKey })).session;
  const result = await read(owner, sessionKey);
  assert.equal(result.contract, 'talk-consult-route-v2');
  assert.deepEqual([result.found, result.sessionKey, result.sessionId], [true, sessionKey, native.sessionId]);
  if (expected.route) {
    assert.deepEqual([result.provider, result.model, result.runtime], ['fixture', 'fixture', 'openclaw']);
    assert.equal(result.runtime, native.agentRuntime?.id);
  } else assert.deepEqual([result.provider, result.model, result.runtime], [undefined, undefined, undefined]);
  assert.deepEqual([result.delegation, result.enforcement], [expected.delegation, expected.enforcement]);
  // The Gateway can refuse first because sessionKey names a protected
  // route. Neither that path nor the plugin's per-session check leaks it.
  const hidden = await other.call(TALK, { sessionKey }, { raw: true });
  const nativeHidden = await other.call('sessions.describe', { key: sessionKey }, { raw: true });
  assert.equal(nativeHidden.ok, false);
  if (hidden.ok) assert.deepEqual(hidden.payload, { sessionKey, found: false });
  else assert.deepEqual([hidden.error?.code, hidden.error?.message], [nativeHidden.error?.code, nativeHidden.error?.message]);
  assert.equal(JSON.stringify(hidden).includes(native.sessionId), false);
  const absent = 'agent:main:talk-absent';
  assert.deepEqual(await read(other, absent), { sessionKey: absent, found: false });
}

/**
 * On a stock session route an ACP-bound thread refuses the whole call. The seed binds `acpTalk` to an external ACP agent
 * before the Gateway starts, and the plugin must report `acp-session` with enforcement inactive for it. The Gateway reads
 * the binding itself, and the same thread's ordinary route (provider, model) is still reported.
 */
export async function checkAcpTalkRefusal({ owner, acpTalk }) {
  const { sessionKey, sessionId } = acpTalk;
  const native = (await owner.call('sessions.describe', { key: sessionKey })).session;
  // The stock Gateway itself reads the binding and projects the thread onto the ACP runtime.
  assert.deepEqual([native.sessionId, native.agentRuntime?.id], [sessionId, 'acpx']);
  const read = await owner.call(TALK, { sessionKey });
  assert.deepEqual([read.contract, read.found, read.sessionId], ['talk-consult-route-v2', true, sessionId]);
  assert.deepEqual([read.delegation, read.enforcement], [{ available: false, reason: 'acp-session' }, { active: false, reason: 'acp-session' }]);
  return { nativeRuntime: native.agentRuntime?.id ?? null, runtime: read.runtime ?? null, delegation: read.delegation, enforcement: read.enforcement };
}

export async function checkReadDrift({ admin, expected, until, output }) {
  const sessionKey = expected.key, raw = (method, params) => admin.call(method, params, { raw: true });
  const native = await raw('sessions.describe', { key: sessionKey });
  assert.equal(native.payload?.session?.sessionId, expected.current, 'the drift has not stopped the native Gateway');
  const family = { contract: 'sqlite-family-v1', mode: 'segments', stableSessionKey: sessionKey,
    expectedCurrentSessionId: expected.current, expectedCurrentSessionStartedAtMs: 9000, cursor: 0, limit: 128 };
  await until('protected plugin methods register', () => raw('vimicate.runs.read', { sessionKey }),
    frame => frame.error?.code !== 'INVALID_REQUEST');
  for (const [method, params, pattern] of [
    ['vimicate.runs.read', { sessionKey }, /runtime integrity mismatch/],
    ['vimicate.billing.read', { routes: [sessionKey] }, /runtime integrity mismatch/],
    [TALK, { sessionKey }, /runtime integrity mismatch/],
    // Native plugin startup may stop the failed service before this RPC.
    ['vimicate.registry.read', {}, /fingerprint mismatch|registry stopped/i],
    ['vimicate.history.family', family, /not ready/],
  ]) {
    const reply = await raw(method, params);
    assert.deepEqual([reply.ok, reply.error?.code, reply.payload], [false, 'UNAVAILABLE', undefined], method);
    assert.match(reply.error.message, pattern, method);
  }
  await until('history reports its pin failure', async () => output(), text => /SQLite history unavailable: .*fingerprint mismatch/.test(text));
  assert.match(output(), /plugin service failed \(vimicate-registry[^\n]*fingerprint mismatch/);
}

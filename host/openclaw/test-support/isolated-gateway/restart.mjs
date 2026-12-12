import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const POLL_MS = 25;
const SETTLED_MS = 2000;
// Before the plugin registers, a method is unknown, and the Gateway's default policy asks a non-admin caller
// for operator.admin. Until verification passes, the history owner refuses as not ready.
const RETRYABLE = /^(?:UNAVAILABLE: vimicate sqlite plugin: history service is not ready|INVALID_REQUEST: unknown method: vimicate\.[\w.]+|FORBIDDEN: missing scope: operator\.admin)$/u;

/**
 * A restarted Gateway on the same state, read the moment its listener accepts. Each
 * plugin read is polled until it answers, then for two more seconds. A refusal must be
 * a retryable one (unknown method before registration or a not-ready owner), never a
 * pin or integrity failure, and an answer must never turn back into a refusal.
 */
export async function probeAfterRestart({ report, pass, expected, password, member, own, sinceStart, connect, alive, output }) {
  let admin, hello;
  for (;;) {
    if (!alive()) throw new Error(`restarted Gateway exited: ${output().slice(-2000)}`);
    try { admin = connect({ password, scopes: ['operator.admin', 'operator.read', 'operator.write'] }); hello = await admin.ready; break; }
    catch { admin.close(); await sleep(POLL_MS); }
    if (sinceStart() > 120_000) throw new Error('restarted Gateway never accepted');
  }
  const firstHelloMs = sinceStart();
  assert.equal(hello.server.version, report.version);
  const alice = connect(member);
  await alice.ready;
  const family = { contract: 'sqlite-family-v1', mode: 'segments', stableSessionKey: expected.key, expectedCurrentSessionId: expected.current,
    expectedCurrentSessionStartedAtMs: 9000, cursor: 0, limit: 128 };
  const reads = {
    'vimicate.history.family': family,
    'vimicate.registry.read': {},
    'vimicate.runs.read': { sessionKey: own },
    'vimicate.billing.read': { routes: [own] },
  };
  const results = {};
  await Promise.all(Object.entries(reads).map(async ([method, params]) => {
    const refusals = new Map();
    let firstOkMs, firstAt, capabilityMs, calls = 0, ok = 0;
    for (;;) {
      const at = sinceStart(), frame = await alice.call(method, params, { raw: true, timeoutMs: 60_000 });
      calls++;
      firstAt ??= at;
      if (frame.ok) {
        ok++;
        firstOkMs ??= sinceStart();
        if (method === 'vimicate.history.family') assert.equal(frame.payload.segments.at(-1).sessionId, expected.current);
        if (method === 'vimicate.runs.read') assert.equal(frame.payload.session?.sessionKey ?? own, own);
        if (method === 'vimicate.billing.read') assert.equal(frame.payload.sessions[0].found, true);
        // The app reads archived history only once the registry advertises it.
        if (method === 'vimicate.registry.read' && frame.payload.capabilities.archivedSessionFamily === 'sqlite-family-v1') capabilityMs ??= sinceStart();
      } else {
        const key = `${frame.error?.code}: ${frame.error?.message}`.slice(0, 200), seen = refusals.get(key);
        assert.equal(firstOkMs, undefined, `${method} refused after it answered: ${key}`);
        refusals.set(key, { count: (seen?.count ?? 0) + 1, firstMs: seen?.firstMs ?? at, lastMs: at });
      }
      if (firstOkMs !== undefined && sinceStart() - firstOkMs > SETTLED_MS && (method !== 'vimicate.registry.read' || capabilityMs)) break;
      if (sinceStart() > 180_000) throw new Error(`${method} never answered: ${JSON.stringify([...refusals])}`);
      await sleep(POLL_MS);
    }
    results[method] = { firstCallMs: firstAt, firstOkMs, sinceHelloMs: firstOkMs - firstHelloMs, ...(capabilityMs ? { capabilityMs } : {}), calls, ok, refusals: Object.fromEntries(refusals) };
  }));
  const capabilitiesMs = results['vimicate.registry.read'].capabilityMs;
  // Never advertised before the history owner answers, so an app that follows the capability never sees the refusal.
  assert.ok(capabilitiesMs >= results['vimicate.history.family'].firstOkMs - POLL_MS * 4, 'capability advertised before history was ready');
  report.notes.restart = { firstHelloMs, capabilitiesMs, reads: results };
  for (const [method, { refusals }] of Object.entries(results)) {
    for (const key of Object.keys(refusals)) assert.match(key, RETRYABLE, `${method} ${key}`);
  }
  assert.doesNotMatch(output(), /fingerprint mismatch|integrity mismatch|SQLite history unavailable/iu);
  pass('after a restart every plugin read refuses only as not ready, then answers and keeps answering',
    Object.fromEntries(Object.entries(results).map(([method, { firstOkMs, sinceHelloMs, refusals }]) => [method, { firstOkMs, sinceHelloMs, refused: Object.values(refusals).reduce((sum, { count }) => sum + count, 0) }])));
}

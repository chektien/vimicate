import { setTimeout as sleep } from 'node:timers/promises';

/**
 * The modules each Vimicate RPC repeatably executes beyond a no-op plugin RPC, on
 * the main thread and in every worker, attributed to that RPC. A function counts
 * when it ran above the median no-op sample in every sample, because a Gateway
 * does unrelated work at any moment. No-op samples come from the same caller and
 * alternate with the RPC's. Worker calls are summed per URL over a pool's
 * instances within each sample, no-op and RPC alike, before any comparison, so
 * an increase split across pool workers still counts. Each `untouched` call uses
 * a seeded session that nothing has read, so its entry is in no Gateway memory
 * and the read goes through the worker. An `unindexed` one also has messages and
 * no stored row facts, like a session from before an update. Native core then
 * schedules its row backfill after it has answered.
 *
 * This is repeatable measured reach over these scenarios, not proof that every
 * module a read can execute is known. Main-thread modules seen in only some
 * samples (`mainSometimes`) are reported but not asserted, because they include
 * the held turn and Gateway timers as well as any intermittent read path.
 */
const SAMPLES = 8;
/** Follow-on work runs after the answer. The window includes it, in the baseline too. */
const SETTLE_MS = 400;

const record = (into, modules) => { for (const [file, called] of Object.entries(modules)) for (const [name, count] of Object.entries(called)) ((into[file] ??= {})[name] ??= []).push(count); };
/** The lower median of `samples` no-op samples, with missing samples as zero. One or two samples that caught unrelated work cannot hide that work from an RPC. */
const median = (into, samples) => { for (const called of Object.values(into)) for (const [name, counts] of Object.entries(called)) called[name] = [...counts, ...Array(Math.max(0, samples - counts.length)).fill(0)].sort((a, b) => a - b)[Math.floor((samples - 1) / 2)]; };
const above = (modules, baseline) => Object.entries(modules).flatMap(([file, called]) => Object.entries(called).filter(([name, count]) => count > (baseline[file]?.[name] ?? 0)).map(([name]) => `${file} ${name}`));

/** One sample's worker calls per URL, `{ url: { file: { name: count } } }`, summed over the pool's instances. */
export function poolTotals(worker) {
  const totals = {};
  for (const [url, instances] of Object.entries(worker)) {
    const into = totals[url] = {};
    for (const modules of instances) for (const [file, called] of Object.entries(modules)) for (const [name, count] of Object.entries(called)) {
      const calls = into[file] ??= {};
      calls[name] = (calls[name] ?? 0) + count;
    }
  }
  return totals;
}

/**
 * Worker functions above the no-op baseline in every RPC sample, as `{ url: Set<'file name'> }`.
 * `noops` and `samples` are per-sample `{ url: [instance modules] }`, and each is compared
 * as its pool total. A URL first seen after the first sample counts nothing.
 */
export function workerReach(noops, samples) {
  const baseline = {};
  for (const worker of noops) for (const [url, modules] of Object.entries(poolTotals(worker))) record(baseline[url] ??= {}, modules);
  for (const into of Object.values(baseline)) median(into, noops.length);
  const pool = {};
  for (const [i, worker] of samples.entries()) {
    const totals = poolTotals(worker);
    for (const url of new Set([...Object.keys(totals), ...Object.keys(pool)])) {
      const ran = new Set(above(totals[url] ?? {}, baseline[url] ?? {}));
      pool[url] = i === 0 ? ran : new Set([...(pool[url] ?? [])].filter(entry => ran.has(entry)));
    }
  }
  return Object.fromEntries(Object.entries(pool).filter(([, entries]) => entries.size));
}

export async function measureReach({ alice, bob, admin, unscoped, visible, activeKey, incognitoKey, untouched, unindexed, family, page }) {
  const run = (who, sessionKey) => who.call('vimicate.runs.read', { sessionKey }, { raw: true });
  const bill = (who, ...routes) => who.call('vimicate.billing.read', { routes });
  const absent = 'agent:main:absent-fixture';
  let revision = 0;
  const change = () => admin.call('sessions.patch', { key: visible, label: `changed ${++revision}` });
  const registry = () => alice.call('vimicate.registry.read', {});
  const scenarios = {
    'runs.read visible': [alice, () => run(alice, visible)], 'runs.read active': [alice, () => run(alice, activeKey)], 'runs.read absent': [alice, () => run(alice, absent)],
    'runs.read hidden': [bob, () => run(bob, visible)], 'runs.read hidden active': [bob, () => run(bob, activeKey)], 'runs.read admin': [admin, () => run(admin, visible)],
    'runs.read incognito': [admin, () => run(admin, incognitoKey)], 'runs.read incognito hidden': [bob, () => run(bob, incognitoKey)], 'runs.read unscoped': [unscoped, () => run(unscoped, visible)],
    'billing.read visible': [alice, () => bill(alice, visible)], 'billing.read active': [alice, () => bill(alice, activeKey)], 'billing.read absent': [alice, () => bill(alice, absent)],
    'billing.read hidden': [bob, () => bill(bob, visible, activeKey)], 'billing.read incognito': [admin, () => bill(admin, incognitoKey)],
    'runs.read untouched': [admin, () => run(admin, untouched.pop().sessionKey)], 'billing.read untouched': [admin, () => bill(admin, untouched.pop().sessionKey)],
    'runs.read untouched hidden': [bob, () => run(bob, untouched.pop().sessionKey)], 'billing.read untouched hidden': [bob, () => bill(bob, untouched.pop().sessionKey)],
    'runs.read unindexed': [admin, () => run(admin, unindexed.pop().sessionKey)], 'billing.read unindexed': [admin, () => bill(admin, unindexed.pop().sessionKey)],
    'runs.read unindexed hidden': [bob, () => run(bob, unindexed.pop().sessionKey)], 'billing.read unindexed hidden': [bob, () => bill(bob, unindexed.pop().sessionKey)],
    'runs.read changed': [alice, () => run(alice, visible)], 'billing.read changed': [alice, () => bill(alice, visible)], 'registry.read changed': [alice, registry],
    'history.family segments': [alice, family], 'history.family page': [alice, page], 'registry.read': [alice, registry],
    'registry.updateThreads probe': [alice, () => alice.call('vimicate.registry.updateThreads', { contract: 'host-current-v1', mode: 'probe', entries: [] })],
  };
  async function sample(call, prepare) {
    await prepare?.();
    await admin.call('fixture.reachStart', {}, { timeoutMs: 60_000 });
    await call();
    await sleep(SETTLE_MS);
    return admin.call('fixture.reachTake', {}, { timeoutMs: 60_000 });
  }
  const files = functions => [...new Set([...functions].map(entry => entry.slice(0, entry.indexOf(' '))))].sort();
  const reach = {};
  for (const [rpc, [who, call]] of Object.entries(scenarios)) {
    for (let i = 0; i < 2; i++) await call();
    const mainBaseline = {}, noops = [], samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      const prepare = rpc.includes('changed') ? change : undefined;
      // Pairs run in alternating order, so a timer cannot fall in every RPC window and no no-op window.
      if (i % 2) samples.push(await sample(call, prepare));
      const noop = await sample(() => who.call('fixture.noop', {}, { raw: true }), prepare);
      record(mainBaseline, noop.main);
      noops.push(noop.worker);
      if (!(i % 2)) samples.push(await sample(call, prepare));
    }
    median(mainBaseline, SAMPLES);
    let every;
    const any = new Set();
    for (const { main } of samples) {
      const now = new Set(above(main, mainBaseline));
      every = every ? new Set([...every].filter(entry => now.has(entry))) : now;
      for (const entry of now) any.add(entry);
    }
    const workers = workerReach(noops, samples.map(({ worker }) => worker));
    reach[rpc] = { main: files(every), mainSometimes: files(any), workers: Object.fromEntries(Object.entries(workers).map(([url, entries]) => [url, [...new Set([url, ...files(entries)])].sort()])) };
  }
  return reach;
}

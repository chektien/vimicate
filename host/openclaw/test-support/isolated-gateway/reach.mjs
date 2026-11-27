import { setTimeout as sleep } from 'node:timers/promises';

/**
 * The modules each Vimicate RPC executes beyond a no-op plugin RPC, on the main
 * thread and in every worker, attributed to that RPC. A function counts when it
 * ran above the median no-op sample in every sample, because a Gateway does
 * unrelated work at any moment. No-op samples come from the same caller and
 * alternate with the RPC's. Worker samples are summed over a pool's instances. Each
 * `untouched` call uses a seeded session that nothing has read, so its entry is
 * in no Gateway memory and the read goes through the worker. An `unindexed` one
 * also has messages and no stored row facts, like a session from before an update.
 * Native core then schedules its row backfill after it has answered.
 */
const SAMPLES = 8;
/** Follow-on work runs after the answer. The window includes it, in the baseline too. */
const SETTLE_MS = 400;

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
  const record = (into, modules) => { for (const [file, called] of Object.entries(modules)) for (const [name, count] of Object.entries(called)) ((into[file] ??= {})[name] ??= []).push(count); };
  // The median no-op sample, with missing samples as zero. One or two samples that caught unrelated work cannot hide that work from an RPC.
  const median = into => { for (const called of Object.values(into)) for (const [name, counts] of Object.entries(called)) called[name] = [...counts, ...Array(Math.max(0, SAMPLES - counts.length)).fill(0)].sort((a, b) => a - b)[SAMPLES / 2 - 1]; };
  const above = (modules, baseline) => Object.entries(modules).flatMap(([file, called]) => Object.entries(called).filter(([name, count]) => count > (baseline[file]?.[name] ?? 0)).map(([name]) => `${file} ${name}`));
  const files = functions => [...new Set([...functions].map(entry => entry.slice(0, entry.indexOf(' '))))].sort();
  const reach = {};
  for (const [rpc, [who, call]] of Object.entries(scenarios)) {
    for (let i = 0; i < 2; i++) await call();
    const mainBaseline = {}, workerBaseline = {}, samples = [];
    for (let i = 0; i < SAMPLES; i++) {
      const prepare = rpc.includes('changed') ? change : undefined;
      // Pairs run in alternating order, so a timer cannot fall in every RPC window and no no-op window.
      if (i % 2) samples.push(await sample(call, prepare));
      const noop = await sample(() => who.call('fixture.noop', {}, { raw: true }), prepare);
      record(mainBaseline, noop.main);
      for (const [url, instances] of Object.entries(noop.worker)) for (const modules of instances) record(workerBaseline[url] ??= {}, modules);
      if (!(i % 2)) samples.push(await sample(call, prepare));
    }
    for (const into of [mainBaseline, ...Object.values(workerBaseline)]) median(into);
    let every;
    const any = new Set(), workers = {}, pool = {};
    for (const [i, { main, worker }] of samples.entries()) {
      const now = new Set(above(main, mainBaseline));
      every = every ? new Set([...every].filter(entry => now.has(entry))) : now;
      for (const entry of now) any.add(entry);
      for (const url of new Set([...Object.keys(worker), ...Object.keys(pool)])) {
        const ran = new Set((worker[url] ?? []).flatMap(modules => above(modules, workerBaseline[url] ?? {})));
        pool[url] = i === 0 ? ran : new Set([...(pool[url] ?? [])].filter(entry => ran.has(entry)));
      }
    }
    for (const [url, entries] of Object.entries(pool)) if (entries.size) workers[url] = entries;
    reach[rpc] = { main: files(every), mainSometimes: files(any), workers: Object.fromEntries(Object.entries(workers).map(([url, entries]) => [url, [...new Set([url, ...files(entries)])].sort()])) };
  }
  return reach;
}

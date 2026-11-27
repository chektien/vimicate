import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createDemandTimings, createHistoryTimings, createHostHealth, createLoopStallMonitor, HOST_HEALTH_METHOD, historyTimingListener,
  memoryPressureLevel, parseSample, registerHostHealth, runSample, SAMPLE_SCRIPT, shortHostName } from './host-health.mjs';

const TOP = [{ name: 'Simulator', cpuPercent: 210, count: 1 }, { name: 'node', cpuPercent: 197, count: 3 }, { name: 'mds_stores', cpuPercent: 160, count: 1 }];

test('parses the grouped pipeline output and never returns paths or control characters', () => {
  assert.deepEqual(parseSample('2\n---\n210.4\t1\tSimulator\n197.0\t3\tnode\n160.2\t1\tmds_stores\n--- 0\n'), { memoryPressure: 'warning', top: TOP });
  const odd = parseSample('4\n---\n50\t2\ta/b\u0007c\n9\tx\tbad count\n7\t1\t' + 'y'.repeat(300) + '\n1\t1\tfourth\n--- 0\n');
  assert.equal(odd.memoryPressure, 'critical');
  assert.deepEqual(odd.top.map(entry => entry.name), ['abc', 'y'.repeat(40)]);
  assert.deepEqual(parseSample('garbage'), { memoryPressure: 'unknown', top: null });
  assert.deepEqual(parseSample('0\n---\n--- 0\n'), { memoryPressure: 'unknown', top: [] }, 'an idle host has no consumers');
  assert.deepEqual(parseSample('1\n---\n50.0\t1\tx\n--- 3\n'), { memoryPressure: 'normal', top: null }, 'a failed ps is no listing, not an empty one');
  assert.deepEqual(parseSample('1\n---\n50.0\t1\tx\n'), { memoryPressure: 'normal', top: null }, 'a truncated sample is no listing');
});

test('the real pipeline propagates a failed ps and selects the top three itself', { skip: process.platform !== 'darwin' }, () => {
  const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' };
  const run = script => parseSample(execFileSync('/bin/sh', ['-c', script], { encoding: 'utf8', env }));
  const real = run(SAMPLE_SCRIPT);
  assert.ok(['normal', 'warning', 'critical'].includes(real.memoryPressure));
  assert.ok(Array.isArray(real.top) && real.top.length <= 3 && real.top.every(entry => !entry.name.includes('/') && entry.count >= 1));
  assert.deepEqual(real.top.map(entry => entry.cpuPercent), [...real.top.map(entry => entry.cpuPercent)].sort((a, b) => b - a));
  assert.equal(run(SAMPLE_SCRIPT.replace('/bin/ps -Aceo pcpu=,comm=', '/bin/sh -c "echo 50 x; exit 3"')).top, null);
  const chosen = run(SAMPLE_SCRIPT.replace('/bin/ps -Aceo pcpu=,comm=', 'printf "5 a\\n9 b\\n1 c\\n7 d\\n9 b\\n2 /x/y/e f\\n0.4 idle\\n"'));
  assert.deepEqual(chosen.top, [{ name: 'b', cpuPercent: 18, count: 2 }, { name: 'd', cpuPercent: 7, count: 1 }, { name: 'a', cpuPercent: 5, count: 1 }]);
});

test('maps macOS memory pressure levels and reports anything else as unknown', () => {
  assert.equal(memoryPressureLevel('1\n'), 'normal');
  assert.equal(memoryPressureLevel('2'), 'warning');
  assert.equal(memoryPressureLevel('4\n'), 'critical');
  assert.equal(memoryPressureLevel(''), 'unknown');
  assert.equal(memoryPressureLevel('3'), 'unknown');
});

function fakeChild() {
  const child = new EventEmitter();
  child.pid = 4242; child.exitCode = null; child.signalCode = null;
  child.stdout = new EventEmitter();
  return child;
}

test('the sample leads its own process group, and the main loop kills the group at the deadline, on overflow or on dispose', async () => {
  const kills = [], timers = new Map();
  let child;
  const runner = runSample({
    spawn: (file, args, options) => { assert.equal(file, '/bin/sh'); assert.deepEqual(args, ['-c', SAMPLE_SCRIPT]); assert.equal(options.detached, true); child = fakeChild(); return child; },
    kill: (pid, signal) => kills.push([pid, signal]),
    schedule: (fn, ms) => { timers.set(ms, fn); return ms; }, cancel: ms => timers.delete(ms),
  });
  const first = runner.sample();
  child.stdout.emit('data', Buffer.from('1\n---\n5\t1\tno')); child.stdout.emit('data', Buffer.from('de\n--- 0\n')); child.emit('close', 0, null);
  assert.deepEqual(await first, { memoryPressure: 'normal', top: [{ name: 'node', cpuPercent: 5, count: 1 }] });
  assert.equal(timers.size, 0, 'a finished sample cancels its deadline');
  const stuck = runner.sample();
  child.stdout.emit('data', Buffer.from('1\n---\n'));
  timers.get(1_500)();
  await assert.rejects(stuck, /timed out/);
  const late = child;
  late.emit('close', 0, null);
  assert.deepEqual(kills, [[-4242, 'SIGKILL']], 'the whole group is killed at the deadline');
  const flood = runner.sample();
  // The cap counts bytes, not decoded characters: 1,400 four-byte characters are 5,600 bytes.
  child.stdout.emit('data', Buffer.from('😀'.repeat(1_400)));
  await assert.rejects(flood, /too large/);
  assert.equal(kills.length, 2, 'oversized output kills the group');
  void runner.sample().catch(() => undefined);
  runner.dispose();
  assert.equal(kills.length, 3, 'dispose kills a live group');
  const exited = runner.sample();
  child.exitCode = 0;
  timers.get(1_500)();
  await assert.rejects(exited, /timed out/);
  assert.equal(kills.length, 3, 'a group whose leader exited is never signalled, since its id may be reused');
  const failed = runner.sample();
  child.emit('close', 2, null);
  await assert.rejects(failed, /exited 2/);
});

test('a real sample group is killed whole at the deadline', { skip: process.platform !== 'darwin' }, async t => {
  const marker = `vimicate-health-probe-${process.pid}-${Date.now()}`;
  // Both stages carry the marker; the first spins forever, the second waits on it.
  const runner = runSample({ script: `/usr/bin/awk 'BEGIN { while (1) {} }' m=${marker} | /usr/bin/awk '{ print }' m=${marker}; echo "--- 0"` });
  let pids = [];
  t.after(() => { runner.dispose(); for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } });
  const started = Date.now();
  // Settled into a value at once, so an early failure below can never leave an unhandled rejection.
  const sampling = runner.sample().then(() => 'resolved', error => error.message);
  await new Promise(resolve => setTimeout(resolve, 300));
  // The shell leader's own command line carries the marker too.
  pids = execFileSync('/usr/bin/pgrep', ['-f', marker], { encoding: 'utf8' }).trim().split('\n').map(Number);
  assert.equal(pids.length, 3, 'the leader and both stages are running');
  assert.match(await sampling, /timed out/);
  assert.ok(Date.now() - started < 2_500);
  await new Promise(resolve => setTimeout(resolve, 200));
  const alive = pids.filter(pid => { try { process.kill(pid, 0); return true; } catch (error) { assert.equal(error.code, 'ESRCH'); return false; } });
  assert.deepEqual(alive, [], 'no stage of the pipeline outlives the deadline');
});

test('reports only the short host name', () => {
  assert.equal(shortHostName('studiomac.local'), 'studiomac');
  assert.equal(shortHostName('evil\u0007<host>.example.com'), 'evilhost');
  assert.equal(shortHostName(undefined), '');
});

test('history p90 covers only the last five minutes and at most 512 reads', () => {
  let now = 1_000_000;
  const timings = createHistoryTimings({ now: () => now });
  assert.deepEqual(timings.summary(), { p90Ms: null, samples: 0 });
  for (let index = 1; index <= 10; index++) timings.record(index * 100);
  assert.deepEqual(timings.summary(), { p90Ms: 900, samples: 10 });
  timings.record(Number.NaN); timings.record(-1);
  assert.equal(timings.summary().samples, 10, 'invalid durations are ignored');
  now += 5 * 60_000 + 1;
  timings.record(50);
  assert.deepEqual(timings.summary(), { p90Ms: 50, samples: 1 }, 'older reads roll off');
  for (let index = 0; index < 600; index++) timings.record(10);
  assert.equal(timings.summary().samples, 512);
});

test('history timing counts only trusted, delivered first responses of history reads', () => {
  const timings = createHistoryTimings();
  const listen = historyTimingListener(timings);
  const trusted = { trusted: true };
  const rpc = (fields, metadata = trusted) => listen({ type: 'gateway.rpc', phase: 'response', outcome: 'ok', durationMs: 6000, firstResponse: true, ...fields }, metadata);
  rpc({ method: 'chat.history' });
  rpc({ method: 'vimicate.history.family', outcome: 'error', durationMs: 4000 });
  rpc({ method: 'chat.history', outcome: 'unavailable', firstResponse: undefined });
  rpc({ method: 'chat.history', outcome: 'suppressed' });
  rpc({ method: 'chat.history', firstResponse: undefined });
  rpc({ method: 'chat.history', firstResponse: false });
  rpc({ method: 'chat.history' }, { trusted: false });
  rpc({ method: 'chat.history' }, null);
  rpc({ method: 'sessions.list' });
  rpc({ method: 'chat.history', phase: 'handler' });
  listen(undefined, trusted);
  assert.deepEqual(timings.summary(), { p90Ms: 6000, samples: 2 });
});

test('history timing uses delivery time on the monotonic clock, so wall-clock steps and stamps change nothing', () => {
  let mono = 1_000_000;
  const timings = createHistoryTimings({ now: () => mono });
  const listen = historyTimingListener(timings);
  const rpc = (fields, durationMs) => listen({ type: 'gateway.rpc', method: 'chat.history', phase: 'response', outcome: 'ok', firstResponse: true, durationMs, ...fields }, { trusted: true });
  // A response queued before a re-subscription is a real recent read and counts, whatever its stamp says.
  rpc({ ts: Date.now() - 3_600_000 }, 6000);
  rpc({ ts: Date.now() + 3_600_000 }, 100);
  rpc({}, 200);
  assert.deepEqual(timings.summary(), { p90Ms: 6000, samples: 3 });
  mono += 5 * 60_000 + 1;
  rpc({}, 300);
  assert.deepEqual(timings.summary(), { p90Ms: 300, samples: 1 }, 'readings leave five minutes after delivery');
  // The cap keeps the newest deliveries.
  for (let index = 0; index < 600; index++) { mono += 1; rpc({}, index < 512 ? 6200 : 100); }
  assert.deepEqual(timings.summary(), { p90Ms: 6200, samples: 512 });
  for (let index = 0; index < 512; index++) { mono += 1; rpc({}, 100); }
  assert.deepEqual(timings.summary(), { p90Ms: 100, samples: 512 }, 'older readings are displaced first');
});

function manualTimers() {
  const timers = new Map(); let next = 0;
  return {
    schedule: (callback, ms) => { const id = ++next; timers.set(id, { callback, ms }); return id; },
    cancel: id => { timers.delete(id); },
    fire: ms => { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.callback(); } },
    count: () => timers.size,
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('the RPC subscription is held only while health is read, and released after two idle minutes', async () => {
  const timers = manualTimers();
  const subscriptions = [];
  const demand = createDemandTimings({ schedule: timers.schedule, cancel: timers.cancel,
    subscribe: async listener => { const entry = { listener, active: true }; subscriptions.push(entry); return () => { entry.active = false; }; } });
  assert.equal(subscriptions.length, 0, 'nothing is observed until someone reads');
  demand.touch(); demand.touch();
  await settle();
  assert.equal(subscriptions.length, 1, 'one subscription however many reads');
  for (let index = 0; index < 6; index++) subscriptions[0].listener({ type: 'gateway.rpc', method: 'chat.history', phase: 'response', outcome: 'ok', durationMs: 5200, firstResponse: true, ts: Date.now() }, { trusted: true });
  assert.deepEqual(demand.summary(), { p90Ms: 5200, samples: 6 });
  timers.fire(120_000);
  assert.equal(subscriptions[0].active, false, 'idle for two minutes: unsubscribed');
  assert.deepEqual(demand.summary(), { p90Ms: null, samples: 0 }, 'and the stale window is forgotten');
  demand.touch(); await settle();
  assert.equal(subscriptions.length, 2, 'the next read subscribes again');
  demand.dispose();
  assert.equal(subscriptions[1].active, false);
  assert.equal(timers.count(), 0);
  demand.touch(); await settle();
  assert.equal(subscriptions.length, 2, 'a disposed owner never subscribes');
});

test('a subscription that resolves after release is dropped, and a failed one is not retried', async () => {
  let release;
  let attemptsAfterRelease = 0;
  const early = createDemandTimings({ subscribe: async () => { attemptsAfterRelease++; return () => undefined; } });
  early.touch(); early.dispose(); await settle();
  assert.equal(attemptsAfterRelease, 0, 'released before it started: never subscribes');
  const late = createDemandTimings({ subscribe: () => new Promise(resolve => { release = resolve; }) });
  late.touch(); await settle(); late.dispose();
  let released = false;
  release(() => { released = true; }); await settle();
  assert.equal(released, true);
  let attempts = 0; const errors = [];
  const failing = createDemandTimings({ subscribe: async () => { attempts++; throw new Error('Cannot find module'); }, onError: error => errors.push(error.message) });
  failing.touch(); await settle(); failing.touch(); await settle();
  assert.equal(attempts, 1);
  assert.deepEqual(errors, ['Cannot find module']);
  assert.deepEqual(failing.summary(), { p90Ms: null, samples: 0 });
  failing.dispose();
});

function fakeHistogram() {
  return { max: 0, enabled: false, enable() { this.enabled = true; }, disable() { this.enabled = false; }, reset() { this.max = 0; } };
}

test('loop stalls report the current minute and buckets that ended under four minutes ago, by monotonic time', () => {
  let tick, now = 0;
  const histogram = fakeHistogram();
  const stalls = createLoopStallMonitor({ histogram: () => histogram, now: () => now, schedule: callback => { tick = callback; return 7; }, cancel: () => { tick = undefined; } });
  assert.equal(stalls.maxMs(), null, 'unknown before the service starts');
  stalls.start();
  histogram.max = 3_100e6;
  now = 60_000; tick();
  assert.equal(histogram.max, 0, 'each minute starts a new bucket');
  histogram.max = 400e6;
  assert.equal(stalls.maxMs(), 3100);
  now = 299_999;
  assert.equal(stalls.maxMs(), 3100, 'a stall in the first minute is shown for five minutes');
  now = 300_000;
  assert.equal(stalls.maxMs(), 400, 'and then rolls off even if no bucket rolled');
  for (let minute = 0; minute < 100; minute++) { now += 60_000; tick(); }
  stalls.stop();
  assert.equal(histogram.enabled, false);
  assert.equal(tick, undefined);
  assert.equal(stalls.maxMs(), null);
});

function harness({ sample, platform = 'darwin', timing = { p90Ms: 2400, samples: 6 } } = {}) {
  let now = 50_000, wall = 1_795_000_000_000;
  const calls = [], touches = [];
  const sampler = { sample: sample ?? (async () => { calls.push('sample'); return { memoryPressure: 'warning', top: TOP }; }) };
  const history = { touch: () => touches.push(now), summary: () => timing };
  const health = createHostHealth({ history, loopStalls: { maxMs: () => 3100 }, sampler, now: () => now, wallNow: () => wall,
    loadavg: () => [48.123, 39.456, 22.0], cores: () => 14, platform, hostName: () => 'studiomac.local' });
  return { health, calls, touches, timing, advance: ms => { now += ms; }, setWall: value => { wall = value; } };
}

test('caches only the process sample for 15 s of monotonic time; load and timings are read fresh', async () => {
  const { health, calls, touches, timing, advance, setWall } = harness();
  const first = await health.read();
  assert.deepEqual(first, {
    schemaVersion: 1, sampledAt: 1_795_000_000_000, hostName: 'studiomac', load: [48.12, 39.46, 22], cores: 14, memoryPressure: 'warning',
    gatewayStallMaxMs5m: 3100, historyP90Ms5m: 2400, historySamples5m: 6, top: TOP, topStale: false,
  });
  assert.equal(touches.length, 1, 'each read keeps the history subscription alive');
  setWall(1_795_000_000_000 - 3_600_000);
  timing.p90Ms = 5100;
  advance(14_999);
  const cached = await health.read();
  assert.equal(calls.length, 1, 'a wall-clock step does not change cache age');
  assert.equal(cached.historyP90Ms5m, 5100, 'history timing is not held by the process cache');
  advance(1);
  await health.read();
  assert.equal(calls.length, 2);
});

test('concurrent callers share one process sample', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let sampled = 0;
  const { health } = harness({ sample: async () => { sampled++; await gate; return { memoryPressure: 'normal', top: TOP }; } });
  const reads = [health.read(), health.read(), health.read()];
  release();
  const results = await Promise.all(reads);
  assert.equal(sampled, 1);
  assert.ok(results.every(result => result.top === results[0].top));
});

test('a failed listing reuses consumers under a minute old, marked stale, and the cache cannot extend that minute', async () => {
  let fail = false;
  const { health, advance } = harness({ sample: async () => { if (fail) throw new Error('timed out'); return { memoryPressure: 'normal', top: TOP }; } });
  const good = await health.read();
  fail = true; advance(15_000);
  const stale = await health.read();
  assert.equal(stale.topStale, true);
  assert.equal(stale.memoryPressure, 'unknown');
  assert.deepEqual(stale.top, good.top);
  advance(44_000);
  const reused = await health.read();
  assert.deepEqual(reused.top, good.top, 'still under a minute old at 59 s');
  advance(1_000);
  const expired = await health.read();
  assert.deepEqual(expired.top, [], 'a listing a minute old is not shown');
  assert.equal(expired.topStale, true);
});

test('other platforms report load without sampling processes', async () => {
  const { health } = harness({ platform: 'linux', sample: async () => { throw new Error('must not sample'); } });
  const result = await health.read();
  assert.equal(result.memoryPressure, 'unknown');
  assert.deepEqual(result.top, []);
  assert.equal(result.topStale, false);
});

test('a disposed reader refuses reads, including one whose sample was pending', async () => {
  let release;
  const { health } = harness({ sample: () => new Promise(resolve => { release = resolve; }) });
  const pending = health.read();
  health.dispose();
  release({ memoryPressure: 'normal', top: TOP });
  await assert.rejects(pending, /host health stopped/);
  await assert.rejects(health.read(), /host health stopped/);
});

function registered() {
  const methods = new Map(), services = [], samplers = [], subscriptions = [];
  registerHostHealth({ registerGatewayMethod: (name, handler, options) => methods.set(name, { handler, options }),
    registerService: service => services.push(service) }, {
    subscribe: async listener => { const entry = { listener, active: true }; subscriptions.push(entry); return () => { entry.active = false; }; },
    createSampler: () => { const sampler = { disposed: false, sample: async () => ({ memoryPressure: 'normal', top: TOP }), dispose() { this.disposed = true; } }; samplers.push(sampler); return sampler; } });
  const method = methods.get(HOST_HEALTH_METHOD);
  const call = params => new Promise(resolve => method.handler({ params, respond: (ok, payload, error) => resolve({ ok, payload, error }) }));
  return { method, services, samplers, subscriptions, call };
}

test('registers a read-scoped method that rejects parameters and answers only while its service runs', async () => {
  const { method, services, samplers, subscriptions, call } = registered();
  assert.deepEqual(method.options, { scope: 'operator.read' });
  assert.deepEqual(services.map(service => service.id), ['vimicate-host-health']);
  for (const params of [{ sessionKey: 'agent:main:x' }, ['x'], 'x']) {
    const refused = await call(params);
    assert.equal(refused.ok, false);
    assert.equal(refused.error.code, 'INVALID_REQUEST');
  }
  assert.equal((await call({})).error.code, 'UNAVAILABLE', 'not running before start');
  await services[0].start();
  assert.equal(subscriptions.length, 0, 'starting does not observe RPCs');
  const answered = await call({});
  assert.equal(answered.ok, true);
  assert.equal(answered.payload.schemaVersion, 1);
  await settle();
  assert.equal(subscriptions.length, 1, 'the first read subscribes');
  await services[0].stop();
  assert.equal(samplers[0].disposed, true);
  assert.equal(subscriptions[0].active, false, 'stop unsubscribes');
  assert.equal((await call(undefined)).error.code, 'UNAVAILABLE');
  await services[0].start();
  assert.equal((await call(null)).ok, true, 'a restart answers again with fresh state');
  assert.equal(samplers.length, 2);
  await services[0].stop();
});

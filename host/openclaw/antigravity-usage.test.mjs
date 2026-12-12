import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { AGY_TIMEOUT_MS, ANTIGRAVITY_USAGE_METHOD, createAgyRunner, createAntigravityUsage, findAgy, parseAntigravityUsage, registerAntigravityUsage } from './session-billing.mjs';

/** The shape `agy usage --json` 1.5.27 prints, with synthetic figures. */
function agyOutput({ gemini5h = 0.9147, geminiWeek = 0.9661, status = 'SUCCESS', extraBucket } = {}) {
  return JSON.stringify({ status, response: 'tab separated text', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: geminiWeek, reset_time: '2026-12-17T09:51:48Z' },
      { id: 'gemini-5h', window: '5h', remaining_fraction: gemini5h, reset_time: '2026-12-10T14:51:48Z' },
      ...(extraBucket ? [extraBucket] : [])] },
    { name: 'Claude and GPT models', buckets: [
      { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
      { id: '3p-5h', window: '5h', remaining_fraction: 1 }] },
  ] } } });
}
const GEMINI = { id: 'gemini', name: 'Gemini Models', windows: [
  { label: '5h', percentLeft: 91.5, resetAt: Date.parse('2026-12-10T14:51:48Z') },
  { label: 'Week', percentLeft: 96.6, resetAt: Date.parse('2026-12-17T09:51:48Z') }] };

/** A runner stand-in whose runs the test settles by hand. */
function manualRunner() {
  const runs = [];
  return { runs, disposed: 0, run() { return new Promise((resolve, reject) => runs.push({ resolve, reject })); }, dispose() { this.disposed += 1; } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('agy usage parses into one group per bucket prefix with the 5h window first', () => {
  assert.deepEqual(parseAntigravityUsage(agyOutput()), [GEMINI,
    { id: '3p', name: 'Claude and GPT models', windows: [{ label: '5h', percentLeft: 100 }, { label: 'Week', percentLeft: 100 }] }]);
});

test('a bucket of an unknown window is ignored without dropping its group', () => {
  for (const extraBucket of [{ id: 'gemini-monthly', window: 'monthly', remaining_fraction: 0.5 }, { id: 'gemini-toString', window: 'toString', remaining_fraction: 0.5 }]) {
    assert.deepEqual(parseAntigravityUsage(agyOutput({ extraBucket }))[0], GEMINI);
  }
});

test('malformed, failed or empty agy output is an error, never figures', () => {
  assert.throws(() => parseAntigravityUsage('not json'), /invalid JSON/);
  assert.throws(() => parseAntigravityUsage(agyOutput({ status: 'ERROR' })), /no quota groups/);
  assert.throws(() => parseAntigravityUsage(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [] } } })), /no quota groups/);
  const odd = JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Odd', buckets: [{ id: 'odd-5h', window: '5h', remaining_fraction: 1.5 }] },
    { name: 'Mixed', buckets: [{ id: 'a-5h', window: '5h', remaining_fraction: 0.5 }, { id: 'b-weekly', window: 'weekly', remaining_fraction: 0.5 }] },
    { name: 'Good', buckets: [{ id: 'good-5h', window: '5h', remaining_fraction: 0.1, reset_time: 'garbage' }] }] } } });
  assert.deepEqual(parseAntigravityUsage(odd), [{ id: 'good', name: 'Good', windows: [{ label: '5h', percentLeft: 10 }] }]);
});

test('a reading is stamped and reused from when its run started, not when it finished', async () => {
  let clock = 0;
  const runner = manualRunner();
  const usage = createAntigravityUsage({ runner, now: () => clock, wallNow: () => 1_000_000 + clock });
  const reads = [usage.read(), usage.read(), usage.read()];
  await settle();
  assert.equal(runner.runs.length, 1);
  // The run takes five seconds; a turn may end meanwhile, after agy sampled the quota.
  clock = 5_000;
  runner.runs[0].resolve(agyOutput());
  const values = await Promise.all(reads);
  assert.equal(values[0], values[2]);
  assert.equal(values[0].observedAt, 1_000_000);
  assert.deepEqual(values[0].groups[0], GEMINI);
  clock = 29_999;
  assert.equal(await usage.read(), values[0]);
  assert.equal(runner.runs.length, 1);
  clock = 30_000;
  const next = usage.read();
  await settle();
  runner.runs[1].resolve(agyOutput({ gemini5h: 0.5 }));
  assert.equal((await next).groups[0].windows[0].percentLeft, 50);
  assert.equal((await next).observedAt, 1_030_000);
});

test('a failed or unparseable run answers an error without figures and is reused too', async () => {
  let clock = 0;
  const runner = manualRunner();
  const usage = createAntigravityUsage({ runner, now: () => clock });
  const first = usage.read(); await settle();
  runner.runs[0].reject(new Error('agy usage timed out'));
  assert.deepEqual(await first, { schemaVersion: 1, error: 'agy usage timed out' });
  assert.deepEqual(await usage.read(), { schemaVersion: 1, error: 'agy usage timed out' });
  assert.equal(runner.runs.length, 1);
  clock = 30_000;
  const second = usage.read(); await settle();
  runner.runs[1].resolve('oops');
  assert.match((await second).error, /invalid JSON/);
  await usage.read();
  assert.equal(runner.runs.length, 2);
});

test('disposing the reader stops its runner and answers no figures afterwards', async () => {
  const runner = manualRunner();
  const usage = createAntigravityUsage({ runner, now: () => 0 });
  const pending = usage.read(); await settle();
  usage.dispose();
  assert.equal(runner.disposed, 1);
  runner.runs[0].resolve(agyOutput());
  assert.deepEqual(await pending, { schemaVersion: 1, error: 'agy usage stopped' });
  assert.deepEqual(await usage.read(), { schemaVersion: 1, error: 'agy usage stopped' });
  assert.equal(runner.runs.length, 1);
});

class FakeChild extends EventEmitter {
  constructor() { super(); this.pid = 4321; this.stdout = new EventEmitter(); this.stdout.destroyed = 0; this.stdout.destroy = () => { this.stdout.destroyed += 1; }; }
}
function fakeRunner(child, extra = {}) {
  const killed = [], timers = [], cancelled = [];
  const runner = createAgyRunner({ locate: () => '/opt/homebrew/bin/agy', env: { HOME: '/home/test' },
    spawn: (file, args, options) => { child.spawned = { file, args, options }; return child; },
    kill: (pid, signal) => killed.push([pid, signal]),
    schedule: (callback, ms) => { timers.push({ callback, ms }); return timers.length; }, cancel: id => cancelled.push(id), ...extra });
  return { runner, killed, timers, cancelled };
}

test('agy runs without a shell as its own process group and is killed on its 6 s deadline', async () => {
  const child = new FakeChild(), { runner, killed, timers, cancelled } = fakeRunner(child);
  const pending = runner.run();
  assert.deepEqual([child.spawned.file, child.spawned.args, child.spawned.options.detached, child.spawned.options.shell], ['/opt/homebrew/bin/agy', ['usage', '--json'], true, undefined]);
  assert.equal(AGY_TIMEOUT_MS, 6_000);
  assert.equal(timers[0].ms, 6_000);
  timers[0].callback();
  await assert.rejects(pending, /timed out/);
  assert.deepEqual(killed, [[-4321, 'SIGKILL']]);
  assert.equal(child.stdout.destroyed, 1);
  assert.deepEqual(cancelled, [1]);
});

test('after agy is reaped, a deadline closes the held output but never signals its possibly reused group id', async () => {
  const child = new FakeChild(), { runner, killed, timers } = fakeRunner(child);
  const pending = runner.run();
  // A descendant keeps the pipe open after the leader exits.
  child.emit('exit', 0, null);
  timers[0].callback();
  await assert.rejects(pending, /timed out/);
  assert.deepEqual(killed, []);
  assert.equal(child.stdout.destroyed, 1);
});

test('agy output is returned on a clean exit and refused on a failed exit, overflow or missing CLI', async () => {
  const ok = new FakeChild(), okRun = fakeRunner(ok), okPending = okRun.runner.run();
  ok.stdout.emit('data', Buffer.from('{"a":'));
  ok.stdout.emit('data', Buffer.from('1}'));
  ok.emit('exit', 0, null); ok.emit('close', 0, null);
  assert.equal(await okPending, '{"a":1}');
  assert.deepEqual(okRun.cancelled, [1]);
  assert.deepEqual(okRun.killed, []);
  const failed = new FakeChild(), failedPending = fakeRunner(failed).runner.run();
  failed.emit('close', 3, null);
  await assert.rejects(failedPending, /exited 3/);
  const big = new FakeChild(), bigRun = fakeRunner(big), bigPending = bigRun.runner.run();
  big.stdout.emit('data', Buffer.alloc(256 * 1024 + 1));
  await assert.rejects(bigPending, /too large/);
  assert.deepEqual(bigRun.killed, [[-4321, 'SIGKILL']]);
  await assert.rejects(createAgyRunner({ locate: () => undefined }).run(), /not installed/);
  assert.equal(findAgy(['/a/agy', '/b/agy'], file => file === '/b/agy'), '/b/agy');
  assert.equal(findAgy(['/a/agy'], () => false), undefined);
});

test('disposing the runner kills every run still in flight', async () => {
  const child = new FakeChild(), { runner, killed } = fakeRunner(child);
  const pending = runner.run();
  runner.dispose();
  await assert.rejects(pending, /stopped/);
  assert.deepEqual(killed, [[-4321, 'SIGKILL']]);
});

test('the Gateway method is read scoped, answers only while its service runs and disposes on stop', async () => {
  const methods = new Map(), services = [];
  let disposed = 0;
  registerAntigravityUsage({ registerGatewayMethod: (name, handler, options) => methods.set(name, { handler, options }), registerService: service => services.push(service) },
    { createUsage: () => ({ read: async () => ({ schemaVersion: 1, observedAt: 5, groups: [] }), dispose: () => { disposed += 1; } }) });
  const method = methods.get(ANTIGRAVITY_USAGE_METHOD);
  assert.deepEqual(method.options, { scope: 'operator.read' });
  const answers = [];
  const call = params => method.handler({ params, respond: (...args) => answers.push(args) });
  await call({});
  assert.equal(answers.at(-1)[2].code, 'UNAVAILABLE');
  services[0].start();
  await call({});
  assert.deepEqual(answers.at(-1), [true, { schemaVersion: 1, observedAt: 5, groups: [] }, undefined]);
  await call({ force: true });
  assert.equal(answers.at(-1)[2].code, 'INVALID_REQUEST');
  services[0].stop();
  assert.equal(disposed, 1);
  await call({});
  assert.equal(answers.at(-1)[2].code, 'UNAVAILABLE');
});

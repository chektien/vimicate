import os from 'node:os';
import path from 'node:path';
import { spawn as spawnChild } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

/**
 * Read-only host and Gateway health for Vimicate's status line. OpenClaw has
 * no host-load RPC, so this reports what the app needs to say "the host or
 * Gateway is struggling". That is load averages and core count, macOS memory
 * pressure, the Gateway event loop's longest stall, the Gateway's own
 * first-response time for history reads, and the top CPU consumers grouped by
 * executable name (never command lines or paths).
 *
 * Cost is bounded. The process sample (one /bin/sh pipeline that groups ps
 * output itself) is cached for 15 s and shared by concurrent callers. Spawning
 * it costs well under a millisecond of main-thread time, and the Gateway parses
 * at most five short lines. The pipeline leads its own process group, which the
 * main loop kills on a 1.5 s deadline, on oversized output and on stop. History timing
 * subscribes to the Gateway's trusted RPC diagnostics only while some client is
 * polling, because any subscriber turns on per-request observation for every
 * RPC. It unsubscribes after two minutes without a read. Ages use the
 * monotonic clock.
 */
export const HOST_HEALTH_METHOD = 'vimicate.host.health';
export const HOST_HEALTH_SCHEMA = 1;
/** Ordinary transcript reads and archived-history reads, as the app makes them. */
export const HISTORY_METHODS = new Set(['chat.history', 'vimicate.history.family']);
const WINDOW_MS = 5 * 60_000;
const BUCKET_MS = 60_000;
const BUCKETS = WINDOW_MS / BUCKET_MS;
const CACHE_MS = 15_000;
const SAMPLE_TIMEOUT_MS = 1_500;
const SUBSCRIPTION_IDLE_MS = 2 * 60_000;
const TOP_MAX_AGE_MS = 60_000;
const MAX_TIMINGS = 512;
const NAME_LIMIT = 40;
const PRESSURE = { 1: 'normal', 2: 'warning', 4: 'critical' };
const monotonic = () => performance.now();

/**
 * sysctl, then ps grouped by executable name and reduced to the top three
 * inside awk, which reads all of its input, so no early-exiting stage can fail
 * a good sample. `pipefail` reports a failed ps in the trailing status line.
 */
const TOP_AWK = '{c=$1; $1=""; sub(/^ +/, ""); n=$0; sub(/.*\\//, "", n); if (n != "") { s[n]+=c; k[n]++ }} '
  + 'END {for (n in s) if (s[n] >= 1) { for (i = 1; i <= 3; i++) if (!(i in v) || s[n] > v[i]) { for (j = 3; j > i; j--) if ((j-1) in v) { v[j]=v[j-1]; m[j]=m[j-1] } v[i]=s[n]; m[i]=n; break } } '
  + 'for (i = 1; i <= 3; i++) if (i in v) printf "%.1f\\t%d\\t%s\\n", v[i], k[m[i]], m[i]}';
export const SAMPLE_SCRIPT = [
  'set -o pipefail',
  '/usr/sbin/sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null || echo 0',
  'echo ---',
  `/bin/ps -Aceo pcpu=,comm= | /usr/bin/awk '${TOP_AWK}'`,
  'echo "--- $?"',
].join('\n');
const MAX_OUTPUT_BYTES = 4096;

export function memoryPressureLevel(text) {
  return PRESSURE[Number.parseInt(String(text).trim(), 10)] ?? 'unknown';
}

/** Parse the pipeline's output. A failed listing is null, so the caller can fall back; pressure stands alone. */
export function parseSample(stdout) {
  const lines = String(stdout).split('\n');
  const separator = lines.indexOf('---');
  const memoryPressure = separator === 1 ? memoryPressureLevel(lines[0]) : 'unknown';
  const statusAt = lines.findIndex((line, index) => index > separator && /^--- \d+$/u.test(line));
  if (separator !== 1 || statusAt < 0 || lines[statusAt] !== '--- 0') return { memoryPressure, top: null };
  const top = lines.slice(separator + 1, statusAt).slice(0, 3).flatMap(line => {
    const [cpu, count, ...rest] = line.split('\t');
    const name = rest.join(' ').replace(/[\u0000-\u001f\u007f/]/gu, '').trim().slice(0, NAME_LIMIT);
    const cpuPercent = Number(cpu), processes = Number(count);
    return name && Number.isFinite(cpuPercent) && Number.isInteger(processes) && processes > 0
      ? [{ name, cpuPercent: Math.round(cpuPercent), count: processes }] : [];
  });
  return { memoryPressure, top };
}

/**
 * Run the sample as the leader of its own process group (`spawn` honours
 * `detached`; `execFile` does not). The main loop owns the deadline and kills
 * the whole group, so no stage can outlive it. A group is killed only while
 * its leader is a live, unreaped child, which keeps the group id valid.
 */
export function runSample({ spawn = spawnChild, kill = process.kill.bind(process), schedule = setTimeout, cancel = clearTimeout, script = SAMPLE_SCRIPT } = {}) {
  const children = new Set();
  function killGroup(child) {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    try { kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  }
  return {
    sample() {
      return new Promise((resolve, reject) => {
        let child, settled = false, timer, bytes = 0;
        const chunks = [];
        const finish = (error, value) => {
          if (settled) return;
          settled = true; cancel(timer); children.delete(child); chunks.length = 0;
          if (error) reject(error); else resolve(value);
        };
        try {
          child = spawn('/bin/sh', ['-c', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' } });
        } catch (error) { finish(error); return; }
        children.add(child);
        timer = schedule(() => { killGroup(child); finish(new Error('host health sample timed out')); }, SAMPLE_TIMEOUT_MS);
        timer?.unref?.();
        // Raw bytes are counted before buffering, and nothing is kept once the sample settles.
        child.stdout?.on('data', chunk => {
          if (settled) return;
          bytes += chunk.length;
          if (bytes > MAX_OUTPUT_BYTES) { killGroup(child); finish(new Error('host health sample output too large')); return; }
          chunks.push(chunk);
        });
        child.once('error', error => finish(error));
        // A close after the deadline or an overflow decodes nothing.
        child.once('close', (code, signal) => {
          if (settled) return;
          finish(code === 0 ? undefined : new Error(`host health sample exited ${signal ?? code}`),
            code === 0 ? parseSample(Buffer.concat(chunks).toString('utf8')) : undefined);
        });
      });
    },
    dispose() { for (const child of children) killGroup(child); children.clear(); },
  };
}

/** History-read first-response times over the last five minutes, at most 512, in monotonic delivery order. */
export function createHistoryTimings({ now = monotonic } = {}) {
  const entries = [];
  function prune(at) {
    while (entries.length && (entries.length > MAX_TIMINGS || at - entries[0].at > WINDOW_MS)) entries.shift();
  }
  return {
    record(durationMs) {
      if (!Number.isFinite(durationMs) || durationMs < 0) return;
      const at = now();
      entries.push({ at, ms: durationMs });
      prune(at);
    },
    summary(at = now()) {
      prune(at);
      if (!entries.length) return { p90Ms: null, samples: 0 };
      const sorted = entries.map(entry => entry.ms).sort((a, b) => a - b);
      return { p90Ms: Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1)]), samples: sorted.length };
    },
    clear() { entries.length = 0; },
  };
}

/**
 * Count only trusted, delivered first responses of history reads, timed on
 * the monotonic clock when the observation reaches this listener. Wall-clock
 * stamps are not used, so clock steps cannot drop or reorder readings.
 * Dispatch is queued and drained in batches, so a response emitted just
 * before a re-subscription is a real, recent read and counts. The window is
 * measured from delivery, which usually trails emission by milliseconds and
 * at worst by the stalls the queue waits behind, small against five minutes.
 */
export function historyTimingListener(timings) {
  return (event, metadata) => {
    if (metadata?.trusted !== true || event?.type !== 'gateway.rpc' || event.phase !== 'response' || event.firstResponse !== true
      || (event.outcome !== 'ok' && event.outcome !== 'error') || !HISTORY_METHODS.has(event.method)) return;
    timings.record(event.durationMs);
  };
}

/** Subscribe through the public plugin SDK of the selected package. */
export async function subscribeRpcDiagnostics(packageRoot, listener) {
  const sdk = await import(pathToFileURL(path.join(packageRoot, 'dist', 'plugin-sdk', 'diagnostic-runtime.js')).href);
  if (typeof sdk.onInternalDiagnosticEvent !== 'function') throw new Error('diagnostic subscription unavailable');
  return sdk.onInternalDiagnosticEvent(listener, { include: ['gateway.rpc'], includeTrusted: ['gateway.rpc'] });
}

/**
 * Holds the RPC diagnostic subscription only while health is being read. The
 * first read subscribes; two minutes without one unsubscribes and forgets the
 * timings, since they no longer cover the window. A failed subscription is not
 * retried within this service run.
 */
export function createDemandTimings({ subscribe, timings = createHistoryTimings(), schedule = setTimeout, cancel = clearTimeout, onError = () => undefined }) {
  let state = 'idle', unsubscribe, idle, generation = 0;
  function release() {
    generation += 1;
    if (idle !== undefined) { cancel(idle); idle = undefined; }
    const current = unsubscribe; unsubscribe = undefined;
    if (state !== 'failed') state = 'idle';
    current?.();
    timings.clear();
  }
  return {
    touch() {
      if (state === 'failed' || state === 'disposed') return;
      if (idle !== undefined) cancel(idle);
      idle = schedule(() => { idle = undefined; release(); }, SUBSCRIPTION_IDLE_MS);
      idle?.unref?.();
      if (state !== 'idle') return;
      state = 'subscribing';
      const owned = generation;
      Promise.resolve().then(() => (owned === generation ? subscribe(historyTimingListener(timings)) : undefined)).then(handle => {
        if (owned !== generation) { handle?.(); return; }
        unsubscribe = handle; state = 'subscribed';
      }, error => { if (owned === generation) { state = 'failed'; onError(error); } });
    },
    summary(at) { return state === 'subscribed' ? timings.summary(at) : { p90Ms: null, samples: 0 }; },
    dispose() { release(); state = 'disposed'; },
  };
}

/** The Gateway event loop's longest delay over about the last five minutes, in ms. */
export function createLoopStallMonitor({ histogram = () => monitorEventLoopDelay({ resolution: 20 }), now = monotonic,
  schedule = (callback, ms) => setInterval(callback, ms), cancel = timer => clearInterval(timer) } = {}) {
  let monitor, timer;
  const buckets = [];
  const currentMs = () => (monitor && Number.isFinite(monitor.max) ? monitor.max / 1e6 : 0);
  function roll() {
    buckets.push({ at: now(), maxMs: currentMs() });
    monitor.reset();
    while (buckets.length > BUCKETS) buckets.shift();
  }
  return {
    start() {
      if (monitor) return;
      monitor = histogram();
      monitor.enable();
      timer = schedule(roll, BUCKET_MS);
      timer?.unref?.();
    },
    /** The current minute plus every bucket that ended under four minutes ago, so a stall leaves within five. */
    maxMs(at = now()) {
      if (!monitor) return null;
      let max = currentMs();
      for (const bucket of buckets) if (at - bucket.at < WINDOW_MS - BUCKET_MS && bucket.at <= at) max = Math.max(max, bucket.maxMs);
      return Math.round(max);
    },
    stop() {
      if (timer !== undefined) cancel(timer);
      monitor?.disable();
      monitor = undefined; timer = undefined; buckets.length = 0;
    },
  };
}

/** The machine's short name, as its owner would call it, never a domain or address. */
export function shortHostName(value) {
  return String(value ?? '').split('.')[0].replace(/[^A-Za-z0-9_-]/gu, '').slice(0, NAME_LIMIT);
}

/** Only the process sample is cached; load, stalls and history timing are read fresh each call. */
export function createHostHealth({ history, loopStalls, sampler, now = monotonic, wallNow = () => Date.now(),
  loadavg = () => os.loadavg(), cores = () => (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
  platform = process.platform, hostName = () => os.hostname() } = {}) {
  let disposed = false, cached, pending, lastTop;
  async function processes() {
    if (platform !== 'darwin' || !sampler) return { memoryPressure: 'unknown', top: [], topStale: false, expiresAt: now() + CACHE_MS };
    let result;
    try { result = await sampler.sample(); } catch { result = { memoryPressure: 'unknown', top: null }; }
    const at = now();
    if (result.top) lastTop = { at, top: result.top };
    // A failed listing may reuse a recent one, marked stale, never one a minute old.
    const reused = !result.top && lastTop && at - lastTop.at < TOP_MAX_AGE_MS ? lastTop : undefined;
    return { memoryPressure: result.memoryPressure, top: result.top ?? reused?.top ?? [], topStale: !result.top,
      expiresAt: reused ? Math.min(at + CACHE_MS, reused.at + TOP_MAX_AGE_MS) : at + CACHE_MS };
  }
  function external() {
    const at = now();
    if (cached && at < cached.expiresAt && at >= cached.at) return Promise.resolve(cached);
    pending ??= processes().then(value => { cached = { at, ...value }; return cached; }).finally(() => { pending = undefined; });
    return pending;
  }
  return {
    async read() {
      if (disposed) throw new Error('host health stopped');
      history?.touch();
      const sample = await external();
      if (disposed) throw new Error('host health stopped');
      const at = now();
      const timing = history?.summary(at) ?? { p90Ms: null, samples: 0 };
      return {
        schemaVersion: HOST_HEALTH_SCHEMA,
        sampledAt: wallNow(),
        hostName: shortHostName(hostName()),
        load: loadavg().slice(0, 3).map(value => Math.round(value * 100) / 100),
        cores: cores(),
        memoryPressure: sample.memoryPressure,
        gatewayStallMaxMs5m: loopStalls?.maxMs(at) ?? null,
        historyP90Ms5m: timing.p90Ms,
        historySamples5m: timing.samples,
        top: sample.top,
        topStale: sample.topStale,
      };
    },
    dispose() { disposed = true; cached = undefined; },
  };
}

/** The method answers only while its service runs; each start owns fresh state. */
export function registerHostHealth(api, { packageRoot, subscribe = listener => subscribeRpcDiagnostics(packageRoot, listener), createSampler = runSample } = {}) {
  let running;
  api.registerGatewayMethod(HOST_HEALTH_METHOD, async ({ params, respond }) => {
    if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params) || Object.keys(params).length)) {
      respond(false, undefined, { code: 'INVALID_REQUEST', message: `${HOST_HEALTH_METHOD} takes no parameters.` });
      return;
    }
    try {
      if (!running) throw new Error('host health is not running');
      respond(true, await running.health.read(), undefined);
    } catch (error) { respond(false, undefined, { code: 'UNAVAILABLE', message: error instanceof Error ? error.message : 'Host health unavailable.' }); }
  }, { scope: 'operator.read' });
  api.registerService({ id: 'vimicate-host-health',
    start() {
      if (running) return;
      const loopStalls = createLoopStallMonitor();
      const sampler = createSampler();
      const history = createDemandTimings({ subscribe, onError: error => api.logger?.warn?.(`vimicate host health: history timing unavailable: ${error instanceof Error ? error.message : String(error)}`) });
      running = { loopStalls, sampler, history, health: createHostHealth({ history, loopStalls, sampler }) };
      loopStalls.start();
    },
    stop() {
      const current = running; running = undefined;
      if (!current) return;
      current.health.dispose(); current.history.dispose(); current.loopStalls.stop(); current.sampler.dispose();
    } });
}

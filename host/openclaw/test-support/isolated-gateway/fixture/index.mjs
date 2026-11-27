// Test-only plugin for the disposable Gateway. It emits the Codex preamble event shape, which no scripted
// provider can, and measures which dist functions a call executes.
import { createRequire } from 'node:module';
import inspector from 'node:inspector';
import path from 'node:path';

let session, serial = 0;
const workers = new Map(), waiting = new Map();
const post = (method, params) => new Promise((resolve, reject) => session.post(method, params, (error, value) => (error ? reject(error) : resolve(value))));
const ask = (id, method, params) => new Promise((resolve, reject) => {
  const n = ++serial, key = `${id}:${n}`;
  waiting.set(key, message => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
  setTimeout(() => { if (waiting.delete(key)) reject(new Error('worker inspector timeout')); }, 5000).unref();
  post('NodeWorker.sendMessageToWorker', { sessionId: id, message: JSON.stringify({ id: n, method, params }) }).catch(reject);
});
const precise = { callCount: true, detailed: false };

export default { id: 'vimicate-gateway-fixture', name: 'Isolated Gateway fixture', register(api) {
  const { packageRoot, agentEvents } = api.pluginConfig;
  const method = (name, run) => api.registerGatewayMethod(name, async ({ params, respond }) => {
    try { respond(true, await run(params ?? {}), undefined); }
    catch (error) { respond(false, undefined, { code: 'UNAVAILABLE', message: String(error?.stack ?? error).slice(0, 800) }); }
  }, { scope: 'operator.read' });
  function counts(result) {
    const modules = {};
    for (const script of result) {
      // OpenClaw's own dist only. Package dependencies carry a dist of their own and are outside every pin set.
      const root = `${packageRoot}/dist/`, at = script.url.indexOf(root);
      if (!script.url.startsWith('file:') || at < 0) continue;
      // A module's own top-level function is unnamed and starts at offset 0. Only called functions count.
      const called = script.functions.filter(fn => fn.ranges[0].count > 0 && !(fn.functionName === '' && fn.ranges[0].startOffset === 0))
        .map(fn => [`${fn.functionName}@${fn.ranges[0].startOffset}`, fn.ranges[0].count]);
      if (called.length) modules[script.url.slice(at + root.length).split('?')[0]] = Object.fromEntries(called);
    }
    return modules;
  }
  method('fixture.noop', () => ({}));
  method('fixture.preamble', ({ sessionKey, sessionId, runId, text }) => {
    const { a: emit } = createRequire(path.join(packageRoot, 'package.json'))(path.join(packageRoot, 'dist', agentEvents));
    if (emit?.name !== 'emitAgentEvent') throw new Error('agent event export differs');
    emit({ runId, stream: 'lifecycle', sessionKey, sessionId, data: { phase: 'start', startedAt: Date.now() } });
    emit({ runId, stream: 'item', data: { kind: 'preamble', phase: 'update', source: 'codex-app-server', itemId: `${runId}-item`, progressText: text } });
    return { emitted: true };
  });
  method('fixture.reachStart', async () => {
    if (!session) {
      session = new inspector.Session();
      session.connect();
      session.on('NodeWorker.attachedToWorker', async ({ params }) => {
        workers.set(params.sessionId, params.workerInfo.url);
        try { await ask(params.sessionId, 'Profiler.enable'); await ask(params.sessionId, 'Profiler.startPreciseCoverage', precise); } catch { workers.delete(params.sessionId); }
      });
      session.on('NodeWorker.detachedFromWorker', ({ params }) => workers.delete(params.sessionId));
      session.on('NodeWorker.receivedMessageFromWorker', ({ params }) => {
        const message = JSON.parse(params.message), key = `${params.sessionId}:${message.id}`, done = waiting.get(key);
        waiting.delete(key);
        done?.(message);
      });
      await post('Profiler.enable');
      await post('Profiler.startPreciseCoverage', precise);
      await post('NodeWorker.enable', { waitForDebuggerOnStart: false });
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    for (const id of workers.keys()) await ask(id, 'Profiler.takePreciseCoverage').catch(() => {});
    await post('Profiler.takePreciseCoverage');
    return { workers: workers.size };
  });
  method('fixture.reachTake', async () => {
    const main = counts((await post('Profiler.takePreciseCoverage')).result), worker = {};
    for (const [id, url] of workers) {
      const taken = await ask(id, 'Profiler.takePreciseCoverage').catch(() => undefined);
      const modules = taken && counts(taken.result);
      if (modules && Object.keys(modules).length) (worker[url.slice(url.lastIndexOf('/dist/') + 6)] ??= []).push(modules);
    }
    return { main, worker };
  });
  // Workers that start after freshStart, each held until its coverage is on, with everything it then executes.
  // Agent database workers that already run are ended first, as after a worker exit, so the broker has to start new ones.
  let fresh;
  method('fixture.freshStart', async () => {
    if (fresh) throw new Error('already measuring');
    const own = new inspector.Session(), started = new Map(), existing = new Map(), replies = new Map(), agentWorkers = new Set(), gone = new Set();
    let n = 0;
    own.connect();
    const send = (verb, params) => new Promise((resolve, reject) => own.post(verb, params, (error, value) => (error ? reject(error) : resolve(value))));
    const tell = (id, verb, params) => new Promise((resolve, reject) => {
      const key = `${id}:${++n}`, message = JSON.stringify({ id: n, method: verb, params });
      replies.set(key, reply => (reply.error ? reject(new Error(reply.error.message)) : resolve(reply.result)));
      setTimeout(() => { if (replies.delete(key)) reject(new Error('worker inspector timeout')); }, 5000).unref();
      send('NodeWorker.sendMessageToWorker', { sessionId: id, message }).catch(reject);
    });
    own.on('NodeWorker.receivedMessageFromWorker', ({ params }) => {
      const reply = JSON.parse(params.message), key = `${params.sessionId}:${reply.id}`, done = replies.get(key);
      if (reply.method === 'Debugger.scriptParsed' && reply.params.url.endsWith('/dist/state/openclaw-agent-execution.worker.js')) agentWorkers.add(params.sessionId);
      replies.delete(key);
      done?.(reply);
    });
    own.on('NodeWorker.detachedFromWorker', ({ params }) => gone.add(params.sessionId));
    own.on('NodeWorker.attachedToWorker', async ({ params: { sessionId, workerInfo, waitingForDebugger } }) => {
      const url = workerInfo.url.slice(workerInfo.url.lastIndexOf('/dist/') + 6).split('?')[0];
      if (!waitingForDebugger) { existing.set(sessionId, url); return; }
      try {
        await tell(sessionId, 'Profiler.enable');
        await tell(sessionId, 'Profiler.startPreciseCoverage', precise);
        started.set(sessionId, { url, modules: {}, evaluated: [] });
      } finally { await tell(sessionId, 'Runtime.runIfWaitingForDebugger').catch(() => {}); }
    });
    await send('NodeWorker.enable', { waitForDebuggerOnStart: true });
    await new Promise(resolve => setTimeout(resolve, 500));
    for (const [id, url] of existing) if (url === 'infra/sqlite-store.worker.js') {
      await tell(id, 'Debugger.enable');
      await tell(id, 'Debugger.disable');
    }
    for (const id of agentWorkers) tell(id, 'Runtime.evaluate', { expression: 'process.exit(0)' }).catch(() => {});
    for (let i = 0; i < 100 && ![...agentWorkers].every(id => gone.has(id)); i++) await new Promise(resolve => setTimeout(resolve, 50));
    if (![...agentWorkers].every(id => gone.has(id))) throw new Error('an agent database worker did not end');
    fresh = { own, send, tell, started };
    return { ended: agentWorkers.size };
  });
  method('fixture.freshTake', async () => {
    for (const [id, { modules, evaluated }] of fresh.started) {
      const taken = await fresh.tell(id, 'Profiler.takePreciseCoverage').catch(() => undefined);
      for (const [name, called] of Object.entries(taken ? counts(taken.result) : {})) Object.assign(modules[name] ??= {}, called);
      for (const { url } of taken?.result ?? []) if (url.startsWith('file:') && url.includes(`${packageRoot}/dist/`)) evaluated.push(url.slice(url.indexOf(`${packageRoot}/dist/`) + packageRoot.length + 6).split('?')[0]);
    }
    return { workers: [...fresh.started.values()] };
  });
  method('fixture.freshStop', async () => {
    const { own, send } = fresh;
    fresh = undefined;
    await send('NodeWorker.disable');
    own.disconnect();
    return {};
  });
} };

import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createVimicateNarrationStateStore, VIMICATE_NARRATION_STATE_FILENAME } from './vimicate-narration-state-store.mjs';
import { createVimicateNarrationRecordContract, captureNarrationEvent } from './vimicate-narration-record-contract.mjs';

const workerContract = 'vimicate-narration-worker-v1';
const maximumPending = 32;
const maximumInputBytes = 1024 * 1024;
const operationTimeoutMs = 60_000;
export const VIMICATE_NARRATION_BUSY = 'VIMICATE_NARRATION_BUSY';

// The worker owns the existing store and record contract. File checks, atomic
// writes, schema validation and immutable paging remain at those same owners.
if (!isMainThread && workerData?.contract === workerContract) {
  const store = createVimicateNarrationStateStore({ vimicateDir: workerData.vimicateDir });
  const contract = createVimicateNarrationRecordContract(store);
  let queue = Promise.resolve();
  parentPort.on('message', ({ id, method, value }) => {
    queue = queue.then(async () => {
      try {
        if (!['storeProbe', 'probe', 'record', 'request'].includes(method)) throw new Error('unsupported narration operation');
        const result = method === 'storeProbe' ? await store.probe() : await contract[method](value);
        parentPort.postMessage({ id, result });
      } catch (error) {
        parentPort.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
      }
    });
  });
}

export function createVimicateNarrationWorker({ vimicateDir, onFailure }) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { contract: workerContract, vimicateDir },
    // Do not inherit a CLI's --test/--input-type or main-process preload flags.
    execArgv: [], name: 'vimicate-narration'
  });
  const pending = new Map();
  let nextId = 0;
  let failure;
  let closing = false;
  let stopPromise;
  let probing;

  function settle(id, error, result) {
    const task = pending.get(id);
    if (!task) return;
    pending.delete(id);
    clearTimeout(task.timer);
    if (error) task.reject(error); else task.resolve(result);
    if (!pending.size) worker.unref();
  }
  function fail(error) {
    if (failure) return;
    failure = error;
    for (const id of pending.keys()) settle(id, failure);
    void worker.terminate();
    // Readiness belongs to the plugin even when no RPC is waiting for a reply.
    void Promise.resolve().then(() => onFailure?.(failure)).catch(() => {});
  }
  worker.on('message', ({ id, error, result }) => {
    settle(id, error ? new Error(error) : undefined, result);
  });
  worker.on('error', fail);
  worker.on('exit', code => {
    if (!closing || pending.size) fail(new Error(`narration worker exited (${code})`));
  });
  worker.unref();

  function call(method, value) {
    if (failure) return Promise.reject(failure);
    if (closing) return Promise.reject(new Error('narration worker stopped'));
    // Keep two slots for the single serialized event writer and health check.
    const limit = method === 'request' ? maximumPending - 2 : maximumPending;
    if (pending.size >= limit) return Promise.reject(Object.assign(
      new Error('narration worker capacity reached'), { code: VIMICATE_NARRATION_BUSY }
    ));
    if (Buffer.byteLength(JSON.stringify(value ?? null)) > maximumInputBytes) return Promise.reject(new Error('narration request exceeds byte bound'));
    const id = ++nextId;
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const timer = setTimeout(() => fail(new Error('narration worker timed out')), operationTimeoutMs);
    pending.set(id, { resolve, reject, timer, promise });
    worker.ref();
    try { worker.postMessage({ id, method, value }); }
    catch (error) { settle(id, error); }
    return promise;
  }

  return {
    file: path.join(vimicateDir, VIMICATE_NARRATION_STATE_FILENAME),
    storeProbe: () => call('storeProbe'),
    probe: () => {
      if (closing || failure) return call('probe');
      probing ??= call('probe').finally(() => { probing = undefined; });
      return probing;
    },
    request: params => call('request', params),
    record: event => {
      const captured = captureNarrationEvent(event);
      return captured ? call('record', captured) : Promise.resolve('ignored');
    },
    stop() {
      if (!stopPromise) {
        closing = true;
        stopPromise = (async () => {
          await Promise.allSettled([...pending.values()].map(task => task.promise));
          await worker.terminate();
        })();
      }
      return stopPromise;
    }
  };
}

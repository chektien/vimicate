// Test-only lifecycle owner. Cold native setup/capture is not operation latency.
export function awaitArchiveFixture(child, {
  label, startupMs, operationMs = 30_000, readinessType = 'archive-reader-ready',
  operationLabel = 'paging/disposal', closedEvent, stop,
}) {
  return new Promise((resolve, reject) => {
    let phase = 'initialization';
    let failure;
    let ready = false;
    let stdout = '', stderr = '';
    let timer;
    const started = performance.now();
    let initialized;
    const fail = error => {
      if (failure) return;
      failure = error;
      clearTimeout(timer);
      // Settlement belongs to close/exit, not to the request to terminate.
      // The caller must not remove the fixture while a worker still uses it.
      try {
        Promise.resolve(stop()).catch(error => { failure = new AggregateError([failure, error]); });
      } catch (error) { failure = new AggregateError([failure, error]); }
    };
    const arm = ms => {
      clearTimeout(timer);
      timer = setTimeout(() => fail(new Error(`${label} ${phase} timed out after ${ms}ms`)), ms);
    };
    const append = (stream, data) => {
      if (failure) return;
      if (stream === 'stdout') stdout += data;
      else stderr += data;
      if (stdout.length + stderr.length > 4 * 1024 * 1024) fail(new Error(`${label} output limit exceeded`));
    };
    const out = data => append('stdout', data);
    const err = data => append('stderr', data);
    const message = value => {
      if (failure || value?.type !== readinessType) return;
      if (ready) return fail(new Error(`${label} duplicate reader readiness`));
      ready = true;
      initialized = performance.now();
      phase = operationLabel;
      arm(operationMs);
    };
    const error = value => fail(value);
    child.stdout?.on('data', out);
    child.stderr?.on('data', err);
    child.on('message', message);
    child.once('error', error);
    child.once(closedEvent, (code, signal) => {
      clearTimeout(timer);
      child.off('message', message);
      child.off('error', error);
      child.stdout?.off('data', out);
      child.stderr?.off('data', err);
      if (failure || code !== 0 || signal || !ready) {
        const error = new Error(`${failure?.message ?? `${label} exited before successful completion (${code}, ${signal ?? 'no signal'}, ready=${ready})`}
${stderr}`, { cause: failure });
        // A native nonzero exit can prove a broken control only after readiness.
        // Timeouts, duplicate readiness and other lifecycle faults never become
        // that expected native error, even if an exit-code race also reports 1.
        Object.assign(error, { code: failure || !ready ? undefined : code,
          nativeExitCode: code, signal, stdout, stderr, ready, phase });
        reject(error);
      } else resolve({ stdout, stderr, code, signal, initializationMs: initialized - started,
        operationMs: performance.now() - initialized });
    });
    arm(startupMs);
  });
}

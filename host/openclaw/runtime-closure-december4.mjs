import { HOST_CLOSURE_DECEMBER_4_A } from './host-closure-december4-a.mjs';
import { HOST_CLOSURE_DECEMBER_4_B } from './host-closure-december4-b.mjs';
import { HOST_CLOSURE_DECEMBER_4_C } from './host-closure-december4-c.mjs';
import { HOST_CLOSURE_DECEMBER_4_D } from './host-closure-december4-d.mjs';
import { HOST_CLOSURE_DECEMBER_4_E } from './host-closure-december4-e.mjs';
import { HOST_CLOSURE_DECEMBER_4_F } from './host-closure-december4-f.mjs';
import { HOST_CLOSURE_DECEMBER_4_G } from './host-closure-december4-g.mjs';
import { HOST_CLOSURE_DECEMBER_4_H } from './host-closure-december4-h.mjs';
import { HOST_CLOSURE_DECEMBER_4_I } from './host-closure-december4-i.mjs';

/**
 * The 2026.12.4 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.4`, no evaluation) of the same three
 * rooted closures as 12.3 (history, dispatch and measured). Each 12.3 root is
 * mapped to its 12.4 chunk through the reviewed 12.3 to 12.4 specifier map, the
 * file-level owner map or, where a stem has several chunks, the exact set of
 * top-level functions. `session-row-projection` has two 12.4 chunks, a
 * re-export shim and the owner, which adds `exactRowInputBytes` to the 12.3
 * function set. The owner is the root.
 *
 * 12.4 keeps the 12.3 worker layout. The worker entry set is the same by name
 * stem, and the shared worker host bundle is still followed whole by prefix.
 * The remote node worker archive under `dist/worker-artifacts/` is outside this
 * boundary, as on 12.3.
 *
 * `accepted` lists exact digests of the sorted name/hash list, one per
 * composition: stock, the core composition and core plus Talk, over one path set
 * of 4,153 files. Neither composition adds a path. On started 12.4 Gateways
 * (isolated, stock and core plus Talk), precise V8 coverage per process and
 * worker found 1,048 modules that 29 plugin read scenarios repeatably executed
 * above a no-op baseline, across five worker URLs, plus a fresh backfill
 * worker's evaluation. 26 of them escape the history and dispatch roots alone,
 * none escapes the folded closure, and dropping `session-row-projection` leaves
 * it outside, so the measured roots stand for those repeatable paths. That does
 * not prove every module a read can execute is pinned. Main-thread modules seen
 * in only some samples are not asserted (37 distinct outside the pins on stock
 * and 24 on core plus Talk). By name and frequency they are the held agent turn
 * and Gateway timers, startup and maintenance, not shown read dependencies.
 */
export const HOST_CLOSURE_DECEMBER_4_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-Dio6B2O3.mjs', 'chat-history-budget-BYpk8YpS.mjs', 'session-utils.fs-C1yfF-r-.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark--qWhZN-p.mjs',
    'runtime-process-entrypoints-Ck9nSkls.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js',
    'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-6emxh6sF.mjs', 'core-handlers-C69CWueO.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-CVauZ6_E.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-DaQQMrBm.mjs', 'gateway-prewarm.js', 'logger-file-worker-BohP-sqR.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-BoDqa6aR.mjs',
    'node-worker-bundle-installer-DkDhQAoV.mjs', 'placement-projector-C5dZ5tO8.mjs',
    'placement-record-D3ydGBfo.mjs', 'placement-store-BknoupVV.mjs', 'placement-turn-authority-BXiT8Ugk.mjs', 'server-connection-work-BZlp1Ai6.mjs',
    'server-cron-B0AbUPfr.mjs', 'server-instance-runtime-CKzhEVLf.mjs', 'server-reload-managed-BqUhkkto.mjs', 'server-request-context-BLroCsCi.mjs',
    'server-worker-placement-startup-BEuR1WCA.mjs', 'service-DpXHmSl8.mjs', 'session-activity-summary-state-xTiXDs_2.mjs',
    'session-controller.operation-LTSKa662.mjs', 'session-meta-read-CX1yRnqC.mjs', 'session-meta-store-CU1Fwbgb.mjs',
    'session-row-projection-x9InEavn.mjs', 'ws-compression-CF0q8lMl.mjs', 'ws-connection-DyrDuVUI.mjs']),
});
export const HOST_CLOSURE_DECEMBER_4_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-DeLpKdZp.mjs', 'sessions-read-6emxh6sF.mjs',
  'chat-history-pages-Dio6B2O3.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-CVauZ6_E.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-ChmlPZdt.mjs',
  'worker-task-pool-CXAiczfc.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_4_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_4_TABLES = Object.freeze(['core-handlers-C69CWueO.mjs']);
export const HOST_CLOSURE_DECEMBER_4 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_4_A, ...HOST_CLOSURE_DECEMBER_4_B, ...HOST_CLOSURE_DECEMBER_4_C,
    ...HOST_CLOSURE_DECEMBER_4_D, ...HOST_CLOSURE_DECEMBER_4_E, ...HOST_CLOSURE_DECEMBER_4_F, ...HOST_CLOSURE_DECEMBER_4_G,
    ...HOST_CLOSURE_DECEMBER_4_H, ...HOST_CLOSURE_DECEMBER_4_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.4, stock.
    Object.freeze({ files: 4153, digest: '3db997342baef7200f8444bdef4d72535935d504b534a70f0e3aea4d42cda8b8' }),
    // The 12.4 runtime-row composition (agent repo devloop/u9 6761a4f, all 15 carry rows), from
    // build-runtime-20261204.py. Seven owners inside this boundary change, as on 12.3, among them
    // the Claude CLI session history index and the model catalog worker. The 12.4 core publisher
    // (devloop/u9 round 4, fc98387) gives these bytes too.
    Object.freeze({ files: 4153, digest: '064c6600c52f1545d148a4c9f58bd228cca1df0cf0f67f5c892abecd30797004' }),
    // Core plus the six-owner 12.4 Talk publisher (devloop/u9 6761a4f on the builder candidate, and
    // round 4 fc98387 after the core publisher, both give it). agent-consult-tool is the
    // one Talk owner inside this boundary, so a change to it or to any core owner inside needs a re-pin.
    Object.freeze({ files: 4153, digest: '75b176ed75f96e7305986740efd3d83e74de3393023851c997bde2539dafb5b5' }),
  ]),
});

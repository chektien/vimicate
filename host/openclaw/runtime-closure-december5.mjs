import { HOST_CLOSURE_DECEMBER_5_A } from './host-closure-december5-a.mjs';
import { HOST_CLOSURE_DECEMBER_5_B } from './host-closure-december5-b.mjs';
import { HOST_CLOSURE_DECEMBER_5_C } from './host-closure-december5-c.mjs';
import { HOST_CLOSURE_DECEMBER_5_D } from './host-closure-december5-d.mjs';
import { HOST_CLOSURE_DECEMBER_5_E } from './host-closure-december5-e.mjs';
import { HOST_CLOSURE_DECEMBER_5_F } from './host-closure-december5-f.mjs';
import { HOST_CLOSURE_DECEMBER_5_G } from './host-closure-december5-g.mjs';
import { HOST_CLOSURE_DECEMBER_5_H } from './host-closure-december5-h.mjs';
import { HOST_CLOSURE_DECEMBER_5_I } from './host-closure-december5-i.mjs';

/**
 * The 2026.12.5 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11, 12.3 and 12.4
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.5`, no evaluation) of the same three
 * rooted closures as 12.4 (history, dispatch and measured). Each 12.4 root is
 * mapped to its 12.5 chunk through the agent repo's 12.4 to 12.5 owner map and
 * checked by the exact set of top-level functions where a stem has several
 * chunks (`service` has 33). Every root's functions are equal to 12.4 apart from
 * chunk names, except `gateway-prewarm.js` (TLS renewal, tool invocation and
 * install replacement only). `sessions-read` and the worker placement startup
 * change import letters only. The 4,153 paths are the 12.4 paths file for file,
 * 61 of them changed beyond chunk names, among them the reset owners that end
 * public sharing (#212899).
 *
 * 12.5 keeps the 12.4 worker layout (the same worker entry stems), and the
 * shared worker host bundle is still followed whole by prefix. The remote node
 * worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list, one each for
 * stock, the core composition and core plus Talk, measured on the agent repo's
 * 12.5 core and Talk publishers (devloop/u10 round 3). On a started, isolated stock 12.5 Gateway, precise
 * V8 coverage per process and worker found 1,048 modules that 29 plugin read
 * scenarios repeatably executed above a no-op baseline, with worker calls summed
 * per pool, across five worker URLs, plus a fresh backfill worker's evaluation.
 * 26 of them escape the history and dispatch roots alone, none escapes the
 * folded closure, and dropping `session-row-projection` leaves it outside, so
 * the measured roots stand for those repeatable paths. That does not prove every
 * module a read can execute is pinned. Main-thread modules seen in only some
 * samples are not asserted.
 */
export const HOST_CLOSURE_DECEMBER_5_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-BbaYrLTU.mjs', 'chat-history-budget-B1CvsCyj.mjs', 'session-utils.fs-C1yfF-r-.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Bjw5ppe4.mjs',
    'runtime-process-entrypoints-Ck9nSkls.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js',
    'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-Coh7kjXT.mjs', 'core-handlers-dgV2tuwG.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-BMEy546t.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-DaQQMrBm.mjs', 'gateway-prewarm.js', 'logger-file-worker-BohP-sqR.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-5sz1Ch_g.mjs',
    'node-worker-bundle-installer-DkDhQAoV.mjs', 'placement-projector-C5dZ5tO8.mjs',
    'placement-record-D3ydGBfo.mjs', 'placement-store-DN92w-pE.mjs', 'placement-turn-authority-BXiT8Ugk.mjs', 'server-connection-work-DZmle2-f.mjs',
    'server-cron-D-qG0394.mjs', 'server-instance-runtime-BHcyk5L1.mjs', 'server-reload-managed-CksrHGMH.mjs', 'server-request-context-eMmrsUVG.mjs',
    'server-worker-placement-startup-D3P4rHG_.mjs', 'service-B_lJK0Ym.mjs', 'session-activity-summary-state-CrtnHJHQ.mjs',
    'session-controller.operation-CwADoVXI.mjs', 'session-meta-read-Bsjqj1LY.mjs', 'session-meta-store-DQBK7q6M.mjs',
    'session-row-projection-DIdWwUDR.mjs', 'ws-compression-CF0q8lMl.mjs', 'ws-connection-IZdylBxm.mjs']),
});
export const HOST_CLOSURE_DECEMBER_5_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-CqyuF_4Y.mjs', 'sessions-read-Coh7kjXT.mjs',
  'chat-history-pages-BbaYrLTU.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-BMEy546t.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-BaPi9D4P.mjs',
  'worker-task-pool-CXAiczfc.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_5_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_5_TABLES = Object.freeze(['core-handlers-dgV2tuwG.mjs']);
export const HOST_CLOSURE_DECEMBER_5 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_5_A, ...HOST_CLOSURE_DECEMBER_5_B, ...HOST_CLOSURE_DECEMBER_5_C,
    ...HOST_CLOSURE_DECEMBER_5_D, ...HOST_CLOSURE_DECEMBER_5_E, ...HOST_CLOSURE_DECEMBER_5_F, ...HOST_CLOSURE_DECEMBER_5_G,
    ...HOST_CLOSURE_DECEMBER_5_H, ...HOST_CLOSURE_DECEMBER_5_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.5, stock.
    Object.freeze({ files: 4153, digest: 'b8c39ce24408b03624e11fb7a659286adeffa56769661a7cd667864b9ae5a988' }),
    // The 12.5 core publisher (patch-openclaw-runtime-20261205.py, devloop/u10 round 3) on stock.
    Object.freeze({ files: 4153, digest: 'cde706be0d057b7bebc14c5a4a40b15f6b4fea213e051c35f0152e47e188def1' }),
    // Core, then the 12.5 Talk publisher, then a core rerun.
    Object.freeze({ files: 4153, digest: '89a5915cb30835024416fffc08bd50e97af8bdb118007f77fd7f4e1eb68dadf9' }),
  ]),
});

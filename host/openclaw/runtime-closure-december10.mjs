import { HOST_CLOSURE_DECEMBER_10_A } from './host-closure-december10-a.mjs';
import { HOST_CLOSURE_DECEMBER_10_B } from './host-closure-december10-b.mjs';
import { HOST_CLOSURE_DECEMBER_10_C } from './host-closure-december10-c.mjs';
import { HOST_CLOSURE_DECEMBER_10_D } from './host-closure-december10-d.mjs';
import { HOST_CLOSURE_DECEMBER_10_E } from './host-closure-december10-e.mjs';
import { HOST_CLOSURE_DECEMBER_10_F } from './host-closure-december10-f.mjs';
import { HOST_CLOSURE_DECEMBER_10_G } from './host-closure-december10-g.mjs';
import { HOST_CLOSURE_DECEMBER_10_H } from './host-closure-december10-h.mjs';
import { HOST_CLOSURE_DECEMBER_10_I } from './host-closure-december10-i.mjs';

/**
 * The 2026.12.10 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.7
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.10`, no evaluation) of the same three
 * rooted closures as 12.7 (history, dispatch and measured). Each 12.7 root,
 * dynamic owner and table maps to the one 12.10 chunk of its stem that declares
 * the 12.7 owner's functions. Where a stem has two chunks the other is a
 * re-export stub with no functions. `service` has twelve candidates and only
 * `service-CQDzqxH5.mjs` shares the 12.7 owner's functions. Stock
 * `gateway-prewarm.js` and `agent-command-local` still load the projection
 * through its re-export stub (`session-row-projection-DJtb2NC0.mjs`) by a
 * dynamic import, so the stub stays a measured root. 12.10 keeps the 12.7
 * worker entries.
 *
 * 12.10 is three releases on from 12.7 (12.8, 12.9 and 12.10). Of the 48 named
 * owners 3 keep their bytes, 12 are equal apart from chunk names and 33 changed.
 * The five bound history owners keep every export letter the adapter binds. Of
 * the 4,255 12.7 paths, through the owner map 1,238 keep their bytes, 1,409 are
 * equal apart from chunk names and 1,562 changed beyond names (435 of them only
 * rename minified identifiers). 46 are gone and 27 left the boundary. 101 paths
 * are new to it, which makes 4,283.
 *
 * The shared worker host bundle is still followed whole by prefix. The remote
 * node worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list. Only stock 12.10
 * is accepted until the agent repo's 12.10 core and Talk publishers exist. Any
 * other composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_10_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-n7_AQ9vJ.mjs', 'chat-history-budget-e6gWhNxi.mjs', 'session-utils.fs-CYySXfy0.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-xdOarXjl.mjs',
    'runtime-process-entrypoints-DNU06bmF.mjs', 'plugin-sdk/session-store-runtime.js',
    'config/sessions/session-transcript.worker.js', 'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-c1oWdy0R.mjs', 'core-handlers-DLT0IPac.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js',
    'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-CHqre6NX.mjs',
    'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-L7G0hCd6.mjs', 'gateway-prewarm.js', 'logger-file-worker-x0eChrbk.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-CA45iEQu.mjs',
    'node-worker-bundle-installer-BxRqh0rL.mjs', 'placement-projector-B3JVcj3B.mjs', 'placement-record-CbFr-NUE.mjs',
    'placement-store-Dg4x7RT4.mjs', 'placement-turn-authority-Chc7k-I1.mjs', 'server-connection-work-CfMbFJji.mjs',
    'server-cron-DtAUYxRq.mjs', 'server-instance-runtime-x3BQDnLX.mjs', 'server-reload-managed-DHBJQssB.mjs',
    'server-request-context-OLxXiwW5.mjs', 'server-worker-placement-startup-B9qQX7Tl.mjs', 'service-CQDzqxH5.mjs',
    'session-activity-summary-state-BtORr9gO.mjs', 'session-controller.operation-CST_ghm4.mjs',
    'session-meta-read-C0DaCgUN.mjs', 'session-meta-store-ChwoMiEn.mjs', 'session-row-projection-BaXKMM9b.mjs',
    'session-row-projection-DJtb2NC0.mjs', 'ws-compression-DSsi839J.mjs', 'ws-connection-DzwcSj9z.mjs']),
});
export const HOST_CLOSURE_DECEMBER_10_DYNAMIC = Object.freeze([
  'server-plugin-in-process-dispatch-C3pGF279.mjs', 'sessions-read-c1oWdy0R.mjs', 'chat-history-pages-n7_AQ9vJ.mjs',
  'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
  'session-row-transcript-backfill.worker-CHqre6NX.mjs', 'config/sessions/session-transcript-projection-publication.worker.js',
  'session-accessor.sqlite-read-scope-VGy8d8-r.mjs', 'worker-task-pool-BhQ4SoNW.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_10_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_10_TABLES = Object.freeze(['core-handlers-DLT0IPac.mjs']);
export const HOST_CLOSURE_DECEMBER_10 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_10_A, ...HOST_CLOSURE_DECEMBER_10_B, ...HOST_CLOSURE_DECEMBER_10_C,
    ...HOST_CLOSURE_DECEMBER_10_D, ...HOST_CLOSURE_DECEMBER_10_E, ...HOST_CLOSURE_DECEMBER_10_F, ...HOST_CLOSURE_DECEMBER_10_G,
    ...HOST_CLOSURE_DECEMBER_10_H, ...HOST_CLOSURE_DECEMBER_10_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.10, stock.
    Object.freeze({ files: 4283, digest: 'b2ab535771b3268d2fc4977879f967b215dad8631da4045f4e76a9a740decc46' }),
    // The 2026.12.10 core publisher on stock.
    Object.freeze({ files: 4283, digest: '4b7a8afb3b3d63e86eeb0720e0426d2363498fd07f724820e5cfa315cec87edd' }),
    // Core plus the 2026.12.10 Talk publisher.
    Object.freeze({ files: 4283, digest: '556d5dc66e7572fd93e4f0022ea79dbce42baa20cacbf65685b98e112e222557' }),
  ]),
});

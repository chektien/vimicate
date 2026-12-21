import { HOST_CLOSURE_DECEMBER_15_A } from './host-closure-december15-a.mjs';
import { HOST_CLOSURE_DECEMBER_15_B } from './host-closure-december15-b.mjs';
import { HOST_CLOSURE_DECEMBER_15_C } from './host-closure-december15-c.mjs';
import { HOST_CLOSURE_DECEMBER_15_D } from './host-closure-december15-d.mjs';
import { HOST_CLOSURE_DECEMBER_15_E } from './host-closure-december15-e.mjs';
import { HOST_CLOSURE_DECEMBER_15_F } from './host-closure-december15-f.mjs';
import { HOST_CLOSURE_DECEMBER_15_G } from './host-closure-december15-g.mjs';
import { HOST_CLOSURE_DECEMBER_15_H } from './host-closure-december15-h.mjs';
import { HOST_CLOSURE_DECEMBER_15_I } from './host-closure-december15-i.mjs';

/**
 * The 2026.12.15 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.14
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.15`, no evaluation) of the same
 * three rooted closures as 12.14 (history, dispatch and measured). Each 12.14
 * root, dynamic owner and table maps to the one 12.15 chunk of its stem that
 * declares the 12.14 owner's functions. Stock `gateway-prewarm.js` still loads
 * the session row projection through its re-export stub
 * (`session-row-projection-DJfkkIez.mjs`) by dynamic import, so the stub stays
 * a measured root. 12.15 keeps the 12.14 worker entries.
 *
 * The closure holds 4,397 paths (up from 4,338 in 12.14). The owners history,
 * run truth, billing and the history proof depend on were read (see
 * `sqlite-history-profiles-december15.mjs` and `history-proof.mjs`).
 *
 * The shared worker host bundle is still followed whole by prefix. The remote
 * node worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list. Stock 12.15 is
 * accepted now; composed core and core plus Talk digests are added by
 * `audit-composed-release.mjs --apply`. Any other composition is refused by
 * history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_15_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-FFjtXt6B.mjs', 'chat-history-budget-BBHtzO0W.mjs', 'session-utils.fs-DhSuMWqo.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Ca_iXpj7.mjs',
    'runtime-process-entrypoints-DbXye3aF.mjs', 'plugin-sdk/session-store-runtime.js',
    'config/sessions/session-transcript.worker.js', 'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-qDeJgCTB.mjs', 'core-handlers-C-J-Lhcl.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js',
    'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-BRGHhIvL.mjs',
    'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-BepXVFbH.mjs', 'gateway-prewarm.js', 'logger-file-worker-I2igvGvN.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-DKQEuHLN.mjs',
    'node-worker-bundle-installer-CU7hmuZS.mjs', 'placement-projector-DsK7w5cQ.mjs', 'placement-record-RneezwOf.mjs',
    'placement-store-CZq5Qi3G.mjs', 'placement-turn-authority-DOYwdeYy.mjs', 'server-connection-work-BWsVw2sb.mjs',
    'server-cron-Cgm9BrSJ.mjs', 'server-instance-runtime-zhEwLeeX.mjs', 'server-reload-managed-BHiifCLK.mjs',
    'server-request-context-BLxfQA5f.mjs', 'server-worker-placement-startup-D24yxG2X.mjs', 'service-Cm6innvO.mjs',
    'session-activity-summary-state-BL2RevjV.mjs', 'session-controller.operation-Crb6bZTQ.mjs',
    'session-meta-read-Cd4XjnAz.mjs', 'session-meta-store-DgMd0BbS.mjs', 'session-row-projection-Bx5CW9tS.mjs',
    'session-row-projection-DJfkkIez.mjs', 'ws-compression-iKiC1qXO.mjs', 'ws-connection-Cd3H-LaT.mjs']),
});
export const HOST_CLOSURE_DECEMBER_15_DYNAMIC = Object.freeze([
  'server-plugin-in-process-dispatch-DUuETZCu.mjs', 'sessions-read-qDeJgCTB.mjs', 'chat-history-pages-FFjtXt6B.mjs',
  'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
  'session-row-transcript-backfill.worker-BRGHhIvL.mjs', 'config/sessions/session-transcript-projection-publication.worker.js',
  'session-accessor.sqlite-read-scope-O2WK6tk8.mjs', 'worker-task-pool-CyCjkScq.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_15_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_15_TABLES = Object.freeze(['core-handlers-C-J-Lhcl.mjs']);
export const HOST_CLOSURE_DECEMBER_15 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_15_A, ...HOST_CLOSURE_DECEMBER_15_B, ...HOST_CLOSURE_DECEMBER_15_C,
    ...HOST_CLOSURE_DECEMBER_15_D, ...HOST_CLOSURE_DECEMBER_15_E, ...HOST_CLOSURE_DECEMBER_15_F,
    ...HOST_CLOSURE_DECEMBER_15_G, ...HOST_CLOSURE_DECEMBER_15_H, ...HOST_CLOSURE_DECEMBER_15_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.15, stock.
    Object.freeze({ files: 4397, digest: '9b932b404ddacac308418cbe0c35d1e119c339aec7ddfb08dbaf221de343e2e1' }),
    // The 2026.12.15 core publisher on stock.
    Object.freeze({ files: 4397, digest: '389a3fcb11e65d544f2d8844abebd810065126954471ec9aaaedab1d97a0213c' }),
    // Core plus the 2026.12.15 Talk publisher.
    Object.freeze({ files: 4397, digest: '0aec3373d039b949482a554c5003021d02f0c23ebf69d52f6c92848238507a8b' }),
  ]),
});

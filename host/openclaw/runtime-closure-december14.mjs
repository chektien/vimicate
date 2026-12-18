import { HOST_CLOSURE_DECEMBER_14_A } from './host-closure-december14-a.mjs';
import { HOST_CLOSURE_DECEMBER_14_B } from './host-closure-december14-b.mjs';
import { HOST_CLOSURE_DECEMBER_14_C } from './host-closure-december14-c.mjs';
import { HOST_CLOSURE_DECEMBER_14_D } from './host-closure-december14-d.mjs';
import { HOST_CLOSURE_DECEMBER_14_E } from './host-closure-december14-e.mjs';
import { HOST_CLOSURE_DECEMBER_14_F } from './host-closure-december14-f.mjs';
import { HOST_CLOSURE_DECEMBER_14_G } from './host-closure-december14-g.mjs';
import { HOST_CLOSURE_DECEMBER_14_H } from './host-closure-december14-h.mjs';
import { HOST_CLOSURE_DECEMBER_14_I } from './host-closure-december14-i.mjs';

/**
 * The 2026.12.14 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.13
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.14`, no evaluation) of the same three
 * rooted closures as 12.13 (history, dispatch and measured). Each 12.13 root,
 * dynamic owner and table maps to the one 12.14 chunk of its stem that declares
 * the 12.13 owner's functions. Where a stem has several chunks the others are
 * re-export stubs with no functions. Stock `gateway-prewarm.js` and
 * `agent-command-local` still load the projection through its stub
 * (`session-row-projection-Dn1m0sQY.mjs`) by a dynamic import, so the stub stays
 * a measured root. 12.14 keeps the 12.13 worker entries.
 *
 * 12.14 is a small step from 12.13. Through the owner map, of the 4,326 12.13
 * paths 2,004 keep their bytes, 2,147 are equal apart from chunk names and 175
 * changed. One of them, the Gateway's own release lease, is no longer reached
 * (openclaw#223779), and 13 paths are new, which makes 4,338. With imports,
 * exports and letters set aside, 83 paths hold changed statements, and several
 * of those only moved code into the new chunks. The owners history, run truth,
 * billing and the history proof depend on were read (see
 * `sqlite-history-profiles-december14.mjs` and `history-proof.mjs`).
 *
 * The shared worker host bundle is still followed whole by prefix. The remote
 * node worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list: stock 12.14, the
 * agent repo's 12.14 core publisher on stock, and core plus its 12.14 Talk
 * publisher (written by `audit-composed-release.mjs --apply`). Any other
 * composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_14_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-D4JdKBQh.mjs', 'chat-history-budget-CfRCXAmu.mjs', 'session-utils.fs-CcP8t5JV.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-BCUU8c4O.mjs',
    'runtime-process-entrypoints-DNU06bmF.mjs', 'plugin-sdk/session-store-runtime.js',
    'config/sessions/session-transcript.worker.js', 'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read--yCXA7Wc.mjs', 'core-handlers-CMA7QPqD.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js',
    'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-SellOscP.mjs',
    'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-BC7sJER2.mjs', 'gateway-prewarm.js', 'logger-file-worker-DfHa2N_Z.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-BSweOOoT.mjs',
    'node-worker-bundle-installer-CqoO0bR4.mjs', 'placement-projector-C3ZeuVP6.mjs', 'placement-record-Bnl3ojdk.mjs',
    'placement-store-BMboLVi_.mjs', 'placement-turn-authority-BhiywDIa.mjs', 'server-connection-work-DwVTKtai.mjs',
    'server-cron-DDEyUnTr.mjs', 'server-instance-runtime-BESx1F6L.mjs', 'server-reload-managed-RGdjUhVc.mjs',
    'server-request-context-C_xOl7xp.mjs', 'server-worker-placement-startup-DX3bUvV1.mjs', 'service-C_VA9BHh.mjs',
    'session-activity-summary-state-BoA6xTBL.mjs', 'session-controller.operation-jbJ814ts.mjs',
    'session-meta-read-D-XYu48x.mjs', 'session-meta-store-CX62PeP4.mjs', 'session-row-projection-c6hDVT9c.mjs',
    'session-row-projection-Dn1m0sQY.mjs', 'ws-compression-DD4BRGhW.mjs', 'ws-connection-DTyUt1-w.mjs']),
});
export const HOST_CLOSURE_DECEMBER_14_DYNAMIC = Object.freeze([
  'server-plugin-in-process-dispatch-BC83DDLC.mjs', 'sessions-read--yCXA7Wc.mjs', 'chat-history-pages-D4JdKBQh.mjs',
  'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
  'session-row-transcript-backfill.worker-SellOscP.mjs', 'config/sessions/session-transcript-projection-publication.worker.js',
  'session-accessor.sqlite-read-scope-D5njURQ5.mjs', 'worker-task-pool-wfox3YXZ.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_14_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_14_TABLES = Object.freeze(['core-handlers-CMA7QPqD.mjs']);
export const HOST_CLOSURE_DECEMBER_14 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_14_A, ...HOST_CLOSURE_DECEMBER_14_B, ...HOST_CLOSURE_DECEMBER_14_C,
    ...HOST_CLOSURE_DECEMBER_14_D, ...HOST_CLOSURE_DECEMBER_14_E, ...HOST_CLOSURE_DECEMBER_14_F,
    ...HOST_CLOSURE_DECEMBER_14_G, ...HOST_CLOSURE_DECEMBER_14_H, ...HOST_CLOSURE_DECEMBER_14_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.14, stock.
    Object.freeze({ files: 4338, digest: '4e1be2b757bc26a176482791eaa34bab481acc1ed78c02bf7485cb9332ce9d90' }),
    // The 2026.12.14 core publisher on stock.
    Object.freeze({ files: 4338, digest: '04fd77be9900fa9538baad3f6473c365a849fcbfac04db1ba09079caa4a33930' }),
    // Core plus the 2026.12.14 Talk publisher.
    Object.freeze({ files: 4338, digest: '67c0d3bc9e88839564a0fc479fb5569d88b396e0af000acc466ffb681e53902a' }),
  ]),
});

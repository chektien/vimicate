import { HOST_CLOSURE_DECEMBER_7_A } from './host-closure-december7-a.mjs';
import { HOST_CLOSURE_DECEMBER_7_B } from './host-closure-december7-b.mjs';
import { HOST_CLOSURE_DECEMBER_7_C } from './host-closure-december7-c.mjs';
import { HOST_CLOSURE_DECEMBER_7_D } from './host-closure-december7-d.mjs';
import { HOST_CLOSURE_DECEMBER_7_E } from './host-closure-december7-e.mjs';
import { HOST_CLOSURE_DECEMBER_7_F } from './host-closure-december7-f.mjs';
import { HOST_CLOSURE_DECEMBER_7_G } from './host-closure-december7-g.mjs';
import { HOST_CLOSURE_DECEMBER_7_H } from './host-closure-december7-h.mjs';
import { HOST_CLOSURE_DECEMBER_7_I } from './host-closure-december7-i.mjs';

/**
 * The 2026.12.7 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.6
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.7`, no evaluation) of the same three
 * rooted closures as 12.6 (history, dispatch and measured). Each 12.6 root,
 * dynamic owner and table maps to the one 12.7 chunk of its stem with the same
 * top-level functions. Where a stem has two chunks the other is a re-export stub
 * with no functions, so `chat-history-pages`, `session-row-projection` and the
 * other paired stems keep their declaring chunk. `service` has seven candidates
 * and only `service-DMtQGkP_.mjs` shares the 12.6 owner's functions. Stock
 * `gateway-prewarm.js` and `agent-command-local` still load the projection
 * through its 118-byte stub (`session-row-projection-CA02uVj0.mjs`) by a dynamic
 * import, so the stub stays a measured root.
 *
 * 12.7 is a small release next to 12.6. Of the 48 named owners 7 keep their
 * bytes, 31 are equal apart from chunk names and 10 changed. The five bound
 * history owners keep every export letter. Of the 4,254 12.6 paths, through the
 * owner map 1,912 keep their bytes, 1,922 are equal apart from chunk names and
 * 417 changed beyond names (219 of them only rename import letters). 2 are gone
 * (`operator-messages`, `plugin-state-publication`) and `tool-call-shared` left
 * the boundary. 4 paths are new to it, which makes 4,255.
 *
 * 12.7 keeps the 12.6 worker entries. The shared worker host bundle is still
 * followed whole by prefix. The remote node worker archive under
 * `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list. Only stock 12.7 is
 * accepted until the agent repo's 12.7 core and Talk publishers exist. Any other
 * composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_7_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-CeZqWSzH.mjs', 'chat-history-budget-BTib64kt.mjs', 'session-utils.fs-KJQPS53i.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-DYy_lFc6.mjs',
    'runtime-process-entrypoints-aji4OZtM.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js',
    'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-DIalEUgL.mjs', 'core-handlers-Ca--r4XF.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-C1_HOpq4.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-DOhNkBft.mjs', 'gateway-prewarm.js', 'logger-file-worker-Dk21Duf2.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-CVV_T3lq.mjs',
    'node-worker-bundle-installer-BWMqsoHC.mjs', 'placement-projector-YEuQQqqd.mjs',
    'placement-record-BqXEHpOM.mjs', 'placement-store-C1JYTWRo.mjs', 'placement-turn-authority-pO8moNjX.mjs', 'server-connection-work-5APQF_Bh.mjs',
    'server-cron-DKo9Zgex.mjs', 'server-instance-runtime-CJRJ948y.mjs', 'server-reload-managed-B1r9F25b.mjs', 'server-request-context-DWeg68tV.mjs',
    'server-worker-placement-startup-YhRs1H49.mjs', 'service-DMtQGkP_.mjs', 'session-activity-summary-state-qlP29W2o.mjs',
    'session-controller.operation-DNMkRApQ.mjs', 'session-meta-read-7F8t5jZ6.mjs', 'session-meta-store-BLckrxIS.mjs',
    'session-row-projection-A-9xUa5A.mjs', 'session-row-projection-CA02uVj0.mjs', 'ws-compression-DSsi839J.mjs',
    'ws-connection-DjUQKHk2.mjs']),
});
export const HOST_CLOSURE_DECEMBER_7_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-D_qXa6Id.mjs', 'sessions-read-DIalEUgL.mjs',
  'chat-history-pages-CeZqWSzH.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-C1_HOpq4.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-Cf2GlLCl.mjs',
  'worker-task-pool-CsmJWD4Q.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_7_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_7_TABLES = Object.freeze(['core-handlers-Ca--r4XF.mjs']);
export const HOST_CLOSURE_DECEMBER_7 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_7_A, ...HOST_CLOSURE_DECEMBER_7_B, ...HOST_CLOSURE_DECEMBER_7_C,
    ...HOST_CLOSURE_DECEMBER_7_D, ...HOST_CLOSURE_DECEMBER_7_E, ...HOST_CLOSURE_DECEMBER_7_F, ...HOST_CLOSURE_DECEMBER_7_G,
    ...HOST_CLOSURE_DECEMBER_7_H, ...HOST_CLOSURE_DECEMBER_7_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.7, stock.
    Object.freeze({ files: 4255, digest: '14a4e4fcf12e21bdc8a4885ce58bc4280ad3b6ceee82ae3d6a2035dcabc5f428' }),
    // The 2026.12.7 U12 core publisher on stock. Installed until the BUG-158 publisher runs, so it stays accepted
    // through that cutover and can be dropped once the BUG-158 core is live.
    Object.freeze({ files: 4255, digest: 'f1193c995b726cb6a8171017b894f59c0c93fdb8bee6235aa9773af776427840' }),
    // Core (U12) plus the 2026.12.7 Talk publisher. The same cutover rule applies.
    Object.freeze({ files: 4255, digest: 'be5e6b5759ec3e23cf4a0d09457c2664c92d2a2acc3645bb839defa1d516ea08' }),
    // The 2026.12.7 core publisher on stock with the BUG-158 history owner (agent devloop/b158 9666712).
    Object.freeze({ files: 4255, digest: '09aaa40499568ce63756e976a4521e2476cf56d94c43e393997d680d4553b7bd' }),
    // Core (BUG-158) plus the 2026.12.7 Talk publisher.
    Object.freeze({ files: 4255, digest: 'b1a53457f90589b6ef48331cfff2c12e8cf919dfed9d0168fb723e7a47638976' }),
  ]),
});

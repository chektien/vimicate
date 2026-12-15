import { HOST_CLOSURE_DECEMBER_11_A } from './host-closure-december11-a.mjs';
import { HOST_CLOSURE_DECEMBER_11_B } from './host-closure-december11-b.mjs';
import { HOST_CLOSURE_DECEMBER_11_C } from './host-closure-december11-c.mjs';
import { HOST_CLOSURE_DECEMBER_11_D } from './host-closure-december11-d.mjs';
import { HOST_CLOSURE_DECEMBER_11_E } from './host-closure-december11-e.mjs';
import { HOST_CLOSURE_DECEMBER_11_F } from './host-closure-december11-f.mjs';
import { HOST_CLOSURE_DECEMBER_11_G } from './host-closure-december11-g.mjs';
import { HOST_CLOSURE_DECEMBER_11_H } from './host-closure-december11-h.mjs';
import { HOST_CLOSURE_DECEMBER_11_I } from './host-closure-december11-i.mjs';

/**
 * The 2026.12.11 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.10
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.11`, no evaluation) of the same three
 * rooted closures as 12.10 (history, dispatch and measured). Each 12.10 root,
 * dynamic owner and table maps to the one 12.11 chunk of its stem that declares
 * the 12.10 owner's functions. Where a stem has two chunks the other is a
 * re-export stub with no functions. `service` has seven candidates and only
 * `service-DmhAWHYj.mjs` shares the 12.10 owner's functions. Stock
 * `gateway-prewarm.js` and `agent-command-local` still load the projection
 * through its re-export stub (`session-row-projection-Dv3FCXct.mjs`) by a
 * dynamic import, so the stub stays a measured root.
 * 12.11 keeps the 12.10 worker entries.
 *
 * 12.11 is one release on from 12.10. Of the 48 named owners 8 keep their
 * bytes, 32 are equal apart from chunk names and 8 changed. The five bound
 * history owners keep every export letter the adapter binds. Of the 4,283 12.10
 * paths, through the owner map 1,911 keep their bytes, 2,110 are equal apart
 * from chunk names and 259 changed beyond names. 3 are gone. Two only moved
 * their functions into files already inside: the session state notice text
 * into the chat display projection (openclaw#218525) and the requester store
 * key into the requester tool policy (openclaw#218339). The third,
 * `infra/shared-worker-host-internal-runtime-context`, keeps its functions under
 * a new stem, `infra/shared-worker-host-reasoning-tags-batch`. That and
 * `provider-endpoint-match` (split out of the plugin metadata provider facts)
 * are the 2 new paths, which makes 4,282.
 *
 * The shared worker host bundle is still followed whole by prefix. The remote
 * node worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list: stock 12.11, the
 * agent repo's 12.11 core publisher on stock, and core plus its 12.11 Talk
 * publisher (written by `audit-composed-release.mjs --apply`). Any other
 * composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_11_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-BqEr_k2i.mjs', 'chat-history-budget-CRPiYSB5.mjs', 'session-utils.fs-CwCLEIHO.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-CD5DVw3u.mjs',
    'runtime-process-entrypoints-DNU06bmF.mjs', 'plugin-sdk/session-store-runtime.js',
    'config/sessions/session-transcript.worker.js', 'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-KooK30m4.mjs', 'core-handlers-Om_ccHwM.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js',
    'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-CfBttbI-.mjs',
    'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-L7G0hCd6.mjs', 'gateway-prewarm.js', 'logger-file-worker-BfBTq2nV.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-CMzcHxdj.mjs',
    'node-worker-bundle-installer-BxRqh0rL.mjs', 'placement-projector-B3JVcj3B.mjs', 'placement-record-D6F_Bfwp.mjs',
    'placement-store-DixJEDgJ.mjs', 'placement-turn-authority-CBFKq4Li.mjs', 'server-connection-work-DAmWIyrW.mjs',
    'server-cron-Dgsiyte2.mjs', 'server-instance-runtime-Za6UGjLi.mjs', 'server-reload-managed-DymMydQy.mjs',
    'server-request-context-OO-R599n.mjs', 'server-worker-placement-startup-qQzNzdPc.mjs', 'service-DmhAWHYj.mjs',
    'session-activity-summary-state-BiQcvPWu.mjs', 'session-controller.operation-D_OEfINa.mjs',
    'session-meta-read-D7-1Sg2U.mjs', 'session-meta-store-DbbTZAI-.mjs', 'session-row-projection-5hMmbBjV.mjs',
    'session-row-projection-Dv3FCXct.mjs', 'ws-compression-DSsi839J.mjs', 'ws-connection-BaX_2ezL.mjs']),
});
export const HOST_CLOSURE_DECEMBER_11_DYNAMIC = Object.freeze([
  'server-plugin-in-process-dispatch-DONOLwhw.mjs', 'sessions-read-KooK30m4.mjs', 'chat-history-pages-BqEr_k2i.mjs',
  'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
  'session-row-transcript-backfill.worker-CfBttbI-.mjs', 'config/sessions/session-transcript-projection-publication.worker.js',
  'session-accessor.sqlite-read-scope-ucVtRyGv.mjs', 'worker-task-pool-DivJL0k9.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_11_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_11_TABLES = Object.freeze(['core-handlers-Om_ccHwM.mjs']);
export const HOST_CLOSURE_DECEMBER_11 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_11_A, ...HOST_CLOSURE_DECEMBER_11_B, ...HOST_CLOSURE_DECEMBER_11_C,
    ...HOST_CLOSURE_DECEMBER_11_D, ...HOST_CLOSURE_DECEMBER_11_E, ...HOST_CLOSURE_DECEMBER_11_F,
    ...HOST_CLOSURE_DECEMBER_11_G, ...HOST_CLOSURE_DECEMBER_11_H, ...HOST_CLOSURE_DECEMBER_11_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.11, stock.
    Object.freeze({ files: 4282, digest: '48c26828e1e6f0c7b842bc130b91174d70be5c9db97351c8a5cd109dc65214f2' }),
    // The 2026.12.11 core publisher on stock.
    Object.freeze({ files: 4282, digest: '914b165062834031f5ec54f28b510927b0a037b2936c35fdb6317cda9bed5aac' }),
    // Core plus the 2026.12.11 Talk publisher.
    Object.freeze({ files: 4282, digest: '44c194b6499a93e1c2568af43368fe089dfcd1f6e6bef984e4803b41270dc3a9' }),
  ]),
});

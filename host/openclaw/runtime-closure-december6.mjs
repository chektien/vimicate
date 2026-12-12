import { HOST_CLOSURE_DECEMBER_6_A } from './host-closure-december6-a.mjs';
import { HOST_CLOSURE_DECEMBER_6_B } from './host-closure-december6-b.mjs';
import { HOST_CLOSURE_DECEMBER_6_C } from './host-closure-december6-c.mjs';
import { HOST_CLOSURE_DECEMBER_6_D } from './host-closure-december6-d.mjs';
import { HOST_CLOSURE_DECEMBER_6_E } from './host-closure-december6-e.mjs';
import { HOST_CLOSURE_DECEMBER_6_F } from './host-closure-december6-f.mjs';
import { HOST_CLOSURE_DECEMBER_6_G } from './host-closure-december6-g.mjs';
import { HOST_CLOSURE_DECEMBER_6_H } from './host-closure-december6-h.mjs';
import { HOST_CLOSURE_DECEMBER_6_I } from './host-closure-december6-i.mjs';

/**
 * The 2026.12.6 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.5
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.6`, no evaluation) of the same three
 * rooted closures as 12.5 (history, dispatch and measured). Each 12.5 root,
 * dynamic owner and table is mapped to its 12.6 chunk through the agent repo's
 * 12.5 to 12.6 owner map. Where a stem has several 12.6 chunks the exact set of
 * top-level functions picks one (`service` has 40 candidates). For
 * `chat-history-pages` and `session-row-projection` no chunk has the 12.5 set,
 * and the other chunk is a re-export stub, so the declaring chunk is the owner.
 * Stock `gateway-prewarm.js` and `agent-command-local` load the projection through
 * its 118-byte stub (`session-row-projection-BBw_dNuw.mjs`) by a dynamic import the
 * static audit does not follow, so the stub is a measured root of its own. A
 * missing stub then fails the boundary before the projection import can.
 *
 * 12.6 is a rewrite release. 18 of the 47 owners are equal to 12.5 apart from
 * chunk names, `transcript-display-position` keeps its 12.5 file and 28 changed.
 * The bound history owners keep every export letter. Of the 4,153 12.5 paths,
 * through the owner map 1,167 keep their bytes, 1,389 are equal apart from chunk
 * names and 1,529 changed beyond names, 49 are gone and 19 left the boundary.
 * 175 of the 12.6 paths are new to it, and the prewarm stub makes 4,254.
 *
 * 12.6 keeps the 12.5 worker entries and adds three that no read reaches
 * (launchd operator disable, legacy one-shot receipts and the ClawHub secret
 * template). The shared worker host bundle is still followed whole by prefix. The remote node worker archive under
 * `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list: stock, the agent
 * repo's 12.6 core composition and core plus its 12.6 Talk publisher (merged
 * agent branch, U11 round 4), all over the same 4,254 paths. Any other
 * composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_6_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-BVa2LFk_.mjs', 'chat-history-budget-DvVKruQs.mjs', 'session-utils.fs-BQi6Y4pL.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-DsrS9XU7.mjs',
    'runtime-process-entrypoints-aji4OZtM.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js',
    'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-Cfa70IX6.mjs', 'core-handlers-4OUrex6l.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-Cxl9we4J.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-DOhNkBft.mjs', 'gateway-prewarm.js', 'logger-file-worker-D-WBy67T.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-CPJiYQ63.mjs',
    'node-worker-bundle-installer-D5ejg7p9.mjs', 'placement-projector-Bu0LAvuk.mjs',
    'placement-record-CA8V-my9.mjs', 'placement-store-B055EtU2.mjs', 'placement-turn-authority-Bprgcl2K.mjs', 'server-connection-work-CUnex0Fg.mjs',
    'server-cron-MUOyBSZV.mjs', 'server-instance-runtime-C2gdd4JN.mjs', 'server-reload-managed-CdvoZw1b.mjs', 'server-request-context-Bc5Z0H6Q.mjs',
    'server-worker-placement-startup-n5UZCMl0.mjs', 'service-Dtp-seD5.mjs', 'session-activity-summary-state-BWzysttq.mjs',
    'session-controller.operation-CrKDVrzl.mjs', 'session-meta-read-DN-LDX5P.mjs', 'session-meta-store-CntaXX1Q.mjs',
    'session-row-projection-E9NfyoyE.mjs', 'session-row-projection-BBw_dNuw.mjs', 'ws-compression-DSsi839J.mjs',
    'ws-connection-DzG16jE9.mjs']),
});
export const HOST_CLOSURE_DECEMBER_6_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-Hj2f8QUt.mjs', 'sessions-read-Cfa70IX6.mjs',
  'chat-history-pages-BVa2LFk_.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-Cxl9we4J.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-B67mIJJf.mjs',
  'worker-task-pool-BgLpW70E.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_6_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_6_TABLES = Object.freeze(['core-handlers-4OUrex6l.mjs']);
export const HOST_CLOSURE_DECEMBER_6 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_6_A, ...HOST_CLOSURE_DECEMBER_6_B, ...HOST_CLOSURE_DECEMBER_6_C,
    ...HOST_CLOSURE_DECEMBER_6_D, ...HOST_CLOSURE_DECEMBER_6_E, ...HOST_CLOSURE_DECEMBER_6_F, ...HOST_CLOSURE_DECEMBER_6_G,
    ...HOST_CLOSURE_DECEMBER_6_H, ...HOST_CLOSURE_DECEMBER_6_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.6, stock.
    Object.freeze({ files: 4254, digest: 'f48cd40efeb7a8e57ed93a7636a54c9e4e1b98303dc0bb5d6c68ee012020543d' }),
    // The 2026.12.6 core publisher on stock.
    Object.freeze({ files: 4254, digest: '3e8bc7b43f03fc209f7b0c6b1ba5cd4faf7921c2dca52b7afdf2b9a59c34357a' }),
    // Core plus the 2026.12.6 Talk publisher.
    Object.freeze({ files: 4254, digest: '1245c051aca1e52a18e572c6e94c6207a9e13dd203e7ac3a9e72a13d5a1f6004' }),
]),
});

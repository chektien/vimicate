import { HOST_CLOSURE_DECEMBER_3_A } from './host-closure-december3-a.mjs';
import { HOST_CLOSURE_DECEMBER_3_B } from './host-closure-december3-b.mjs';
import { HOST_CLOSURE_DECEMBER_3_C } from './host-closure-december3-c.mjs';
import { HOST_CLOSURE_DECEMBER_3_D } from './host-closure-december3-d.mjs';
import { HOST_CLOSURE_DECEMBER_3_E } from './host-closure-december3-e.mjs';
import { HOST_CLOSURE_DECEMBER_3_F } from './host-closure-december3-f.mjs';
import { HOST_CLOSURE_DECEMBER_3_G } from './host-closure-december3-g.mjs';
import { HOST_CLOSURE_DECEMBER_3_H } from './host-closure-december3-h.mjs';
import { HOST_CLOSURE_DECEMBER_3_I } from './host-closure-december3-i.mjs';

/**
 * The 2026.12.3 host read boundary. History, run truth and billing verify it
 * before importing anything, with the same verifier as 11.11
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.3`, no evaluation) of three rooted
 * closures, following the 11.11 method:
 *
 * - history: the bound owners, the plugin SDK session store, the transcript
 *   worker entry and the shared worker host entry;
 * - dispatch: the plugin SDK dispatch owner, the `sessions.describe` handler
 *   owner, the core handler table and the worker entries a describe, a cold
 *   entry read or a scheduled row backfill can start;
 * - measured: the 11.11 V8-attributed call-path modules mapped to their 12.3
 *   chunks by name stem and, where a stem has several chunks, by the exact set
 *   of top-level functions. The 11.11 CLI session binding owner moved into the
 *   shared worker host bundle.
 *
 * 12.3 moves the worker-side readers (transcript kernels, the response page
 * owner and the Claude CLI session history index) into one shared worker host
 * bundle under `infra/shared-worker-host*`, which is followed whole like the
 * `config/sessions/` and `state/` bundles. The remote node worker archive under
 * `dist/worker-artifacts/` is not loaded by a Gateway-local read and is outside
 * this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list, one per
 * composition: stock, the core composition and core plus Talk. All three share one path
 * set. Neither composition adds a path. The local Claude quota observations owner, which
 * the 11.11 composed tree added, is outside this boundary on 12.3 because its importers
 * (`usage`, `ai-transport-host`, `execute.runtime`) are all outside it. On a started 12.3
 * Gateway (isolated, stock and core plus Talk) no module that a plugin read scenario
 * repeatably executed, on the main thread or in a worker, was outside these paths, and a
 * fresh backfill worker evaluated none, so the measured roots stand for those repeatable
 * paths. Intermittent main-thread modules are not asserted.
 */
export const HOST_CLOSURE_DECEMBER_3_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-DITtT0BS.mjs', 'chat-history-budget-DZCZL12C.mjs', 'session-utils.fs-BM0To_HZ.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Cs97fV_z.mjs',
    'runtime-process-entrypoints-Ck9nSkls.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js',
    'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-J-dGB14G.mjs', 'core-handlers-BBnGoUK7.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-Dnh4Klw8.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-D2iPG_YO.mjs', 'gateway-prewarm.js', 'logger-file-worker-fR7hD4_K.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-BX11P7p2.mjs',
    'node-worker-bundle-installer-DkDhQAoV.mjs', 'placement-projector-C5dZ5tO8.mjs',
    'placement-record-BIXZGjkI.mjs', 'placement-store-D5Ca99Sr.mjs', 'placement-turn-authority-D91jVyZI.mjs', 'server-connection-work-z7mIDdDX.mjs',
    'server-cron-CkM7y-Ce.mjs', 'server-instance-runtime-ovdtVo-b.mjs', 'server-reload-managed-CXx82Vep.mjs', 'server-request-context-BkdCUuRj.mjs',
    'server-worker-placement-startup-DI-fAmup.mjs', 'service-B7L3N1gT.mjs', 'session-activity-summary-state-Dhp94UtI.mjs',
    'session-controller.operation-D_64s8fo.mjs', 'session-meta-read-Dw6gy5Ai.mjs', 'session-meta-store-_zyxbDiv.mjs',
    'session-row-projection-CR8rM-hq.mjs', 'ws-compression-BE5v5u9G.mjs', 'ws-connection-CvFcYPCW.mjs']),
});
export const HOST_CLOSURE_DECEMBER_3_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-BFySwrIy.mjs', 'sessions-read-J-dGB14G.mjs',
  'chat-history-pages-DITtT0BS.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-Dnh4Klw8.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-DLFzh5pK.mjs',
  'worker-task-pool-eHzPixJe.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_3_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_3_TABLES = Object.freeze(['core-handlers-BBnGoUK7.mjs']);
export const HOST_CLOSURE_DECEMBER_3 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_3_A, ...HOST_CLOSURE_DECEMBER_3_B, ...HOST_CLOSURE_DECEMBER_3_C,
    ...HOST_CLOSURE_DECEMBER_3_D, ...HOST_CLOSURE_DECEMBER_3_E, ...HOST_CLOSURE_DECEMBER_3_F, ...HOST_CLOSURE_DECEMBER_3_G,
    ...HOST_CLOSURE_DECEMBER_3_H, ...HOST_CLOSURE_DECEMBER_3_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.3, stock.
    Object.freeze({ files: 4153, digest: '6bf04dd6cc0cf5552cbc35f635d93c68a2920f89034456ef5e483b7d08ef7c26' }),
    // The 12.3 runtime-row composition (agent repo devloop/u4 652a2aa, all 15 carry rows). Seven
    // owners inside this boundary change, among them the moved Claude CLI session history index
    // and the model catalog worker, with the same import specifiers. The quota observations owner
    // is not reached on 12.3. The builder candidate and the core publisher's tree give this digest.
    // It replaces a874fdd3, which had the catalog worker before the U4 round 5 idle-retire
    // re-port and was never installed.
    Object.freeze({ files: 4153, digest: '16ee8fa7389a0ea5cb242eccc4b65e25c47485c63ef965bf3313fb35c7c1bafe' }),
    // The tree U4 installs: the same core composition plus the six-owner 12.3 Talk publisher
    // (stock, then the core publisher, then the Talk publisher's own apply mode, all at 652a2aa).
    // One Talk owner, agent-consult-tool, is inside this boundary, so a change to it needs a
    // re-pin, as does a change to any core owner inside it. It replaces fe789e31, which differed
    // only in the catalog worker and was never installed.
    Object.freeze({ files: 4153, digest: 'e93ec263ff405b26e8da3e1d17e4222a34517ec23563e76a54bff244aa518876' }),
  ]),
});

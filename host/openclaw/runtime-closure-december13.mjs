import { HOST_CLOSURE_DECEMBER_13_A } from './host-closure-december13-a.mjs';
import { HOST_CLOSURE_DECEMBER_13_B } from './host-closure-december13-b.mjs';
import { HOST_CLOSURE_DECEMBER_13_C } from './host-closure-december13-c.mjs';
import { HOST_CLOSURE_DECEMBER_13_D } from './host-closure-december13-d.mjs';
import { HOST_CLOSURE_DECEMBER_13_E } from './host-closure-december13-e.mjs';
import { HOST_CLOSURE_DECEMBER_13_F } from './host-closure-december13-f.mjs';
import { HOST_CLOSURE_DECEMBER_13_G } from './host-closure-december13-g.mjs';
import { HOST_CLOSURE_DECEMBER_13_H } from './host-closure-december13-h.mjs';
import { HOST_CLOSURE_DECEMBER_13_I } from './host-closure-december13-i.mjs';

/**
 * The 2026.12.13 host read boundary, verified by history, run truth and billing
 * before any import with the same verifier as 11.11 and 12.3 to 12.11
 * (`verifyPinnedClosure`). It is the parser-audited union
 * (`audit-rooted-closure.mjs --host-2026.12.13`, no evaluation) of the same three
 * rooted closures as 12.11 (history, dispatch and measured). Each 12.11 root,
 * dynamic owner and table maps to the one 12.13 chunk of its stem that declares
 * the 12.11 owner's functions. Where a stem has several chunks the others are
 * re-export stubs with no functions. Stock `gateway-prewarm.js` and
 * `agent-command-local` still load the projection through its stub
 * (`session-row-projection-CzwBsfCN.mjs`) by a dynamic import, so the stub stays
 * a measured root. 12.13 keeps the 12.11 worker entries.
 *
 * 12.13 is cut from newer main than 12.11 and takes in the skipped 12.12 line.
 * Through the owner map, of the 4,282 12.11 paths 1,055 keep their bytes, 595
 * are equal apart from chunk names, 2,612 changed and 20 are gone. 64 paths are
 * new, which makes 4,326. Most changes are import order and minified letters.
 * With imports, exports and letters set aside, 753 paths hold changed
 * statements. The owners history, run truth, billing and the history proof
 * depend on were read (see `sqlite-history-profiles-december13.mjs` and
 * `history-proof.mjs`).
 *
 * The shared worker host bundle is still followed whole by prefix. The remote
 * node worker archive under `dist/worker-artifacts/` is outside this boundary.
 *
 * `accepted` lists exact digests of the sorted name/hash list: stock 12.13, the
 * agent repo's 12.13 core publisher on stock, and core plus its 12.13 Talk
 * publisher (written by `audit-composed-release.mjs --apply`). Any other
 * composition is refused by history, run truth and billing.
 */
export const HOST_CLOSURE_DECEMBER_13_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-B-z8IeAz.mjs', 'chat-history-budget-CCRVRSgs.mjs', 'session-utils.fs-CJZnaKuN.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-BZuACW52.mjs',
    'runtime-process-entrypoints-DNU06bmF.mjs', 'plugin-sdk/session-store-runtime.js',
    'config/sessions/session-transcript.worker.js', 'infra/shared-worker-host.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-QsEz_YZP.mjs', 'core-handlers-BJgEd5nl.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js',
    'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
    'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-DI3fADKY.mjs',
    'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['infra/shared-worker-host-cli-session-binding-BC7sJER2.mjs', 'gateway-prewarm.js', 'logger-file-worker-B-Ui-vW7.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-_wL0yb5y.mjs',
    'node-worker-bundle-installer-CqoO0bR4.mjs', 'placement-projector-C3ZeuVP6.mjs', 'placement-record-B1690aqb.mjs',
    'placement-store-CmhQkoPI.mjs', 'placement-turn-authority-B0HLOfaJ.mjs', 'server-connection-work-BtT5D9DH.mjs',
    'server-cron-CNryc6-s.mjs', 'server-instance-runtime-DHYt6S2D.mjs', 'server-reload-managed-BqiKp76Y.mjs',
    'server-request-context-ClS-WyPu.mjs', 'server-worker-placement-startup-BV07JTwx.mjs', 'service-DLHjh0nL.mjs',
    'session-activity-summary-state-ChatS05X.mjs', 'session-controller.operation-CMmMi0-m.mjs',
    'session-meta-read-CX4TedvZ.mjs', 'session-meta-store-Ekmda-0Y.mjs', 'session-row-projection-hMna59IN.mjs',
    'session-row-projection-CzwBsfCN.mjs', 'ws-compression-DD4BRGhW.mjs', 'ws-connection-DiQl6aGw.mjs']),
});
export const HOST_CLOSURE_DECEMBER_13_DYNAMIC = Object.freeze([
  'server-plugin-in-process-dispatch-BeVonQvz.mjs', 'sessions-read-QsEz_YZP.mjs', 'chat-history-pages-B-z8IeAz.mjs',
  'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
  'session-row-transcript-backfill.worker-DI3fADKY.mjs', 'config/sessions/session-transcript-projection-publication.worker.js',
  'session-accessor.sqlite-read-scope-BX4RNx4v.mjs', 'worker-task-pool-DHojpzSl.mjs', 'infra/shared-worker-host.worker.js']);
/** Worker bundles followed whole. `infra/shared-worker-host` is a file-name prefix, not a directory. */
export const HOST_CLOSURE_DECEMBER_13_BUNDLES = Object.freeze(['config/sessions/', 'state/', 'infra/shared-worker-host']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_DECEMBER_13_TABLES = Object.freeze(['core-handlers-BJgEd5nl.mjs']);
export const HOST_CLOSURE_DECEMBER_13 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_DECEMBER_13_A, ...HOST_CLOSURE_DECEMBER_13_B, ...HOST_CLOSURE_DECEMBER_13_C,
    ...HOST_CLOSURE_DECEMBER_13_D, ...HOST_CLOSURE_DECEMBER_13_E, ...HOST_CLOSURE_DECEMBER_13_F,
    ...HOST_CLOSURE_DECEMBER_13_G, ...HOST_CLOSURE_DECEMBER_13_H, ...HOST_CLOSURE_DECEMBER_13_I]),
  accepted: Object.freeze([
    // npm openclaw@2026.12.13, stock.
    Object.freeze({ files: 4326, digest: 'bd87fe1e1b6f423df716f63d6bce4ead69e63c80d881b2ab79139dd344a997b4' }),
    // The 2026.12.13 core publisher on stock.
    Object.freeze({ files: 4326, digest: '604191517db940e3230b0d1c6e8a4c88dbf7db7b64f7749af149bae2a40c2e2e' }),
    // Core plus the 2026.12.13 Talk publisher.
    Object.freeze({ files: 4326, digest: '0f1cfb763c3cf83615a61d328e6494a945740888699d4dcc371a459e194dceea' }),
  ]),
});

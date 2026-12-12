import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HOST_CLOSURE_NOVEMBER_11_A } from './host-closure-november11-a.mjs';
import { HOST_CLOSURE_NOVEMBER_11_B } from './host-closure-november11-b.mjs';
import { HOST_CLOSURE_NOVEMBER_11_C } from './host-closure-november11-c.mjs';
import { HOST_CLOSURE_NOVEMBER_11_D } from './host-closure-november11-d.mjs';
import { HOST_CLOSURE_NOVEMBER_11_E } from './host-closure-november11-e.mjs';
import { HOST_CLOSURE_NOVEMBER_11_F } from './host-closure-november11-f.mjs';
import { HOST_CLOSURE_NOVEMBER_11_G } from './host-closure-november11-g.mjs';
import { HOST_CLOSURE_NOVEMBER_11_H } from './host-closure-november11-h.mjs';
import { HOST_CLOSURE_NOVEMBER_11_I } from './host-closure-november11-i.mjs';
import { HOST_CLOSURE_NOVEMBER_11_J } from './host-closure-november11-j.mjs';

/**
 * The 2026.11.11 host read boundary, one closure that history, run truth and
 * billing all verify before importing anything. It is the parser-audited union
 * (`audit-rooted-closure.mjs`, no evaluation) of three rooted closures:
 *
 * - history: the bound owners, the plugin SDK session store and the transcript
 *   worker entry;
 * - dispatch: the plugin SDK dispatch owner, the `sessions.describe` handler
 *   owner, the core handler table and the worker entries a describe, a cold
 *   entry read or a scheduled row backfill can start;
 * - measured: call-path modules attributed by precise V8 coverage on a
 *   started Gateway, including WebSocket framing, the lazy row projection,
 *   state placement and the archived CLI-session binding.
 *
 * Each follows every static import and re-export, plus the literal relative
 * dynamic imports of the call-path owners in `HOST_CLOSURE_DYNAMIC` and of every
 * module in the worker bundles in `HOST_CLOSURE_BUNDLES`. Following every lazy
 * import everywhere would sweep in unrelated methods. Worker entry
 * paths are templated in 11.11, so they are named roots, not discovered. A V8
 * coverage run of the real reads must execute no attributed dist module
 * outside this set. A fresh worker trace also checks evaluated modules.
 *
 * `accepted` lists exact digests of the sorted name/hash list, one per
 * composition. Stock and Voice-only share the same paths. The full composition
 * adds the local Claude quota observations owner to its reachable paths.
 */
export const HOST_CLOSURE_ROOTS = Object.freeze({
  history: Object.freeze(['chat-history-pages-Dv83CZfw.mjs', 'chat-history-budget-tPmQK38p.mjs', 'session-utils.fs-PFBnhM5s.mjs',
    'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-CE65Dto9.mjs',
    'runtime-process-entrypoints-DkIke3sT.mjs', 'plugin-sdk/session-store-runtime.js', 'config/sessions/session-transcript.worker.js']),
  dispatch: Object.freeze(['plugin-sdk/gateway-method-runtime.js', 'sessions-read-BL2oH-31.mjs', 'core-handlers-_pP27cxL.mjs',
    'infra/worker-native-lifecycle.worker.js', 'infra/gateway-state-owner-heartbeat.worker.js', 'config/sessions/session-transcript.worker.js',
    'state/openclaw-state-read.worker.js', 'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js',
    'session-row-transcript-backfill.worker-QvbyCOwC.mjs', 'config/sessions/session-transcript-projection-publication.worker.js']),
  measured: Object.freeze(['config/sessions/transcript-cli-session-binding-DgkdiTQn.mjs', 'gateway-prewarm.js', 'logger-file-worker-DmnzK7NC.mjs',
    'logging/diagnostic-stall-observer.worker.js', 'logging/logger-file.worker.js', 'message-handler-DCOoIkRj.mjs',
    'node-worker-bundle-installer-pgLvbQh9.mjs', 'placement-projector-CmGvVh4L.mjs',
    'placement-record-C6qhnee3.mjs', 'placement-store-B4o6ZsXq.mjs', 'placement-turn-authority-BUnWnlvo.mjs', 'server-connection-work-CyZXIWcX.mjs',
    'server-cron-Dp0-XJf4.mjs', 'server-instance-runtime-fHebuZWj.mjs', 'server-reload-managed-BBCKTGoQ.mjs', 'server-request-context-CX_dCton.mjs',
    'server-worker-placement-startup-CX2gxTm7.mjs', 'service-Bj2nqcva.mjs', 'session-activity-summary-state-Cpkr3e_P.mjs', 'session-controller.operation-BsTiOsCC.mjs',
    'session-meta-read-DhVsIP9b.mjs', 'session-meta-store-BXcZqrIR.mjs', 'session-row-projection-BL7T-4Nw.mjs', 'ws-compression-DDnYcEuy.mjs',
    'ws-connection-lKFWcUKf.mjs']),
});
export const HOST_CLOSURE_DYNAMIC = Object.freeze(['server-plugin-in-process-dispatch-D8UymhpH.mjs', 'sessions-read-BL2oH-31.mjs',
  'chat-history-pages-Dv83CZfw.mjs', 'config/sessions/session-transcript.worker.js', 'state/openclaw-state-read.worker.js',
  'state/openclaw-agent-execution.worker.js', 'infra/sqlite-store.worker.js', 'session-row-transcript-backfill.worker-QvbyCOwC.mjs',
  'config/sessions/session-transcript-projection-publication.worker.js', 'session-accessor.sqlite-read-scope-Nt9ApJkX.mjs',
  'worker-task-pool-BZ2govSr.mjs']);
/** Worker bundles followed whole: every literal dynamic import of every module under these directories. */
export const HOST_CLOSURE_BUNDLES = Object.freeze(['config/sessions/', 'state/']);
/** Method tables whose lazies are per-method handlers. Only the rooted `sessions-read` runs from it. */
export const HOST_CLOSURE_TABLES = Object.freeze(['core-handlers-_pP27cxL.mjs']);
export const HOST_CLOSURE_NOVEMBER_11 = Object.freeze({
  paths: Object.freeze([...HOST_CLOSURE_NOVEMBER_11_A, ...HOST_CLOSURE_NOVEMBER_11_B, ...HOST_CLOSURE_NOVEMBER_11_C,
    ...HOST_CLOSURE_NOVEMBER_11_D, ...HOST_CLOSURE_NOVEMBER_11_E, ...HOST_CLOSURE_NOVEMBER_11_F, ...HOST_CLOSURE_NOVEMBER_11_G,
    ...HOST_CLOSURE_NOVEMBER_11_H, ...HOST_CLOSURE_NOVEMBER_11_I, ...HOST_CLOSURE_NOVEMBER_11_J]),
  accepted: Object.freeze([
    // npm openclaw@2026.11.11, stock.
    Object.freeze({ files: 4181, digest: '9470b33230c62595e26dbe28334c7829ec52d1edc9c022b5bc46a7d03bc593c6' }),
    // The same official package with only the nine-owner Voice patch.
    Object.freeze({ files: 4181, digest: '49962aa277c448279f7ef655c7adafd5793608849d00bd3f1b54e7be85f1b42d' }),
    // The integrated 25-file core repair and nine-owner Voice composition.
    Object.freeze({ files: 4182, digest: '2b74406ef351a26efce8988f74e9ce980761ea6b7ea0f3a3aeb11bcc79640232',
      additionalPaths: Object.freeze(['claude-rate-limit-observations.local.mjs']) }),
    // The same composition after the 6 December runtime rows, the Claude quota account
    // binding (agent 4d7790f) and the queued CLI import merge (agent 32e6a94). Only the
    // observations owner and the CLI session-history reader change, with the same imports.
    Object.freeze({ files: 4182, digest: '16aea32827d72720ae97853c2ed364abb09380e20c84337b44884c610bcd84e9',
      additionalPaths: Object.freeze(['claude-rate-limit-observations.local.mjs']) }),
    // The same composition after the catalog worker idle-retire row update (agent 1f5be21).
    // Only the catalog worker owner changes (5ea6bd7c to f8034b58), with the same imports.
    Object.freeze({ files: 4182, digest: '4ae4e93cfa36eecef3aaddbefe5d306aa23ffde0b844ef9497340e11b4e83401',
      additionalPaths: Object.freeze(['claude-rate-limit-observations.local.mjs']) }),
  ]),
});

export const HOST_CLOSURE_MAX_FILES = 4608;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

/** Hash every pinned path (canonical, regular, bounded) and require one accepted digest. Throws `message` otherwise. */
export async function verifyPinnedClosure(distRoot, closure, message) {
  const fail = detail => { throw new Error(`${message}: ${detail}`); };
  if (await fs.realpath(distRoot).catch(() => undefined) !== distRoot) fail('unsafe dist root');
  const paths = closure?.paths;
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > HOST_CLOSURE_MAX_FILES || new Set(paths).size !== paths.length) fail('invalid closure');
  async function hash(name, optional = false) {
    if (typeof name !== 'string' || !name || path.isAbsolute(name) || name.split('/').some(part => !part || part === '.' || part === '..')) fail(`path escapes the package: ${name}`);
    const file = path.join(distRoot, name);
    const stat = await fs.lstat(file).catch(error => {
      if (optional && error.code === 'ENOENT') return undefined;
      fail(`missing module: ${name}`);
    });
    if (!stat) return undefined;
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES || await fs.realpath(file) !== file) fail(`unsafe module: ${name}`);
    return [name, sha256(await fs.readFile(file))];
  }
  const common = [];
  for (const name of paths) common.push(await hash(name));
  for (const pin of closure.accepted ?? []) {
    const additional = pin.additionalPaths ?? [];
    const files = common.length + additional.length;
    if (pin.files !== files || files > HOST_CLOSURE_MAX_FILES || new Set([...paths, ...additional]).size !== files) fail('invalid closure composition');
    const entries = [...common];
    for (const name of additional) entries.push(await hash(name, true));
    if (entries.includes(undefined)) continue;
    const digest = sha256(JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
    if (digest === pin.digest) return { files, digest };
  }
  fail('closure integrity mismatch');
}

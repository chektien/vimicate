import { HOST_CLOSURE_DECEMBER_5 } from './runtime-closure-december5.mjs';

/**
 * Exact 2026.12.5 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.4, chunk names normalised: every top-level
 * function of the bound owners (`chat-history-pages`, `chat-history-budget`,
 * `session-utils.fs`, `transcript-display-position`, the transcript watermark
 * accessor and the process entrypoints) is byte-identical, and every export
 * letter names the same function. `session-utils.fs`,
 * `transcript-display-position` and `runtime-process-entrypoints` keep their
 * 12.4 files. `chat-history-pages` and the watermark accessor each have two
 * 12.5 chunks. The bound one has the 12.4 function set exactly.
 *
 * The worker-side copies, including the Claude CLI session history index
 * (`infra/shared-worker-host-cli-session-history-B8GwN1wm.mjs`, equal to 12.4
 * apart from chunk names) that the core rows patch, stay in the shared worker
 * host bundle and are covered by the closure, not bound. The adapter passes no
 * session entry and `ignoreCliSessionImports`, as on 12.4.
 */
export const DECEMBER_5_PROFILES = {
  '2026.12.5': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_5,
    pins: {},
    loads: ['chat-history-pages-BbaYrLTU.mjs', 'chat-history-budget-B1CvsCyj.mjs', 'session-utils.fs-C1yfF-r-.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Bjw5ppe4.mjs'],
    entrypoints: ['runtime-process-entrypoints-Ck9nSkls.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-BbaYrLTU.mjs', 'n'],
        r: ['chat-history-pages-BbaYrLTU.mjs', 'r'],
        c: ['chat-history-budget-B1CvsCyj.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-BbaYrLTU.mjs', 'i'],
      readers: ['session-utils.fs-C1yfF-r-.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-Bjw5ppe4.mjs', 't'],
    },
  },
};

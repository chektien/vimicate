import { HOST_CLOSURE_DECEMBER_4 } from './runtime-closure-december4.mjs';

/**
 * Exact 2026.12.4 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.3, chunk names normalised: every top-level
 * function of the bound owners (`chat-history-pages`, `chat-history-budget`,
 * `session-utils.fs`, `transcript-display-position`, the transcript watermark
 * accessor and the process entrypoints) is byte-identical, and every export
 * letter names the same function. `transcript-display-position` and
 * `runtime-process-entrypoints` keep their 12.3 files. `chat-history-pages` has
 * two 12.4 chunks. The bound one has the 12.3 function set exactly.
 *
 * The worker-side copies, including the Claude CLI session history index that
 * the core rows patch, stay in the shared worker host bundle and are covered by
 * the closure, not bound. The adapter passes no session entry and
 * `ignoreCliSessionImports`, as on 12.3.
 */
export const DECEMBER_4_PROFILES = {
  '2026.12.4': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_4,
    pins: {},
    loads: ['chat-history-pages-Dio6B2O3.mjs', 'chat-history-budget-BYpk8YpS.mjs', 'session-utils.fs-C1yfF-r-.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark--qWhZN-p.mjs'],
    entrypoints: ['runtime-process-entrypoints-Ck9nSkls.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-Dio6B2O3.mjs', 'n'],
        r: ['chat-history-pages-Dio6B2O3.mjs', 'r'],
        c: ['chat-history-budget-BYpk8YpS.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-Dio6B2O3.mjs', 'i'],
      readers: ['session-utils.fs-C1yfF-r-.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark--qWhZN-p.mjs', 't'],
    },
  },
};

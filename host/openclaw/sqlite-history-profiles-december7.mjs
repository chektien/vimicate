import { HOST_CLOSURE_DECEMBER_7 } from './runtime-closure-december7.mjs';

/**
 * Exact 2026.12.7 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.6, chunk names normalised. `chat-history-pages`
 * (still one declaring chunk beside a re-export stub), `chat-history-budget`,
 * `session-utils.fs` and the transcript watermark accessor are equal to 12.6
 * apart from chunk names. `transcript-display-position` and the process
 * entrypoints keep their 12.6 files. Every export letter the adapter binds names
 * the same function.
 *
 * 12.7 changed transcript reads underneath these owners (#213441, #215479,
 * #212717 and #214662). The incremental anchor read now selects event columns
 * and decodes compressed payloads through a SQL field function, the transcript
 * sanitizer moved to its own chunk and the Claude CLI session history index in
 * the worker bundle only lost that sanitizer to the shared chunk. The adapter
 * reaches none of those changes through a different binding. They stay inside
 * the closure and the isolated Gateway run checks their behaviour. The adapter
 * passes no session entry and `ignoreCliSessionImports`, as on 12.6.
 */
export const DECEMBER_7_PROFILES = {
  '2026.12.7': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_7,
    pins: {},
    loads: ['chat-history-pages-CeZqWSzH.mjs', 'chat-history-budget-BTib64kt.mjs', 'session-utils.fs-KJQPS53i.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-DYy_lFc6.mjs'],
    entrypoints: ['runtime-process-entrypoints-aji4OZtM.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-CeZqWSzH.mjs', 'n'],
        r: ['chat-history-pages-CeZqWSzH.mjs', 'r'],
        c: ['chat-history-budget-BTib64kt.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-CeZqWSzH.mjs', 'i'],
      readers: ['session-utils.fs-KJQPS53i.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-DYy_lFc6.mjs', 't'],
    },
  },
};

import { HOST_CLOSURE_DECEMBER_14 } from './runtime-closure-december14.mjs';

/**
 * Exact 2026.12.14 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.13, with imports, chunk names and minified
 * identifiers set aside. `transcript-display-position` and the process
 * entrypoints keep their 12.13 files. `chat-history-pages`, `chat-history-budget`,
 * `session-utils.fs` and the transcript watermark accessor are equal to 12.13
 * apart from chunk names, and every export letter the adapter binds names the
 * same function with the same body as on 12.13.
 *
 * The chat.history handler stays outside the plugin, as on 12.13. Its statements,
 * the withholding helpers in `session-entry-view` and the failure notice writer
 * are equal to 12.13 apart from chunk names, so the described row still blanks
 * `lastRunError` while a notice is withheld, which the history proof refuses.
 */
export const DECEMBER_14_PROFILES = {
  '2026.12.14': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_14,
    pins: {},
    loads: ['chat-history-pages-D4JdKBQh.mjs', 'chat-history-budget-CfRCXAmu.mjs', 'session-utils.fs-CcP8t5JV.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-BCUU8c4O.mjs'],
    entrypoints: ['runtime-process-entrypoints-DNU06bmF.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-D4JdKBQh.mjs', 'n'],
        r: ['chat-history-pages-D4JdKBQh.mjs', 'r'],
        c: ['chat-history-budget-CfRCXAmu.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-D4JdKBQh.mjs', 'i'],
      readers: ['session-utils.fs-CcP8t5JV.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-BCUU8c4O.mjs', 't'],
    },
  },
};

import { HOST_CLOSURE_DECEMBER_13 } from './runtime-closure-december13.mjs';

/**
 * Exact 2026.12.13 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.11, with imports, chunk names and minified
 * identifiers set aside. `transcript-display-position` and the process
 * entrypoints keep their 12.11 files. `chat-history-pages`, `session-utils.fs`
 * and the transcript watermark accessor have the same statements in a different
 * import order. `chat-history-budget` gained only the native reply prefix of an
 * in-flight run snapshot (openclaw#211265), inside a function the adapter does
 * not bind. Every export letter the adapter binds names the same function as on
 * 12.11.
 *
 * The chat.history handler stays outside the plugin, as on 12.11. The helpers
 * that withhold a pending failure notice moved to `session-entry-view` with the
 * same bytes, and the described row still blanks `lastRunError` while a notice
 * is withheld, which the history proof refuses as on 12.11.
 */
export const DECEMBER_13_PROFILES = {
  '2026.12.13': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_13,
    pins: {},
    loads: ['chat-history-pages-B-z8IeAz.mjs', 'chat-history-budget-CCRVRSgs.mjs', 'session-utils.fs-CJZnaKuN.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-BZuACW52.mjs'],
    entrypoints: ['runtime-process-entrypoints-DNU06bmF.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-B-z8IeAz.mjs', 'n'],
        r: ['chat-history-pages-B-z8IeAz.mjs', 'r'],
        c: ['chat-history-budget-CCRVRSgs.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-B-z8IeAz.mjs', 'i'],
      readers: ['session-utils.fs-CJZnaKuN.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-BZuACW52.mjs', 't'],
    },
  },
};

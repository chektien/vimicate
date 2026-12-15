import { HOST_CLOSURE_DECEMBER_11 } from './runtime-closure-december11.mjs';

/**
 * Exact 2026.12.11 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.10, chunk names and minified identifiers
 * normalised. `transcript-display-position` and the process entrypoints keep
 * their 12.10 files. `chat-history-budget`, `session-utils.fs` and the
 * transcript watermark accessor are equal to 12.10 apart from chunk names.
 * `chat-history-pages` has the same 554 statements in a different import order.
 * Every export letter the adapter binds names the same function as on 12.10.
 *
 * The chat.history handler stays outside the plugin, as on 12.10. 12.11 records
 * a native harness failure's reason in the transcript notice (openclaw#217974)
 * and hides internal notices from previews and titles (openclaw#218525). It
 * still withholds a pending failure notice from the page and blanks the
 * described row's `lastRunError` while it does, which the history proof
 * refuses as on 12.10.
 */
export const DECEMBER_11_PROFILES = {
  '2026.12.11': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_11,
    pins: {},
    loads: ['chat-history-pages-BqEr_k2i.mjs', 'chat-history-budget-CRPiYSB5.mjs', 'session-utils.fs-CwCLEIHO.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-CD5DVw3u.mjs'],
    entrypoints: ['runtime-process-entrypoints-DNU06bmF.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-BqEr_k2i.mjs', 'n'],
        r: ['chat-history-pages-BqEr_k2i.mjs', 'r'],
        c: ['chat-history-budget-CRPiYSB5.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-BqEr_k2i.mjs', 'i'],
      readers: ['session-utils.fs-CwCLEIHO.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-CD5DVw3u.mjs', 't'],
    },
  },
};

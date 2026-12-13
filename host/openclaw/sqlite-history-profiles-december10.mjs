import { HOST_CLOSURE_DECEMBER_10 } from './runtime-closure-december10.mjs';

/**
 * Exact 2026.12.10 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.7, chunk names and minified identifiers
 * normalised. `chat-history-budget`, `session-utils.fs` and the transcript
 * watermark accessor are equal to 12.7. `transcript-display-position` keeps its
 * 12.7 file and the process entrypoints are equal apart from chunk names. Every
 * export letter the adapter binds names the same function.
 *
 * `chat-history-pages` changed. 12.10 removed the restore-range continuation
 * (`tryPrepareChatHistoryResponsePage`, export `a` in 12.7, and
 * `verifyRestoreRange`), which the adapter never bound or passed.
 * `prepareChatHistoryResponsePage` (`i`) now composes the transcript display
 * itself instead of through a wrapper, with the same arguments and result, and
 * `readChatHistoryPage` (`n`) no longer caps the anchor read by bytes or drops
 * a page that overlaps a restore range. The adapter passes neither a restore
 * range nor a byte cap, as on 12.7. The chat.history handler adds a withheld
 * failure notice, which only the native method applies and the history proof
 * refuses. The adapter passes no session entry and `ignoreCliSessionImports`.
 */
export const DECEMBER_10_PROFILES = {
  '2026.12.10': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_10,
    pins: {},
    loads: ['chat-history-pages-n7_AQ9vJ.mjs', 'chat-history-budget-e6gWhNxi.mjs', 'session-utils.fs-CYySXfy0.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-xdOarXjl.mjs'],
    entrypoints: ['runtime-process-entrypoints-DNU06bmF.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-n7_AQ9vJ.mjs', 'n'],
        r: ['chat-history-pages-n7_AQ9vJ.mjs', 'r'],
        c: ['chat-history-budget-e6gWhNxi.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-n7_AQ9vJ.mjs', 'i'],
      readers: ['session-utils.fs-CYySXfy0.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-xdOarXjl.mjs', 't'],
    },
  },
};

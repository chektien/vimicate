import { HOST_CLOSURE_DECEMBER_15 } from './runtime-closure-december15.mjs';

/**
 * Exact 2026.12.15 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.14, with imports and chunk names set aside.
 * `transcript-display-position` keeps its exact 12.14 bytes.
 * `chat-history-pages`, `chat-history-budget`, `session-utils.fs`, the
 * transcript watermark accessor and the process entrypoints keep the exact
 * function bodies of 12.14, and every export letter the adapter binds names
 * the same function with the same body as on 12.14.
 *
 * The chat.history handler stays outside the plugin, as on 12.14. Its only
 * statement change skips live pending inputs and in-flight snapshots when
 * reading a retained transcript, leaving ordinary current-session reads equal
 * to 12.14. The withholding helpers (`pendingSessionFailure` and
 * `omitPendingSessionFailure`) in `session-entry-view` and `terminal-status`
 * are unchanged, so the described row still blanks `lastRunError` while a
 * notice is withheld, which the history proof refuses.
 */
export const DECEMBER_15_PROFILES = {
  '2026.12.15': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_15,
    pins: {},
    loads: ['chat-history-pages-FFjtXt6B.mjs', 'chat-history-budget-BBHtzO0W.mjs', 'session-utils.fs-DhSuMWqo.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Ca_iXpj7.mjs'],
    entrypoints: ['runtime-process-entrypoints-DbXye3aF.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-FFjtXt6B.mjs', 'n'],
        r: ['chat-history-pages-FFjtXt6B.mjs', 'r'],
        c: ['chat-history-budget-BBHtzO0W.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-FFjtXt6B.mjs', 'i'],
      readers: ['session-utils.fs-DhSuMWqo.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-Ca_iXpj7.mjs', 't'],
    },
  },
};

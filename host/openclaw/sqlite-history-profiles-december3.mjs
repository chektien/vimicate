import { HOST_CLOSURE_DECEMBER_3 } from './runtime-closure-december3.mjs';

/**
 * Exact 2026.12.3 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 11.11, identifiers and formatting normalised:
 * - `readChatHistoryPage`, `readChatHistoryPageKernel`, `prepareChatHistoryParams`,
 *   `chatHistoryScope` and the main-thread `prepareChatHistoryResponsePage`,
 *   `selectChatHistoryResponsePage` and `enrichChatHistoryCompactionMarkers`
 *   are byte-identical. `readChatHistoryPageUnprojected` changes only its
 *   worker and process-held CLI history chunk names.
 * - `replaceOversizedChatHistoryMessages`, `capArrayByJsonBytes`,
 *   `composeTranscriptDisplay` (the same `transcript-display-position` file)
 *   and `readSessionTranscriptWatermark` are byte-identical on the main thread.
 * - The worker-side copies, including the Claude CLI session history index,
 *   move from `config/sessions/transcript-*` into the shared worker host bundle
 *   (`infra/shared-worker-host-*`). They are covered by the closure, not bound.
 * - The adapter passes no session entry and `ignoreCliSessionImports`, so the
 *   CLI history import and the 12.1 CLI-account check do not run for it.
 */
export const DECEMBER_3_PROFILES = {
  '2026.12.3': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_3,
    pins: {},
    loads: ['chat-history-pages-DITtT0BS.mjs', 'chat-history-budget-DZCZL12C.mjs', 'session-utils.fs-BM0To_HZ.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-Cs97fV_z.mjs'],
    entrypoints: ['runtime-process-entrypoints-Ck9nSkls.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-DITtT0BS.mjs', 'n'],
        r: ['chat-history-pages-DITtT0BS.mjs', 'r'],
        c: ['chat-history-budget-DZCZL12C.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-DITtT0BS.mjs', 'i'],
      readers: ['session-utils.fs-BM0To_HZ.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-Cs97fV_z.mjs', 't'],
    },
  },
};

import { HOST_CLOSURE_NOVEMBER_11 } from './runtime-closure-november11.mjs';

/**
 * Exact 2026.11.11 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 11.7, identifiers and formatting normalised:
 * - `readChatHistoryPage` gains an optional projector. Without one, as the
 *   adapter calls it, it returns `readChatHistoryPageUnprojected`, which is the
 *   11.7 body apart from the renamed worker and CLI-history chunks.
 * - `prepareChatHistoryResponsePage` moves group selection into
 *   `selectChatHistoryResponsePage`; the response keeps `messages`, `hasMore`,
 *   `nextOffset` and `totalMessages`, and drops `omission.normalizedBytes`,
 *   which the adapter does not read. The adapter still checks the cursor,
 *   progress and page byte bound itself.
 * - `composeTranscriptDisplay` moves to `transcript-display-position` with the
 *   same body. `enrichChatHistoryCompactionMarkers`,
 *   `replaceOversizedChatHistoryMessages`, `capArrayByJsonBytes` and
 *   `readSessionTranscriptWatermark` are unchanged.
 */
export const NOVEMBER_11_PROFILES = {
  '2026.11.11': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_NOVEMBER_11,
    pins: {},
    loads: ['chat-history-pages-Dv83CZfw.mjs', 'chat-history-budget-tPmQK38p.mjs', 'session-utils.fs-PFBnhM5s.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-CE65Dto9.mjs'],
    entrypoints: ['runtime-process-entrypoints-DkIke3sT.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-Dv83CZfw.mjs', 'n'],
        r: ['chat-history-pages-Dv83CZfw.mjs', 'r'],
        c: ['chat-history-budget-tPmQK38p.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-Dv83CZfw.mjs', 'i'],
      readers: ['session-utils.fs-PFBnhM5s.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-CE65Dto9.mjs', 't'],
    },
  },
};

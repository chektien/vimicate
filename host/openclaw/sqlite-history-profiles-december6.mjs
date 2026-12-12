import { HOST_CLOSURE_DECEMBER_6 } from './runtime-closure-december6.mjs';

/**
 * Exact 2026.12.6 reader owners, bound by exported function name. The whole
 * parser-audited host read closure is verified before any import.
 *
 * Function review against 12.5, chunk names normalised. `session-utils.fs`,
 * the transcript watermark accessor and the process entrypoints are equal
 * apart from chunk names, and `transcript-display-position` keeps its 12.5
 * file. Every export letter the adapter binds names the same function.
 *
 * 12.6 rewrote `chat-history-pages` (one declaring chunk and a re-export stub).
 * `readChatHistoryPageKernel` became a restore-range loop over
 * `readChatHistoryPageChunk`. Without a message anchor or restore range, which
 * the adapter never passes, it returns the chunk unchanged, and the chunk's
 * offset path is the 12.5 kernel apart from forwarding an optional
 * `includeCommentaryLineRanges`. `prepareChatHistoryResponsePage` now composes
 * display after `prepareChatHistoryResponseInCursorOrder` and keeps `hasMore`,
 * `nextOffset` and `totalMessages`. In `chat-history-budget` only the byte
 * counter and the in-flight run bound changed, and the adapter binds neither.
 *
 * The worker-side copies, including the Claude CLI session history index that
 * 12.6 rewrote (query builder, native aggregates and coverage), stay in the
 * shared worker host bundle and are covered by the closure, not bound. The
 * adapter passes no session entry and `ignoreCliSessionImports`, as on 12.5.
 */
export const DECEMBER_6_PROFILES = {
  '2026.12.6': {
    nativeIdentity: true,
    closure: HOST_CLOSURE_DECEMBER_6,
    pins: {},
    loads: ['chat-history-pages-BVa2LFk_.mjs', 'chat-history-budget-DvVKruQs.mjs', 'session-utils.fs-BQi6Y4pL.mjs',
      'transcript-display-position-Ct20PUM8.mjs', 'session-accessor.sqlite-transcript-watermark-DsrS9XU7.mjs'],
    entrypoints: ['runtime-process-entrypoints-aji4OZtM.mjs', 'n'],
    bindings: {
      chat: {
        i: ['chat-history-pages-BVa2LFk_.mjs', 'n'],
        r: ['chat-history-pages-BVa2LFk_.mjs', 'r'],
        c: ['chat-history-budget-DvVKruQs.mjs', 'l'],
      },
      preparePage: ['chat-history-pages-BVa2LFk_.mjs', 'i'],
      readers: ['session-utils.fs-BQi6Y4pL.mjs', 't'],
      display: ['transcript-display-position-Ct20PUM8.mjs', 't'],
      accessor: ['session-accessor.sqlite-transcript-watermark-DsrS9XU7.mjs', 't'],
    },
  },
};

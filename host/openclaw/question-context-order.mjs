/**
 * Refuses a question card that would reach the user before the turn has shown its decision context.
 *
 * The agent rule is that a question's context appears as visible text before the card, not only
 * in the card or in the final reply after it. Since the card already carries its own context, the
 * remaining failure is a turn whose first visible text is the card. That happens mostly in
 * exec-wake and background turns. This guard enforces the order at the one point both lead
 * runtimes share, the `before_tool_call` hook on OpenClaw's `ask_user` tool. Evidence for the
 * installed 2026.12.7 package:
 *
 * - claude-cli reaches OpenClaw tools through the loopback MCP server, which runs
 *   `runBeforeToolCallHook` before `tools/call` executes. Its context carries `sessionKey`,
 *   `sessionId` and `runId`, and a block returns the reason as the MCP tool error
 *   (`mcp-http.handlers-BoCF_fKP.mjs`, `src/gateway/mcp-http.handlers.ts`). Claude CLI hooks
 *   cannot do this, because OpenClaw starts Claude with `disableAllHooks: true`.
 * - Codex receives `ask_user` as a dynamic tool wrapped with `wrapToolWithBeforeToolCallHook`
 *   (`@openclaw/codex` `dynamic-tools-D7ebMWQh.mjs:4634`). Native `request_user_input` is
 *   switched off whenever `ask_user` is available, unless it is explicitly opted in
 *   (`thread-requests-Baz7XNjM.mjs:744`).
 * - `before_tool_call` is not a conversation-access hook (`hook-types-BvePiyez.mjs:4`), so a
 *   non-bundled plugin may register it without `contracts.conversationAccess`. The visible text
 *   comes from `api.runtime.events.onAgentEvent`, the agent event stream the Gateway already
 *   sends to chat clients. The stream is not gated (`runtime-BFTy4BZh.mjs`). The guard keeps only
 *   the bounded text of runs in progress and short keys of the sentences it has dropped, in memory,
 *   and never logs, persists or returns them.
 * - A hook that throws blocks the tool call (`agent-tools.before-tool-call.wrapper`,
 *   `BEFORE_TOOL_CALL_HOOK_FAILURE_REASON`), so this handler never throws. It allows the call
 *   whenever it cannot see the whole turn.
 *
 * The guard is a nudge, not a gate. It refuses at most once per run and then allows, so a runtime
 * that cannot show text before a tool call is never trapped.
 *
 * It counts any visible text, not only findings. Earlier rounds tried to tell progress ("Checking the
 * build log.") from findings by wording, and every rule misread some sentences both ways. So 120
 * characters of distinct visible sentences allow the card, whatever they say. The accepted trade-off
 * is that enough routine progress ("I'll check the build logs for the staging clone on this machine.
 * Then I'll run the compatibility tests on both clones before the handoff.") also allows it. Only a
 * repeated sentence counts once, and only an exact repeat. Whitespace is collapsed, but case, signs
 * and list markers are kept, so `/srv/qa/Release` and `/srv/qa/release`, or `-12 ms` and `12 ms`,
 * stay distinct. The count is the length of the distinct sentences joined by single spaces.
 *
 * `review-card.py ask` creates its card through the Gateway's `question.request` method from an
 * exec command, not through `ask_user`, and it enforces its own context field. This guard never
 * sees or blocks it.
 */

import { createHash } from 'node:crypto';

/** OpenClaw's structured question tool, the only tool this hook is registered for. */
export const QUESTION_TOOLS = Object.freeze(['ask_user']);
/** The same floor `review-card.py` applies to a review card's context. */
export const MIN_CONTEXT_CHARS = 120;
const GRACE_MS = 400;
const POLL_MS = 50;
const MAX_RUNS = 512;
const MAX_ITEMS = 64;
/** Each item keeps only its newest characters. Older whole lines are counted once and then dropped. */
export const MAX_ITEM_CHARS = 4000;
const RUN_TTL_MS = 6 * 3_600_000;

const SENTENCE_BREAK = /(?<=[.!?…])\s+/u;
// Where a dropped head may end: after a line break or after a sentence's closing mark and its space.
const BOUNDARY = /\n|[.!?…]\s+/gu;
// A sentence up to KEY_CHARS long is keyed by its own text after `t:`. A longer one is keyed after `h:`
// by its length and a SHA-256 of all of it, so a key stays small and two distinct sentences never share
// one, even when a short visible sentence reads like a length and digest.
const KEY_CHARS = 200;

/**
 * V8 keeps the subject of the realm's last regular expression match (the legacy `RegExp.input`) until
 * the next match, so after a large event the last snapshot would stay alive. Matching an empty string
 * replaces it. The global BOUNDARY's `lastIndex` is reset too, though it holds only a number.
 */
const EMPTY = /(?:)/u;
function releaseMatchState() {
  BOUNDARY.lastIndex = 0;
  EMPTY.exec('');
}

/**
 * A flat copy of `text`. V8 may keep a slice as a view into the whole string it came from, so a short
 * retained tail or key would keep a large discarded snapshot alive. UTF-16 keeps every code unit.
 */
const copyOf = text => Buffer.from(text, 'utf16le').toString('utf16le');

/**
 * Calls `visit(key, chars)` for every sentence of the visible text with its whitespace collapsed and
 * nothing else changed. Sentences are the unit, so the same sentence in the commentary and the reply,
 * or repeated in one paragraph, is counted once.
 */
function eachSentence(text, visit) {
  for (const raw of String(text).split(/\n+/u)) {
    const line = raw.replace(/\s+/gu, ' ').trim();
    if (!line) continue;
    for (const sentence of line.split(SENTENCE_BREAK)) {
      if (!sentence) continue;
      const key = sentence.length > KEY_CHARS
        ? `h:${sentence.length}:${createHash('sha256').update(sentence, 'utf16le').digest('base64')}`
        : `t:${sentence}`;
      visit(key, sentence.length);
    }
  }
}

export function questionContextRefusal(minChars = MIN_CONTEXT_CHARS) {
  return 'ask_user was not run. This turn has not shown the user the decision context yet, so the card would '
    + 'appear before any explanation. Write that context first as visible text: what changed, where to look, '
    + 'what was verified, the limitations, and whether it is saved or published. It needs at least '
    + `${minChars} characters. Then call ask_user again with the same `
    + 'question. This check refuses only once per turn, so that call runs even if this runtime cannot show text '
    + 'before a tool call. The card must still carry its own context. Nothing was shown to the user.';
}

const nonEmpty = value => typeof value === 'string' && value.length > 0;
const emptyRetired = () => ({ keys: new Map(), chars: 0 });

/** Where to drop the head of `text` so the rest fits MAX_ITEM_CHARS: the first boundary in reach. */
function cutPoint(text) {
  const from = text.length - MAX_ITEM_CHARS;
  BOUNDARY.lastIndex = from;
  const match = BOUNDARY.exec(text);
  return match ? match.index + match[0].length : from;
}

/**
 * The per-run visible text the hook reads. `observe` takes every agent event and must stay cheap.
 * `check` returns undefined to allow, or a block result. None of them throws.
 */
export function createQuestionContextGuard({
  minChars = MIN_CONTEXT_CHARS,
  graceMs = GRACE_MS,
  pollMs = POLL_MS,
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  onRefusal,
} = {}) {
  const runs = new Map();
  const sessions = new Map();
  // Each stop starts a new generation. A check still waiting from an older one fails open quietly.
  let generation = 0;

  // Retired sentences are kept as keys, never as text, so they are deduplicated against everything
  // else the run shows. A set stops growing once it alone reaches minChars, since the run then passes.
  function keep(retired, key, chars) {
    if (retired.chars >= minChars || retired.keys.has(key)) return;
    retired.keys.set(copyOf(key), chars);
    retired.chars += chars;
  }
  function retire(retired, text) {
    eachSentence(text, (key, chars) => keep(retired, key, chars));
  }
  /**
   * Stores `text`, the item's visible text from `item.base` onward, keeping only its newest
   * MAX_ITEM_CHARS. The dropped head ends at a line or sentence boundary when one is in reach, and its
   * sentences move into `item.retired`, so neither early context nor late context is lost. The kept
   * text is always a fresh copy, never a view into the event's string.
   */
  function storeTail(item, text) {
    if (text.length <= MAX_ITEM_CHARS) {
      item.text = copyOf(text);
      return;
    }
    const cut = cutPoint(text);
    retire(item.retired, text.slice(0, cut));
    item.base += cut;
    item.text = copyOf(text.slice(cut));
  }

  function forget(runId) {
    const record = runs.get(runId);
    runs.delete(runId);
    if (record?.sessionKey && sessions.get(record.sessionKey) === runId) sessions.delete(record.sessionKey);
  }
  function recordFor(runId, sessionKey, create) {
    let record = runs.get(runId);
    if (!record && create) {
      for (const [id, old] of runs) {
        if (runs.size < MAX_RUNS && now() - old.touchedAt < RUN_TTL_MS) break;
        forget(id);
      }
      record = { runId, started: false, refused: false, unknown: false, sessionKey: undefined, items: new Map(),
        retired: emptyRetired(), touchedAt: now() };
      runs.set(runId, record);
    }
    if (record && nonEmpty(sessionKey) && !record.sessionKey) record.sessionKey = sessionKey;
    return record;
  }
  function itemFor(record, key) {
    let item = record.items.get(key);
    if (item) return item;
    if (record.items.size >= MAX_ITEMS) {
      const [oldest, evicted] = record.items.entries().next().value;
      record.items.delete(oldest);
      for (const [key, chars] of evicted.retired.keys) keep(record.retired, key, chars);
      retire(record.retired, evicted.text);
    }
    item = { text: '', base: 0, retired: emptyRetired() };
    record.items.set(key, item);
    return item;
  }
  // `text` is the item's whole text so far. Text that extends what was stored keeps the counted head.
  // Anything else replaces the item, as when Codex clears a provisional stream. A blank stored tail
  // proves nothing about the head, so text after it is recounted from scratch as a replacement.
  function setItem(record, key, text) {
    const item = itemFor(record, key);
    if (item.base > 0 && /\S/u.test(item.text) && text.length >= item.base + item.text.length && text.startsWith(item.text, item.base)) {
      storeTail(item, text.slice(item.base));
    } else {
      item.base = 0;
      item.retired = emptyRetired();
      storeTail(item, text);
    }
    record.touchedAt = now();
  }
  function appendItem(record, key, delta) {
    const item = itemFor(record, key);
    storeTail(item, item.text + delta);
    record.touchedAt = now();
  }

  function observeLifecycle(event, runId, phase) {
    if (phase === 'start') {
      // A new run is a new turn: whatever an earlier run showed does not count for this one.
      const record = recordFor(runId, event.sessionKey, true);
      record.started = true;
      if (record.sessionKey) sessions.set(record.sessionKey, runId);
    } else if (phase === 'end' || phase === 'error') {
      forget(runId);
    }
  }

  function observe(event) {
    // The run id is read once. A getter could answer differently, or throw, if read again.
    let runId;
    try {
      runId = event?.runId;
      const stream = event?.stream;
      if (stream !== 'lifecycle' && stream !== 'assistant' && stream !== 'item') return;
      const data = event.data;
      if (!nonEmpty(runId) || !data || typeof data !== 'object') return;
      if (stream === 'lifecycle') {
        observeLifecycle(event, runId, data.phase);
        return;
      }
      if (stream === 'item') {
        if (data.kind !== 'preamble' || typeof data.progressText !== 'string') return;
        setItem(recordFor(runId, event.sessionKey, true), `preamble:${data.itemId ?? ''}`, data.progressText);
        return;
      }
      const record = recordFor(runId, event.sessionKey, true);
      if (typeof data.completedText === 'string') {
        setItem(record, `completed:${data.assistantMessageIndex ?? ''}`, data.completedText);
        return;
      }
      const key = `assistant:${data.itemId ?? ''}`;
      if (typeof data.text === 'string') {
        setItem(record, key, data.text);
      } else if (typeof data.delta === 'string' && data.delta) {
        appendItem(record, key, data.delta);
      }
    } catch {
      // An event that could not be read may have carried context, so its run is no longer enforced.
      markUnknown(runId);
    } finally {
      releaseMatchState();
    }
  }
  // `runId` is the id `observe` already read. Without one there is no run to mark.
  function markUnknown(runId) {
    try {
      if (nonEmpty(runId)) recordFor(runId, undefined, true).unknown = true;
    } catch {
      // Marking is best effort, and observe must not throw.
    }
  }

  // Distinct visible sentences across the run, retired keys first and then the kept tails, counted as
  // if joined by single spaces, so the space between two sentences counts as it does on screen.
  function contextChars(record) {
    const seen = new Set();
    let total = 0;
    const visit = (key, chars) => {
      if (seen.has(key)) return;
      seen.add(key);
      total += chars;
    };
    const items = Array.from(record.items.values());
    for (const retired of [record.retired, ...items.map(item => item.retired)]) {
      for (const [key, chars] of retired.keys) visit(key, chars);
    }
    for (const item of items) eachSentence(item.text, visit);
    return seen.size > 0 ? total + seen.size - 1 : 0;
  }

  async function check(event, ctx) {
    try {
      if (!QUESTION_TOOLS.includes(String(ctx?.toolName ?? event?.toolName ?? '').toLowerCase())) return undefined;
      const runId = ctx?.runId ?? event?.runId;
      const sessionKey = nonEmpty(ctx?.sessionKey) ? ctx.sessionKey : undefined;
      const bound = nonEmpty(runId) ? runs.get(runId) : undefined;
      const calledIn = generation;
      // A call whose run is known stays with that record, and loses it on a stop, a run end or an eviction.
      // A call found only by session follows the session to whichever run holds it at each poll, so a newer
      // run's text is read even when the old run's end was missed.
      const current = () => {
        if (generation !== calledIn) return undefined;
        if (bound) return runs.get(bound.runId) === bound ? bound : undefined;
        return sessionKey ? runs.get(sessions.get(sessionKey)) : undefined;
      };
      // Streamed text and the tool call travel separately, so give late text a moment to arrive.
      for (let waited = 0; ; waited += pollMs) {
        // Without the start of the run in view, or after an event it could not read, the turn cannot be
        // read, so the card is allowed quietly.
        const record = current();
        if (!record?.started || record.unknown) return undefined;
        if (sessionKey && record.sessionKey && record.sessionKey !== sessionKey) return undefined;
        const chars = contextChars(record);
        if (chars >= minChars) return undefined;
        // A cancelled run is OpenClaw's to end. Refusing here would log a refusal nobody caused.
        if (ctx?.abortSignal?.aborted) return undefined;
        // One refusal per run, then the card is allowed, so a model that cannot comply is never trapped.
        if (record.refused || waited >= graceMs) {
          const allowed = record.refused;
          record.refused = true;
          try {
            onRefusal?.(allowed ? { chars, minChars, allowed } : { chars, minChars });
          } catch {
            // Reporting is optional.
          }
          return allowed ? undefined : { block: true, blockReason: questionContextRefusal(minChars) };
        }
        await sleep(pollMs);
      }
    } catch {
      return undefined;
    }
  }

  /** Drops every run and starts a new generation, so nothing from before a service stop is used after it. */
  function clear() {
    generation += 1;
    runs.clear();
    sessions.clear();
  }

  function storedChars() {
    let total = 0;
    for (const record of runs.values()) {
      for (const item of record.items.values()) total += item.text.length;
    }
    return total;
  }
  function storedKeyChars() {
    let total = 0;
    for (const record of runs.values()) {
      for (const retired of [record.retired, ...Array.from(record.items.values(), item => item.retired)]) {
        for (const key of retired.keys.keys()) total += key.length;
      }
    }
    return total;
  }

  return { observe, check, clear, size: () => runs.size, storedChars, storedKeyChars };
}

/**
 * Registers the guard on a plugin API. Never throws. It is inactive when the agent event stream or
 * the typed hook API is missing, because a guard that cannot see the turn must not refuse cards.
 */
export function registerQuestionContextOrder(api, options = {}) {
  const warn = error => {
    try {
      api?.logger?.warn?.(`vimicate question context order unavailable: ${error instanceof Error ? error.message : String(error)}`);
    } catch {
      // Logging is optional.
    }
  };
  try {
    const subscribe = api?.runtime?.events?.onAgentEvent;
    if (typeof subscribe !== 'function' || typeof api.on !== 'function') return { active: false };
    const onRefusal = ({ chars, minChars, allowed }) => api.logger?.info?.(`vimicate question context order: ${
      allowed ? 'allowed ask_user after one refusal' : 'refused ask_user'} before visible context (${chars} of ${minChars} characters)`);
    const guard = createQuestionContextGuard({ ...options, onRefusal });
    let unsubscribe = subscribe(guard.observe);
    try {
      api.on('before_tool_call', (event, ctx) => guard.check(event, ctx), { matcher: [...QUESTION_TOOLS] });
    } catch (error) {
      try {
        unsubscribe?.();
      } catch {
        // The subscription may already be gone.
      }
      warn(error);
      return { active: false };
    }
    api.registerService?.({
      id: 'vimicate-question-context-order',
      start() {
        try {
          unsubscribe ??= subscribe(guard.observe);
        } catch (error) {
          warn(error);
        }
      },
      stop() {
        try {
          unsubscribe?.();
        } catch {
          // The subscription may already be gone.
        }
        unsubscribe = undefined;
        // Runs in flight across a stop never deliver their end, so their text and sessions go now.
        guard.clear();
      },
    });
    return { active: true, guard };
  } catch (error) {
    warn(error);
    return { active: false };
  }
}

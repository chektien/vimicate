import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { OpenClawClient } from './OpenClawClient';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { concreteGatewayMessageID } from './messageCompleteness';
import { mergeOlderHistory } from './historyPagination';
import { withHistoryRunCompletions } from './historyRunCompletion';
import { hasRenderedAssistantFinalForRun, isRunPrompt, runFinalRow, runTurnClosed } from './runCompletionMessage';
import type { PendingFinalAnswer } from './pendingFinalAnswerRegistry';

/**
 * Where a pending run's turn is in its transcript, in memory only. `frontier`
 * is the newest Gateway message id examined, starting at the prompt or the
 * run's own row. `cursor` is the Gateway's `newerCursor` from the newest page
 * read, followed on the next check, so pages of hidden rows are not reread.
 * `prompt` is the saved prompt as the Gateway sent it: each page is projected
 * together with it, exactly as a full read would project them. `closed`
 * records that a row after the prompt opened another turn, so a later reply
 * without a run cannot be this run's final.
 */
export type PendingFinalTrail = { frontier: string; cursor?: string; prompt?: unknown; closed: boolean; capped?: boolean };
export type PendingFinalTrailOutcome = { found: WorkspaceMessage } | 'absent' | 'unavailable' | 'cancelled';
type TrailClient = Pick<OpenClawClient, 'anchoredHistory' | 'decorateMessages'>;

const TRAIL_PAGE_LIMIT = 80;
/** Pages read for one run per steady probe. A longer trail continues from its cursor on the next probe. */
export const MAX_TRAIL_PAGES = 6;
const MAX_CURSOR_CHARS = 4096;

/**
 * Learns where a run's turn is from rows a read already has: its saved prompt,
 * else the newest row the run itself wrote. Synthetic, queued, live, archived
 * and narration rows carry no saved Gateway id and are never anchors, and
 * neither is an anchor that already failed to read.
 */
export function pendingFinalTrailFrom(rows: readonly WorkspaceMessage[], sessionKey: string, runId: string, failed?: ReadonlySet<string>) {
  const own = rows.filter(row => row.source === 'history' && (!row.sessionKey || row.sessionKey === sessionKey)
    && anchorRow(row) && !failed?.has(row.id));
  const prompt = own.findLast(row => isRunPrompt(row, runId));
  if (prompt) return { frontier: prompt.id, prompt: true };
  const latest = own.findLast(row => row.runId === runId);
  return latest ? { frontier: latest.id, prompt: false } : undefined;
}

/**
 * Reads a pending run's turn where it is, not the newest window: the window
 * around the trail's frontier, or the Gateway's own continuation from the last
 * check, then newer pages through `newerCursor`, empty ones included. A late
 * final that landed without an event and was then pushed out of the newest
 * window by a busy run is still found. Each page is settled as it arrives, by
 * the same rules as the newest window (a final of this run, or a reply without
 * a run inside its still-open turn), so a later failed page cannot lose a
 * final already read. The reads publish nothing.
 *
 * `unavailable` means the anchor is gone or its source was reset. A failed
 * read throws, keeping the progress of the pages already read. Pages are
 * projected with the project folder, so a found final's relative paths resolve.
 */
export async function readPendingFinalTrail(client: TrailClient, sessionKey: string, runId: string,
  trail: PendingFinalTrail, owns: () => boolean, workspacePath = ''): Promise<PendingFinalTrailOutcome> {
  const seen = new Set<string>();
  delete trail.capped;
  for (let page = 0; page < MAX_TRAIL_PAGES; page += 1) {
    const cursor = trail.cursor;
    const read = cursor ? { cursor, limit: TRAIL_PAGE_LIMIT } : { messageId: trail.frontier, limit: TRAIL_PAGE_LIMIT };
    const payload = await client.anchoredHistory(sessionKey, read).catch((error: unknown) => {
      // A continuation the Gateway refuses is not retried; the next check starts at the frontier.
      if (cursor) delete trail.cursor;
      throw error;
    });
    if (!owns()) return 'cancelled';
    if (payload.windowReset === true || payload.sessionKey !== undefined && payload.sessionKey !== sessionKey) return 'unavailable';
    let rows: unknown[] = Array.isArray(payload.messages) ? payload.messages : [];
    if (!cursor) {
      // The anchor is gone, hidden or replaced: only the newest window can still look.
      const at = rows.findIndex(message => rawMessageId(message) === trail.frontier);
      if (at < 0) return 'unavailable';
      rows = rows.slice(at);
    }
    // Continuations overlap only at their edge row. Rows without an id are kept as read.
    rows = rows.filter(message => {
      const id = rawMessageId(message);
      if (id && seen.has(id)) return false;
      if (id) seen.add(id);
      return true;
    });
    // Queued inputs belong to the newest window only, never to a page inside the transcript.
    const final = settlePage(client, { sessionKey, sessionId: payload.sessionId }, rows, { sessionKey, runId, workspacePath }, trail);
    if (final) return { found: final };
    trail.frontier = rows.map(rawMessageId).findLast(Boolean) ?? trail.frontier;
    const newer = payload.newerCursor;
    if (typeof newer !== 'string' || !newer || newer.length > MAX_CURSOR_CHARS) {
      delete trail.cursor;
      return 'absent';
    }
    trail.cursor = newer;
  }
  // The page cap stopped this check with the trail's cursor still pointing at rows it has not read.
  trail.capped = true;
  return 'absent';
}

/**
 * Projects one page with the open turn's saved prompt, through the same
 * projection and chronology as a full read, so a reply imported late that
 * sorts before the prompt stays outside its turn. Returns the found final.
 */
function settlePage(client: TrailClient, payload: Record<string, unknown>, rows: unknown[],
  { sessionKey, runId, workspacePath }: { sessionKey: string; runId: string; workspacePath: string }, trail: PendingFinalTrail) {
  const promptId = trail.prompt === undefined ? '' : rawMessageId(trail.prompt);
  const withPrompt = !trail.closed && promptId !== '' && !rows.some(message => rawMessageId(message) === promptId);
  const turn = client.decorateMessages(messagesFromPayload({ ...payload, messages: withPrompt ? [trail.prompt, ...rows] : rows }, workspacePath, []), sessionKey);
  if (trail.prompt === undefined) {
    const prompt = turn.find(row => isRunPrompt(row, runId) && anchorRow(row));
    trail.prompt = prompt ? rows.find(message => rawMessageId(message) === prompt.id) : undefined;
  }
  if (!hasRenderedAssistantFinalForRun(turn, runId)) {
    if (runTurnClosed(turn, runId)) trail.closed = true;
    return undefined;
  }
  return runFinalRow(turn, runId);
}

/**
 * Places a final found outside the newest window into a session's rows by its
 * position, as older paging places a page, and rebuilds the run footers. It
 * joins the rows beside its own prompt, so chronology places it inside that
 * prompt's segment even when an earlier compaction marker is retained. A
 * half-streamed live copy of the reply is replaced, as a latest read replaces it.
 */
export function withRecoveredFinal(current: WorkspaceMessage[], final: WorkspaceMessage, sessionKey: string, runId: string) {
  const row = { ...final, sessionKey };
  const rows = current.filter(message => !staleLiveCopy(message, row, runId));
  const at = rows.findLastIndex(message => message.sessionKey === sessionKey && isRunPrompt(message, runId)) + 1;
  return withHistoryRunCompletions(mergeOlderHistory([row], rows, sessionKey, at), current);
}

/**
 * A live assistant row of the run that the final covers: still streaming, or a
 * prefix of its text. A complete row without text, such as an image-only reply, is no prefix.
 */
function staleLiveCopy(message: WorkspaceMessage, final: WorkspaceMessage, runId: string) {
  if (message.source !== 'live' || message.role !== 'assistant' || message.sessionKey !== final.sessionKey || message.runId !== runId) return false;
  const text = message.text.trim();
  return message.state === 'streaming' || Boolean(text) && final.text.trim().startsWith(text);
}

/**
 * One recovery launch's trails for a session's pending runs. A saved prompt id
 * seeds a run's trail, otherwise a newest-window page places it. An anchor that
 * cannot be read is not used again, but a later page can still place the run.
 */
export class PendingFinalTrails {
  private trails = new Map<string, PendingFinalTrail>();
  private failed = new Map<string, Set<string>>();
  constructor(private readonly sessionKey: string, private readonly workspacePath: () => string = () => '') {}

  /** Places unplaced runs from a newest-window page. Returns each newly found prompt, for the registry to keep. */
  learn(page: readonly WorkspaceMessage[], pending: readonly PendingFinalAnswer[]) {
    const prompts: Array<{ runId: string; promptMessageId: string }> = [];
    for (const entry of pending) {
      if (entry.silent || this.trailFor(entry)) continue;
      const place = pendingFinalTrailFrom(page, this.sessionKey, entry.runId, this.failed.get(entry.runId));
      if (!place) continue;
      this.trails.set(entry.runId, { frontier: place.frontier, closed: false });
      if (place.prompt) prompts.push({ runId: entry.runId, promptMessageId: place.frontier });
    }
    return prompts;
  }

  /**
   * Reads each placed run's turn. `newest` asks the caller to read the newest
   * window as well: a run is silent, unplaced, lost its anchor or failed its
   * read. A failed read keeps its trail for the next check.
   */
  async read(client: TrailClient, pending: readonly PendingFinalAnswer[], owns: () => boolean) {
    const found = new Map<string, WorkspaceMessage>();
    let newest = false, failed = false, capped = false;
    for (const entry of pending) {
      const trail = entry.silent ? undefined : this.trailFor(entry);
      if (!trail) { newest = true; continue; }
      const outcome = await readPendingFinalTrail(client, this.sessionKey, entry.runId, trail, owns, this.workspacePath()).catch(() => 'failed' as const);
      if (outcome === 'cancelled') return undefined;
      if (outcome === 'failed') failed = true;
      if (trail.capped) capped = true;
      if (typeof outcome === 'object') found.set(entry.runId, outcome.found);
      if (outcome === 'unavailable') this.forget(entry.runId, trail.frontier);
      if (outcome === 'unavailable' || outcome === 'failed') newest = true;
    }
    // `complete` is false when a read failed or a trail stopped at its page cap, so the next check must read again.
    return { found, newest, complete: !failed && !capped };
  }

  /** Runs with a trail to read, for the proof gate's record of what a check covered. */
  placed() { return [...this.trails.keys()]; }

  private forget(runId: string, anchor: string) {
    this.trails.delete(runId);
    this.failed.set(runId, new Set([...this.failed.get(runId) ?? [], anchor]));
  }

  private trailFor(entry: PendingFinalAnswer) {
    const seed = entry.promptMessageId;
    if (!this.trails.has(entry.runId) && seed && !this.failed.get(entry.runId)?.has(seed)) {
      this.trails.set(entry.runId, { frontier: seed, closed: false });
    }
    return this.trails.get(entry.runId);
  }
}

function anchorRow(row: WorkspaceMessage) {
  return isSavedMessageId(row.id) && row.inputQueueState !== 'queued';
}

/** A Gateway id `chat.history` can anchor on, never a client or queued representation. */
export function isSavedMessageId(id: string) {
  return Boolean(concreteGatewayMessageID(id)) && !/^(?:live-|archive:|native-narration:|history-run-|pending-input:)/.test(id);
}

function rawMessageId(value: unknown) {
  if (typeof value !== 'object' || value === null) return '';
  const meta = (value as Record<string, unknown>).__openclaw;
  const id = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>).id : undefined;
  return typeof id === 'string' && id.length <= 1024 ? id : '';
}

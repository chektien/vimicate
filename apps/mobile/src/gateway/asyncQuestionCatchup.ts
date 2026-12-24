import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';

/** The page size a read without a limit gets. */
const PAGE_ROWS = 80;
/** A thread already read in full needs only its end. This covers the open rows, new ones and some to compare. */
const NEWEST_ROWS = 60;
const MAX_PAGES = 16;
/** The newest rows can still be replaced (queued input, a running reply), so they are always taken from the next read. */
const OPEN_ROWS = 20;
/** Rows before the open ones whose identity must still match where a later read meets them. */
const COMPARED_ROWS = 40;
/** A change further back than that is only seen by a full read, so none is relied on for longer. */
const MAX_AGE_MS = 3 * 3_600_000;
const MAX_SESSIONS = 16;
const MAX_EVIDENCE_BYTES = 4 * 1024 * 1024;

/** One thread's last full read and what was added since. `settled` are the rows before the raw row `joinId`,
 * `before` the last raw identities among them, and `rows` is all it published. */
export type CatchupWindow = { sessionId: string; startedAtMs: number | undefined; readAtMs: number; total: number; joinId: string; before: Array<string | undefined>; settled: WorkspaceMessage[]; rows: WorkspaceMessage[] };

/** What catch-up reads found, per thread, so the next one can add to it. In memory only and bounded. */
export class AsyncQuestionCatchupWindows {
  private windows = new Map<string, CatchupWindow>();

  get(project: WorkspaceProject) {
    const window = this.windows.get(project.sessionKey);
    const age = window ? Date.now() - window.readAtMs : 0;
    return window && age >= 0 && age < MAX_AGE_MS && window.sessionId === project.sessionId && window.startedAtMs === project.sessionStartedAtMs ? window : undefined;
  }
  store(project: WorkspaceProject, window: CatchupWindow | undefined) {
    this.windows.delete(project.sessionKey);
    if (!window) return;
    this.windows.set(project.sessionKey, window);
    if (this.windows.size > MAX_SESSIONS) this.windows.delete(this.windows.keys().next().value!);
  }
  prune(targets: { has(key: string): boolean }) { for (const key of this.windows.keys()) if (!targets.has(key)) this.windows.delete(key); }
  reset() { this.windows.clear(); }
}

type CatchupInput = {
  project: WorkspaceProject;
  known: CatchupWindow | undefined;
  /** Undefined when the read no longer owns its thread. */
  page: (offset: number, limit?: number) => Promise<unknown>;
  /** The page's evidence rows, or null when it does not prove its thread and generation. */
  evidence: (payload: unknown) => WorkspaceMessage[] | null;
  identity: (row: unknown) => string | undefined;
};

/**
 * Reads back from the newest row, up to 16 pages, for the questions and answers
 * a thread still owes. With a `known` window it stops at the page that holds
 * the row where that window's settled part ends, and everything from that row
 * on comes from this read. If they never meet, this is an ordinary full read.
 */
export async function readCatchupWindow({ project, known, page, evidence, identity }: CatchupInput): Promise<{ rows: WorkspaceMessage[]; window?: CatchupWindow } | undefined> {
  const pages: WorkspaceMessage[][] = []; const settled: WorkspaceMessage[][] = []; const before: Array<Array<string | undefined>> = [];
  let offset = 0, total: number | undefined, bytes = 0, joinId: string | undefined, meets = known, joined = false;
  // The short first page of a read that never meets the kept rows is extra, so it reaches as far back as a full read.
  for (let index = 0; index < MAX_PAGES + Number(Boolean(known)); index++) {
    const value = await (meets && index === 0 ? page(offset, NEWEST_ROWS) : page(offset));
    if (value === undefined) return;
    const payload = value as Record<string, unknown>;
    // A queued input is drawn after the newest row, so only the newest page may add it.
    const { pendingInputs: _queued, ...saved } = payload;
    let rows = evidence(index === 0 ? payload : saved); if (!rows) return;
    // Older adapters without pagination still support the original scoped
    // latest-page reconciliation, but cannot authorize a deeper read.
    if (offset === 0 && payload.offset === undefined && payload.totalMessages === undefined && payload.hasMore === undefined) return { rows };
    // All pages must belong to one append-only snapshot. A growing tail
    // restarts only under fresh census/refresh authority, never in a loop.
    if (payload.offset !== offset || !Number.isSafeInteger(payload.totalMessages) || (payload.totalMessages as number) < 0
      || total !== undefined && total !== payload.totalMessages || typeof payload.hasMore !== 'boolean') return;
    total = payload.totalMessages as number;
    const raw = payload.messages as unknown[]; const names = raw.map(identity);
    let join = meets && total >= meets.total ? names.indexOf(meets.joinId) : -1;
    // A row added or gone just before the join means the kept rows are no longer this thread's.
    if (join >= 0 && !sameEnd(meets!.before, names.slice(0, join))) join = -1;
    if (meets && (total < meets.total || join < 0 && names.includes(meets.joinId))) meets = undefined;
    const from = Math.max(0, join); const open = index === 0 ? Math.max(from, raw.length - OPEN_ROWS) : raw.length;
    if (join > 0) rows = evidence({ ...(index === 0 ? payload : saved), messages: raw.slice(from) }) ?? [];
    if (index === 0) joinId = names[open];
    settled.unshift(index > 0 ? rows : open > from ? evidence({ ...saved, messages: raw.slice(from, open) }) ?? [] : []);
    before.unshift(names.slice(from, open));
    pages.unshift(rows);
    bytes += JSON.stringify(rows).length * 2; if (bytes > MAX_EVIDENCE_BYTES) return;
    joined = join >= 0;
    if (joined) { pages.unshift(meets!.settled); settled.unshift(meets!.settled); before.unshift(meets!.before); break; }
    if (!payload.hasMore) break;
    if (!Number.isSafeInteger(payload.nextOffset) || (payload.nextOffset as number) <= offset
      || (payload.nextOffset as number) > total) return;
    offset = payload.nextOffset as number;
  }
  // Do not observe an answer-only page before its older question. Publish
  // one bounded chronological vector without touching visible history.
  const limit = MAX_PAGES * PAGE_ROWS; const rows = pages.flat().slice(-limit);
  if (!joinId || !project.sessionId || total === undefined) return { rows };
  return { rows, window: { sessionId: project.sessionId, startedAtMs: project.sessionStartedAtMs, readAtMs: joined ? meets!.readAtMs : Date.now(), total, joinId,
    before: before.flat().slice(-COMPARED_ROWS), settled: settled.flat().slice(-limit), rows } };
}

/** The shorter list equals the end of the longer one. */
function sameEnd(kept: ReadonlyArray<string | undefined>, read: ReadonlyArray<string | undefined>) {
  const length = Math.min(kept.length, read.length);
  return kept.slice(kept.length - length).every((name, index) => name === read[read.length - length + index]);
}

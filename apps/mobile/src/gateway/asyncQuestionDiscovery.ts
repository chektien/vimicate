import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import { authoritativeHistoryChronology, messagesFromPayload } from '../workspace/historyMessageProjection';
import { AsyncQuestionDeltaCursors, historyParameterRejected, unchangedDeltaCursor } from './asyncQuestionDeltaCursors';
import { AsyncQuestionCatchupWindows, readCatchupWindow, type CatchupWindow } from './asyncQuestionCatchup';
import { AsyncQuestionDiscoveryProofs } from './asyncQuestionDiscoveryProofs';
import type { HistoryProof } from './historyProof';
import { isRecord, stringAt } from '../workspace/workspacePayloadFields';
import { nativeTranscriptMetadata } from '../workspace/transcriptMetadata';

type Target = { project: WorkspaceProject; token: string; catchup: boolean };
/** `paused` stands discovery aside (no new reads) while true; the next reconcile after it clears reads every session it skipped.
 * `connection` scopes parameter refusals. `ownerGeneration` is the question store's fact generation, which drops every delta cursor when it moves. */
type Context = { revision: string; owns: () => boolean; paused?: () => boolean; selectedSessionKey?: string | undefined; catchupSessions?: ReadonlySet<string>;
  connection?: unknown; ownerGeneration?: () => number | undefined };
/** Parameters an older Gateway refused on this connection, so later reads omit them. */
type Refusals = { connection: unknown; delta: boolean; previews: boolean };
type Read = { rows: WorkspaceMessage[]; cursor?: unknown; proof?: HistoryProof | undefined; window?: CatchupWindow };
const MAX_SESSIONS = 1000;
const CONCURRENCY = 2;
/** Discovery discards tool output, so its full reads ask for short tool-result previews. User and assistant text keep their limit. */
const TOOL_RESULT_PREVIEW_CHARS = 256;
export function asyncQuestionDiscoveryToken(project: WorkspaceProject) {
  return JSON.stringify([project.sessionKey, project.sessionId, project.sessionStartedAtMs, project.updatedAt]);
}

/** Read-only, bounded latest-history reconciliation. Never selects, subscribes,
 * acknowledges a read, or publishes transcript/unread/recency state. */
export class AsyncQuestionDiscovery {
  private context: Context | null = null;
  private targets = new Map<string, Target>();
  private attempted = new Map<string, string>();
  private active = new Map<string, object>();
  /** Sessions that changed, or whose read was set aside, while paused; each is read once after the pause, whatever its token. */
  private owed = new Set<string>();
  /** Bumped when a session becomes owed, so a read already in flight for it stops and never publishes. */
  private invalidations = new Map<string, number>();
  /** Survive retire(), so an unchanged session costs an empty delta rather than a full read under fresh authority. */
  private cursors = new AsyncQuestionDeltaCursors();
  private refusals: Refusals = { connection: undefined, delta: false, previews: false };
  /** Gateway completeness proofs (BUG-337). Without `proofs` nothing is skipped. */
  private proofs: AsyncQuestionDiscoveryProofs;
  /** What each thread with an open question already showed, so only its end is read again. */
  private windows = new AsyncQuestionCatchupWindows();
  private epoch = 0;
  /** Without `probe` (or a stored cursor) every session gets a full read, as before delta catch-up. */
  constructor(private read: (key: string, offset: number, toolResultMaxChars?: number, limit?: number) => Promise<unknown>, private publish: (rows: WorkspaceMessage[]) => void,
    private probe?: (key: string, cursor: string) => Promise<unknown>, proofs?: (keys: string[]) => Promise<ReadonlyMap<string, HistoryProof>>) {
    this.proofs = new AsyncQuestionDiscoveryProofs(proofs);
  }

  reconcile(projects: WorkspaceProject[], context: Context) {
    if (this.context?.revision !== context.revision) this.retire();
    this.context = context;
    if (this.refusals.connection !== context.connection) this.refusals = { connection: context.connection, delta: false, previews: false };
    this.targets = new Map(projects.filter(project => project.sessionId).slice(0, MAX_SESSIONS)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .map(project => { const catchup = context.catchupSessions?.has(project.sessionKey) ?? false; return [project.sessionKey, { project, catchup, token: JSON.stringify([asyncQuestionDiscoveryToken(project), catchup]) }]; }));
    for (const key of this.attempted.keys()) if (!this.targets.has(key)) this.attempted.delete(key);
    for (const key of this.owed) if (!this.targets.has(key)) this.owed.delete(key);
    this.cursors.prune(this.targets); this.proofs.prune(this.targets); this.windows.prune(this.targets);
    this.cursors.sync(context.ownerGeneration?.()); this.proofs.sync(context.ownerGeneration?.());
    // Bounded like the targets: a departed session needs no invalidation unless its read is still in flight.
    for (const key of this.invalidations.keys()) if (!this.targets.has(key) && !this.active.has(key)) this.invalidations.delete(key);
    if (context.paused?.()) {
      // A change seen during the pause is owed a read even if the token later returns to the one already read.
      for (const [key, target] of this.targets) {
        if (this.attempted.get(key) === target.token || this.owed.has(key)) continue;
        this.owed.add(key); this.invalidations.set(key, (this.invalidations.get(key) ?? 0) + 1);
      }
    }
    this.pump();
  }

  retire() {
    this.epoch++; this.context = null; this.targets.clear(); this.attempted.clear(); this.owed.clear(); this.invalidations.clear();
    // Keep transport flights counted until they settle. Retiring authority does
    // not cancel another consumer's socket or exceed the concurrency bound.
  }

  /** Question store cleared: retire and forget every delta cursor, so each session's next read is a full one. */
  reset() {
    this.cursors.reset(); this.proofs.reset(); this.windows.reset();
    this.retire();
  }

  private pump() {
    const context = this.context;
    if (!context?.owns() || context.paused?.()) return;
    for (const key of this.owed) this.attempted.delete(key);
    this.owed.clear();
    const starting: Array<[string, Target]> = [];
    for (const [key, target] of this.targets) {
      if (this.active.size + starting.length >= CONCURRENCY) break;
      if (key === context.selectedSessionKey && !target.catchup || this.active.has(key) || this.attempted.get(key) === target.token) continue;
      starting.push([key, target]);
    }
    // Proofs are taken as the sessions acquire their read slots, in one call for those starting now (BUG-337).
    const proofs = this.proofs.take(starting.map(([, target]) => target.project));
    for (const [key, target] of starting) {
      const epoch = this.epoch; const ticket = {}; this.active.set(key, ticket);
      // Failed reads retry on reconnect, foreground/manual refresh or changed
      // census authority, never spin immediately against a failing Gateway.
      this.attempted.set(key, target.token);
      const proof = proofs.get(key);
      const invalidation = this.invalidations.get(key) ?? 0;
      const owns = () => epoch === this.epoch && context.owns() && this.targets.get(key)?.token === target.token && (this.invalidations.get(key) ?? 0) === invalidation;
      // A pause that begins mid-read stops before the next request and before publishing; the read stays owed.
      const setAside = () => { if (epoch !== this.epoch || !context.paused?.()) return false; this.owed.add(key); return true; };
      const refusals = this.refusals;
      void Promise.resolve().then(() => this.readSession(key, target, context, owns, setAside, refusals, proof)).then(read => {
        if (read && owns() && !setAside()) this.settle(read, target, context);
      }).catch(() => { /* Retain known facts and cursors without inventing an answer or retry loop. */ }).finally(() => {
        if (this.active.get(key) === ticket) this.active.delete(key);
        if (!this.targets.has(key) && !this.active.has(key)) this.invalidations.delete(key);
        this.pump();
      });
    }
  }

  /** Publishes a full read, then keeps its page-0 cursor only if the fact
   * generation captured before publication still holds. Publication may evict
   * or drop a fact, and may let another call sync the cursors to the new
   * generation, so agreement from sync() alone is not enough. Catch-up sessions never use deltas. */
  private settle(read: Read, target: Target, context: Context) {
    const before = context.ownerGeneration?.();
    this.cursors.sync(before);
    this.publish(read.rows);
    const after = context.ownerGeneration?.();
    if (after === before && this.cursors.sync(after) && !target.catchup) this.cursors.store(target.project, read.cursor);
    if (after === before && this.proofs.sync(after)) this.proofs.store(target.project, read.proof);
    if (target.catchup) this.windows.store(target.project, read.window);
  }

  /** A stored cursor whose session generation, activity clock and fact
   * generation all still match is probed first. Only an empty delta ends the
   * attempt without a read. Rows, a reset, a malformed reply or a refused
   * cursor fall through to the full read in this same attempt. */
  private async readSession(key: string, target: Target, context: Context, owns: () => boolean, setAside: () => boolean, refusals: Refusals,
    proofRequest: Promise<HistoryProof | undefined> | undefined) {
    // Captured before the probe. An eviction while it is in flight may already
    // have been synced by another call, so only an unchanged generation lets an empty delta stand in for the read.
    const before = context.ownerGeneration?.();
    this.cursors.sync(before); this.proofs.sync(before);
    // Requested when this read took its slot, before any read below. An equal proof for a session whose last published
    // read it vouched for ends the attempt without a read: nothing a read composes has changed since that read.
    const proof = proofRequest ? await proofRequest : undefined;
    if (proofRequest) {
      if (!owns() || setAside()) return;
      if (context.ownerGeneration?.() === before && this.proofs.sync(before) && this.proofs.unchanged(target.project, proof)) {
        if (!target.catchup) return;
        // A thread with an open question observes its last full read again, since a question learned since may be answered in it.
        const window = this.windows.get(target.project);
        if (window) return { rows: window.rows, proof, window };
      }
    }
    const cursor = this.probe && !target.catchup && !refusals.delta ? this.cursors.usable(target.project) : undefined;
    let refusedCursor = false;
    if (cursor) {
      if (!owns() || setAside()) return;
      let value: unknown;
      try {
        value = await this.probe!(key, cursor);
      } catch (error) {
        if (!historyParameterRejected(error)) throw error;
        refusedCursor = true;
      }
      if (!owns() || setAside()) return;
      const next = unchangedDeltaCursor(value, target.project);
      const after = context.ownerGeneration?.();
      if (next && after === before && this.cursors.sync(after)) {
        this.cursors.store(target.project, next);
        return;
      }
    }
    const read = await this.readWindow(key, target, owns, setAside, refusals);
    // The cursor is refused for the whole connection only once the read without it succeeded.
    if (refusedCursor && read) refusals.delta = true;
    return read && { ...read, proof };
  }

  private async page(key: string, offset: number, owns: () => boolean, setAside: () => boolean, refusals: Refusals, limit?: number) {
    const plain = () => limit === undefined ? this.read(key, offset) : this.read(key, offset, undefined, limit);
    if (refusals.previews) return plain();
    try {
      return await (limit === undefined ? this.read(key, offset, TOOL_RESULT_PREVIEW_CHARS) : this.read(key, offset, TOOL_RESULT_PREVIEW_CHARS, limit));
    } catch (error) {
      if (!historyParameterRejected(error)) throw error;
    }
    // The Gateway may have refused the preview limit. Retry this page once
    // without it, unless a Live Voice pause began, and drop it for the
    // connection only when that plain read succeeds.
    if (!owns() || setAside()) return undefined;
    const value = await plain();
    refusals.previews = true;
    return value;
  }

  private async readWindow(key: string, target: Target, owns: () => boolean, setAside: () => boolean, refusals: Refusals): Promise<Read | undefined> {
    const page = async (offset: number, limit?: number) => {
      if (!owns() || setAside()) return undefined;
      const value = await this.page(key, offset, owns, setAside, refusals, limit);
      return owns() && !setAside() ? value : undefined;
    };
    const evidence = (value: unknown) => discoveryEvidence(value, target.project);
    if (target.catchup) {
      const read = await readCatchupWindow({ project: target.project, known: this.windows.get(target.project), page, evidence, identity: storedIdentity });
      if (!read) return undefined;
      const rows = authoritativeHistoryChronology(read.rows);
      return { rows, ...(read.window ? { window: { ...read.window, rows } } : {}) };
    }
    const value = await page(0); const rows = evidence(value);
    return rows ? { rows: authoritativeHistoryChronology(rows), cursor: (value as Record<string, unknown>).deltaCursor } : undefined;
  }
}

/** This private reconciliation vector retains identities and causal witnesses,
 * not unrelated tool output, media or assistant prose. */
function discoveryEvidence(value: unknown, project: WorkspaceProject): WorkspaceMessage[] | null {
  return asyncQuestionDiscoveryRows(value, project)?.map(row => {
    const { tool: _tool, attachments: _attachments, chatCumulativeText: _chat, terminalReplyText: _terminal, ...evidence } = row;
    return { ...evidence, text: row.role === 'user' ? row.text : '' };
  }) ?? null;
}

/** Read as the projection reads it. A value that is not a record becomes no row. */
function storedIdentity(row: unknown) {
  return isRecord(row) ? stringAt(row, ['id', 'messageId']) || nativeTranscriptMetadata(row).id || undefined : undefined;
}

/** The response must prove both its route and immutable history generation. */
export function asyncQuestionDiscoveryRows(value: unknown, project: WorkspaceProject): WorkspaceMessage[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (payload.sessionKey !== project.sessionKey || payload.sessionId !== project.sessionId
    || !Array.isArray(payload.messages) || payload.messages.length > 80) return null;
  // The caller keeps no tool text, so none is prepared. A row without a stored identity is known by its text, so its page keeps it.
  const detail = payload.messages.every(row => !isRecord(row) || storedIdentity(row)) ? 'evidence' : 'full';
  return authoritativeHistoryChronology(messagesFromPayload(payload, project.path, [], detail));
}

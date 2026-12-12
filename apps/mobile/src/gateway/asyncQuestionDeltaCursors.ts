import type { WorkspaceProject } from '../workspace/workspaceTypes';

/** Longest opaque Gateway delta cursor kept in memory. A longer one is not stored, so that session keeps full reads. */
const MAX_CURSOR_CHARS = 2048;
type Entry = { generation: string; updatedAt: number | undefined; cursor: string };
const generationOf = (project: WorkspaceProject) => JSON.stringify([project.sessionKey, project.sessionId, project.sessionStartedAtMs]);
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Discovery's `chat.history` delta catch-up cursors, one per census session,
 * in memory only and never persisted. They survive discovery's retire() on
 * foreground and reconnect, which is their purpose. A session's cursor goes when
 * it leaves the census or changes generation, and every cursor goes on reset()
 * or when the question store clears or evicts a fact. */
export class AsyncQuestionDeltaCursors {
  private entries = new Map<string, Entry>();
  private ownerGeneration: number | undefined;

  /** Drops every cursor and returns false when the question store's fact generation moved since the last call. */
  sync(ownerGeneration: number | undefined) {
    if (ownerGeneration === this.ownerGeneration) return true;
    this.entries.clear();
    this.ownerGeneration = ownerGeneration;
    return false;
  }

  /** A cursor that may stand in for this session's full read. A moved activity clock skips the delta, never the read. */
  usable(project: WorkspaceProject) {
    const entry = this.entries.get(project.sessionKey);
    if (!entry) return undefined;
    if (entry.generation !== generationOf(project)) {
      this.entries.delete(project.sessionKey);
      return undefined;
    }
    return entry.updatedAt === project.updatedAt ? entry.cursor : undefined;
  }

  /** Records the cursor of a published full read or a successful delta. A reply without one (an older Gateway or a Claude CLI session) clears it. */
  store(project: WorkspaceProject, cursor: unknown) {
    if (typeof cursor !== 'string' || !cursor || cursor.length > MAX_CURSOR_CHARS) {
      this.entries.delete(project.sessionKey);
      return;
    }
    this.entries.set(project.sessionKey, { generation: generationOf(project), updatedAt: project.updatedAt, cursor });
  }

  prune(targets: { has(key: string): boolean }) {
    for (const key of this.entries.keys()) if (!targets.has(key)) this.entries.delete(key);
  }

  reset() { this.entries.clear(); }

  get size() { return this.entries.size; }
}

/** Only an empty delta for the same session proves its transcript unchanged
 * since the cursor. Rows, `{kind:"reset"}` or any other reply needs a full read. */
export function unchangedDeltaCursor(value: unknown, project: WorkspaceProject): string | undefined {
  const reply = record(value);
  if (!reply || reply.kind !== 'delta' || !Array.isArray(reply.messages) || reply.messages.length !== 0) return undefined;
  if (typeof reply.deltaCursor !== 'string' || !reply.deltaCursor) return undefined;
  if (reply.sessionKey !== undefined && reply.sessionKey !== project.sessionKey) return undefined;
  for (const sessionId of [reply.sessionId, record(reply.sessionInfo)?.sessionId]) {
    if (sessionId !== undefined && sessionId !== project.sessionId) return undefined;
  }
  return reply.deltaCursor;
}

/** The Gateway refused the request itself, as an older Gateway does for a
 * `chat.history` parameter it does not know. Decided on the code alone, never
 * the wording. Transport failures, timeouts and other codes are not refusals. */
export function historyParameterRejected(error: unknown) {
  return error instanceof Error && (error as { gatewayCode?: unknown }).gatewayCode === 'INVALID_REQUEST';
}

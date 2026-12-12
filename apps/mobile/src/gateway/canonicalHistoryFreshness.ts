import { BoundedSessionCache } from '../workspace/boundedSessionCache';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { gatewaySessionGeneration } from './registrySessionIdentity';
import { runPhaseWitness } from '../workspace/runProjectPresentation';
import type { HistoryProof } from './historyProof';

const MAX_REUSE_AGE_MS = 10 * 60_000;
const ACTIVE_PHASES = new Set<unknown>(['submitting', 'accepted', 'running']);

/**
 * Remembers which census/event state each successful canonical latest read
 * reflected. Thread re-entry and reconnect hydration may reuse the retained
 * tail only while that state is unchanged; every other history caller still
 * reads the Gateway. Missing activity time means never reusable.
 */
export class CanonicalHistoryFreshness {
  tokenFor: (sessionKey: string) => string | undefined = () => undefined;
  private readonly recorded = new BoundedSessionCache<{ token: string; at: number; proof?: HistoryProof | undefined }>(64);

  token(sessionKey: string) { return this.tokenFor(sessionKey); }

  /** `proof` is the Gateway completeness proof taken before that read, when there was one. */
  record(sessionKey: string, token: string, now = Date.now(), proof?: HistoryProof) { this.recorded.store(sessionKey, { token, at: now, ...(proof ? { proof } : {}) }); }

  /**
   * The proof recorded with the last canonical read, when the state it reflected
   * differs from the current one only by the census activity clock. The caller may
   * then reuse the retained tail if the Gateway's proof is still equal (BUG-337).
   * Event revision, generation, run state and phase must all be unchanged.
   */
  provenReuse(sessionKey: string, now = Date.now()) {
    const token = this.tokenFor(sessionKey); const entry = this.recorded.restore(sessionKey);
    if (!token || !entry?.proof || now - entry.at > MAX_REUSE_AGE_MS) return undefined;
    const [current, recorded] = [withoutClock(token), withoutClock(entry.token)];
    return current && current.key === recorded?.key ? { proof: entry.proof, sessionId: current.sessionId } : undefined;
  }

  /** True when the current state names a run in progress, so the Gateway answers no proof. */
  runActive(sessionKey: string) {
    const token = this.tokenFor(sessionKey);
    if (!token) return false;
    try {
      const parts = JSON.parse(token) as unknown[];
      return Array.isArray(parts) && (parts[3] === 'running' || ACTIVE_PHASES.has(parts[4]));
    } catch { return false; }
  }

  /**
   * After an equal proof kept the retained tail, that tail also reflects `token`,
   * the state seen before the proof was asked. Keeps the read's time and proof,
   * so the age limit still counts from the last real read. Does nothing if the
   * record changed meanwhile.
   */
  confirm(sessionKey: string, token: string, proof: HistoryProof) {
    const entry = this.recorded.restore(sessionKey);
    if (entry?.proof === proof) this.recorded.store(sessionKey, { ...entry, token });
  }

  isFresh(sessionKey: string, now = Date.now()) {
    const token = this.tokenFor(sessionKey); const entry = this.recorded.restore(sessionKey);
    return Boolean(token && entry && entry.token === token && now - entry.at <= MAX_REUSE_AGE_MS);
  }
}

/** The token's parts other than the activity clock (index 2), with its session generation. */
function withoutClock(token: string) {
  try {
    const parts = JSON.parse(token) as unknown[];
    if (!Array.isArray(parts) || parts.length !== 6 || typeof parts[1] !== 'string' || !parts[1]) return undefined;
    return { key: JSON.stringify([parts[0], parts[1], parts[3], parts[4], parts[5]]), sessionId: parts[1] };
  } catch { return undefined; }
}

/** Event revision covers live changes; census activity covers changes missed while disconnected. */
export function canonicalHistoryToken(eventRevision: string, project: WorkspaceProject | undefined, registry: Record<string, unknown> | null) {
  if (!project || typeof project.updatedAt !== 'number') return undefined;
  return JSON.stringify([eventRevision, project.sessionId ?? '', project.updatedAt, project.state, runPhaseWitness(project.runPhase), gatewaySessionGeneration(project, registry)]);
}

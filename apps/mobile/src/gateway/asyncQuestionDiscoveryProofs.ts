import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { PROOF_BRIEF_WAIT_MS, PROOF_TIMEOUT_MS, sameHistoryProof, withinWait, type HistoryProof } from './historyProof';

type Entry = { generation: string; proof: HistoryProof };
const generationOf = (project: WorkspaceProject) => JSON.stringify([project.sessionKey, project.sessionId, project.sessionStartedAtMs]);

/**
 * Discovery's history proofs, in memory only. `recorded` holds, per census
 * session, the proof taken before its last published full read. It follows the
 * delta cursors' rules: it goes when the session leaves the census or changes
 * generation, and every proof goes on reset() or when the question store's fact
 * generation moves, because a dropped fact needs a read although the
 * transcript did not change.
 *
 * A proof is taken only when its session has acquired a read slot, in one call
 * for the sessions that start in the same pump turn, so the proof that decides
 * a skip is no older than the read main would make at that moment.
 */
export class AsyncQuestionDiscoveryProofs {
  private recorded = new Map<string, Entry>();
  private ownerGeneration: number | undefined;

  constructor(private readonly fetch?: (keys: string[]) => Promise<ReadonlyMap<string, HistoryProof>>) {}

  /** Drops every recorded proof and returns false when the fact generation moved since the last call. */
  sync(ownerGeneration: number | undefined) {
    if (ownerGeneration === this.ownerGeneration) return true;
    this.recorded.clear();
    this.ownerGeneration = ownerGeneration;
    return false;
  }

  /**
   * The proofs for sessions starting their reads now, asked in one call before
   * any of those reads. A session the census already shows running gets none,
   * since the plugin answers none during a run. A session that could skip waits
   * at most the proof timeout. One with no proof recorded for its generation
   * cannot skip, so its read waits only briefly for the proof it would record.
   */
  take(projects: readonly WorkspaceProject[]): Map<string, Promise<HistoryProof | undefined>> {
    const taken = new Map<string, Promise<HistoryProof | undefined>>();
    const asking = this.fetch ? projects.filter(project => project.state !== 'running') : [];
    if (!asking.length) return taken;
    const reply = this.fetch!(asking.map(project => project.sessionKey)).catch(() => new Map<string, HistoryProof>());
    for (const project of asking) {
      const proof = reply.then(proofs => proofs.get(project.sessionKey));
      taken.set(project.sessionKey, withinWait(proof, this.recordedFor(project) ? PROOF_TIMEOUT_MS : PROOF_BRIEF_WAIT_MS, undefined));
    }
    return taken;
  }

  /** True only when the session's last published full read was vouched for by a proof equal to `fresh`. */
  unchanged(project: WorkspaceProject, fresh: HistoryProof | undefined) {
    const entry = this.recordedFor(project);
    return Boolean(entry) && sameHistoryProof(entry!.proof, fresh, project.sessionId);
  }

  /** Records the proof taken before a published full read, or forgets the session's proof when there was none. */
  store(project: WorkspaceProject, proof: HistoryProof | undefined) {
    if (proof && proof.sessionId === project.sessionId) this.recorded.set(project.sessionKey, { generation: generationOf(project), proof });
    else this.recorded.delete(project.sessionKey);
  }

  prune(targets: { has(key: string): boolean }) {
    for (const key of this.recorded.keys()) if (!targets.has(key)) this.recorded.delete(key);
  }

  reset() { this.recorded.clear(); }

  get size() { return this.recorded.size; }

  private recordedFor(project: WorkspaceProject) {
    const entry = this.recorded.get(project.sessionKey);
    if (entry && entry.generation !== generationOf(project)) { this.recorded.delete(project.sessionKey); return undefined; }
    return entry;
  }
}

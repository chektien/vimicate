import { PROOF_BRIEF_WAIT_MS, sameHistoryProof, type HistoryProof, type HistoryProofReader } from './historyProof';
import type { PendingFinalAnswer } from './pendingFinalAnswerRegistry';

/**
 * One recovery launch's completeness proofs (BUG-337). A probe may skip its
 * reads only when the previous probe read everything this one would read and
 * nothing a read composes has changed since: the Gateway's proof, taken before
 * the previous probe's reads, still holds for the same generation; that probe
 * read in the same mode, for the same obligations (run ids, silent and
 * exhausted flags, saved prompts) and the same placed trails; every one of its
 * reads succeeded, its newest page was requested after the proof and had no
 * lookback problem; and no trail stopped at its page cap with rows still
 * unread. A late final moves the proof, so it is still found by the next probe.
 * The reader is the client's shared one, so an old plugin or a failing method
 * is learned once per connection.
 */
export class FinalRecoveryProofGate {
  private recorded: { proof: HistoryProof; scope: string } | undefined;

  constructor(private readonly reader: HistoryProofReader, private readonly sessionKey: string, private readonly sessionId: () => string | undefined,
    private readonly runActive: () => boolean = () => false) {}

  /** What a probe is about to read. */
  static scope(steady: boolean, pending: readonly PendingFinalAnswer[], placed: readonly string[]) {
    return JSON.stringify([steady, pending.map(entry => [entry.runId, Boolean(entry.silent), Boolean(entry.exhausted), entry.promptMessageId ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [...placed].sort()]);
  }

  /**
   * The proof taken before this probe's reads, or undefined. None is asked
   * while the run is known to be active. A probe that cannot skip (`mayskip`
   * false or nothing recorded for this scope) waits only briefly for it.
   */
  async before(scope: string, maySkip: boolean) {
    if (this.runActive() || !this.reader.available()) return undefined;
    const skippable = maySkip && this.recorded?.scope === scope;
    return (await this.reader.read([this.sessionKey], 'finalRecovery', skippable ? {} : { waitMs: PROOF_BRIEF_WAIT_MS })).get(this.sessionKey);
  }

  /** True when this probe can skip its reads. */
  unchanged(proof: HistoryProof | undefined, scope: string) {
    const recorded = this.recorded;
    return Boolean(recorded && recorded.scope === scope && sameHistoryProof(recorded.proof, proof, this.sessionId()));
  }

  /** After a probe that read: keeps its proof only when every read succeeded and none stopped early. */
  settle(proof: HistoryProof | undefined, scope: string, complete: boolean) {
    this.recorded = complete && proof && proof.sessionId === this.sessionId() ? { proof, scope } : undefined;
  }
}

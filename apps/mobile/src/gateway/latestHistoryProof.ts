import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';
import type { CanonicalHistoryFreshness } from './canonicalHistoryFreshness';
import { historyProofReaderFor, PROOF_BRIEF_WAIT_MS, sameHistoryProof, type HistoryProof, type ProofClient } from './historyProof';

/**
 * What a latest read's Gateway proof (BUG-337) vouches for. `proof` was read
 * before the read's page. `read` is set once that read requested its page after
 * the proof and completed without a lookback problem, so the proof vouches for
 * the page it returned. A caller that supplies the object learns both.
 */
export type LatestHistoryVouch = { proof?: HistoryProof | undefined; read?: boolean };

/** The latest-history owner's proof reads, on the client's shared reader. */
export function latestHistoryProofs(client: ProofClient, freshness: CanonicalHistoryFreshness | undefined) {
  const reader = historyProofReaderFor(client);
  return {
    /**
     * The proof for a read that will not be skipped, to record beside it. None
     * while the census or event state says a run is active, since the plugin
     * answers none then, and none after waiting briefly, so a slow method never
     * holds the page.
     */
    beforeRead(sessionKey: string, origin: HistoryReadOrigin): Promise<HistoryProof | undefined> | undefined {
      if (!freshness || freshness.runActive(sessionKey) || !reader.available()) return undefined;
      return reader.read([sessionKey], origin, { waitMs: PROOF_BRIEF_WAIT_MS }).then(found => found.get(sessionKey));
    },
    /**
     * Thread entry and census hydration when only the census clock moved since
     * the last canonical read: an equal proof keeps the retained tail, else the
     * proof vouches for the read that follows. Null when there is nothing to
     * prove against, so the caller reads as usual. The token and the record
     * must not move while the proof is read. A kept tail is recorded for the
     * token seen before the proof was asked, never a later one.
     */
    reuse<T, R>(sessionKey: string, origin: HistoryReadOrigin, tail: () => T | null, keep: (tail: T) => Promise<R>, read: (vouch: LatestHistoryVouch) => Promise<R>): Promise<R> | null {
      const recorded = tail() ? freshness?.provenReuse(sessionKey) : undefined, token = freshness?.token(sessionKey);
      if (!recorded || !token || !reader.available()) return null;
      return reader.read([sessionKey], origin).then(found => {
        const proof = found.get(sessionKey), current = tail(), still = freshness!.provenReuse(sessionKey);
        if (current && still?.proof === recorded.proof && sameHistoryProof(recorded.proof, proof, still.sessionId)) {
          // Later censuses at this same state reuse without asking again.
          freshness!.confirm(sessionKey, token, recorded.proof);
          return keep(current);
        }
        return read({ proof });
      });
    },
  };
}

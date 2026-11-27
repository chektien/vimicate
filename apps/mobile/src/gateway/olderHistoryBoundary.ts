import { BoundedSessionCache } from '../workspace/boundedSessionCache';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { historyBoundary } from './historyTransport';
import type { GatewaySessionGeneration } from './registrySessionIdentity';
import { transcriptPublicationIdentity } from './transcriptIdentityWall';

/** A settled fact about the mounted rows, not a failed request. There is nothing to retry. */
export const EARLIER_HISTORY_NOT_FOUND = 'Earlier messages can’t be loaded. The oldest one here was not found in the Gateway history.';

/** The oldest mounted row a complete scan did not find, and the session that scan read. */
export type MissingBoundary = { identity: string; sessionId: string };

/**
 * Process-local. A relaunch, a new generation or another oldest row may scan
 * again. A scan of any session but the current one settles nothing.
 */
export class MissingHistoryBoundaries {
  private readonly values = new BoundedSessionCache<string>();

  settle(sessionKey: string, generation: GatewaySessionGeneration | null, missing: MissingBoundary | undefined) {
    if (!missing || generation && generation.sessionId !== missing.sessionId.toLowerCase()) return false;
    this.values.store(sessionKey, proof(missing.identity, generation));
    return true;
  }

  holds(sessionKey: string, generation: GatewaySessionGeneration | null, rows: readonly WorkspaceMessage[]) {
    const edge = historyBoundary(rows, sessionKey);
    return Boolean(edge) && this.values.restore(sessionKey) === proof(transcriptPublicationIdentity(edge!), generation);
  }
}

function proof(identity: string, generation: GatewaySessionGeneration | null) {
  return JSON.stringify([identity, generation?.sessionId, generation?.sessionStartedAtMs]);
}

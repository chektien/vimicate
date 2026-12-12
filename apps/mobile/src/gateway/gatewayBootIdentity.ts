import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { commandMessage } from './submissionMessages';

const connectedDetail = 'protocol hello-ok + health';
/** Neutral, because an in-process SIGUSR2 restart keeps the pid. */
export const gatewayRestartedDetail = 'Gateway restarted and reconnected';

/**
 * hello-ok `server.bootId` names one Gateway process. When the same endpoint
 * answers with a different id after the previous connection, that Gateway
 * restarted, and the connected detail says so once. A first connection, a
 * repeated one, another endpoint or a hello without an id says nothing.
 * Only a completed connection replaces the remembered process.
 */
export class GatewayBootIdentity {
  private last: { endpoint: string; bootId: string } | null = null;

  connected(endpoint: string, hello: Record<string, unknown>) {
    const server = hello.server;
    const bootId = typeof server === 'object' && server !== null ? (server as { bootId?: unknown }).bootId : undefined;
    const current = typeof bootId === 'string' && bootId.trim() ? { endpoint, bootId } : null;
    const restarted = Boolean(current && this.last?.endpoint === endpoint && this.last.bootId !== current.bootId);
    this.last = current;
    return restarted ? gatewayRestartedDetail : connectedDetail;
  }
}

/**
 * The status line is overwritten by every later event, so a detected restart
 * also lands once as a command row in the selected thread's transcript. A
 * restart seen while the scene cannot publish, or with no thread selected,
 * stays pending until it can be shown rather than being consumed unseen.
 * Each detected restart keeps its own row, bounded to the latest few, and
 * showing them also restores the status line the hidden scene could not set.
 * Rows shown before the socket is connected (a foreground that needs a fresh
 * connection) owe the status line until that connection lands, because its
 * own hello reports a plain connection to the already restarted Gateway.
 * Pending rows and the owed line belong to the endpoint that restarted. The
 * client keeps its last profile across a disconnect, so once it targets
 * another endpoint (a forget and re-pair) both are dropped, never shown for
 * a Gateway that did not restart or in the new Gateway's thread.
 */
export const maxPendingRestartNotices = 5;

type RestartNoticeClient = { readonly status: string; readonly profileForUpgrade: { readonly endpoint: string } | null };

export class GatewayRestartNotice {
  private pending = 0;
  private owedDetail = false;
  private endpoint: string | undefined;

  constructor(private readonly client: RestartNoticeClient) {}

  observe(detail: string | undefined) {
    this.retarget();
    if (detail === gatewayRestartedDetail) this.pending = Math.min(this.pending + 1, maxPendingRestartNotices);
  }

  show(sessionKey: string, canPublish: boolean, update: (sessionKey: string, action: (current: WorkspaceMessage[]) => WorkspaceMessage[]) => void, setDetail: (detail: string) => void) {
    this.retarget();
    if (!canPublish) return;
    if (this.pending && sessionKey) {
      const rows = Array.from({ length: this.pending }, () => commandMessage(sessionKey, gatewayRestartedDetail));
      this.pending = 0; this.owedDetail = true;
      update(sessionKey, current => [...current, ...rows]);
    }
    if (!this.owedDetail || this.client.status !== 'connected') return;
    this.owedDetail = false; setDetail(gatewayRestartedDetail);
  }

  /** Forget drops every restart owed to the old Gateway before a new selection can publish it. */
  forget() { this.pending = 0; this.owedDetail = false; this.endpoint = undefined; }

  private retarget() {
    const endpoint = this.client.profileForUpgrade?.endpoint;
    if (endpoint === this.endpoint) return;
    this.endpoint = endpoint; this.pending = 0; this.owedDetail = false;
  }
}

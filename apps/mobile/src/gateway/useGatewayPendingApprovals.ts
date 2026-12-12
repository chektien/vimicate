import { useCallback, type SetStateAction } from 'react';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { approvalReconciliationAction, approvalReconciliationCandidates, reconcileApprovalAbsence } from './approvalFinalization';
import { pendingApprovalMessages } from './gatewayEventProjection';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { OpenClawClient } from './OpenClawClient';
import { sessionOwnsDetailPublication } from './sessionPublicationOwnership';
import type { SessionRunRegistry } from './sessionRunRegistry';

type PendingApprovalDependencies = {
  client: OpenClawClient;
  scenePublicationAuthority: { current: HistoryPublicationAuthority };
  selectedRef: { current: string };
  messagesRef: { current: WorkspaceMessage[] };
  runRegistry: { current: SessionRunRegistry };
  persistRuns: () => void;
  publishSelectedRun: (sessionKey?: string) => void;
  updateSessionMessages: (sessionKey: string, action: SetStateAction<WorkspaceMessage[]>) => void;
  setDetail: (detail: string) => void;
};

/**
 * Reads the Gateway's pending exec and plugin approvals for one session and
 * reconciles them with the transcript and run registry. Approvals the list no
 * longer holds resolve only when they were pending as this read began. Every
 * publication rechecks the scene epoch and the selected session after the await.
 */
export function useGatewayPendingApprovals({ client, scenePublicationAuthority, selectedRef, messagesRef, runRegistry, persistRuns, publishSelectedRun, updateSessionMessages, setDetail }: PendingApprovalDependencies) {
  return useCallback(async (sessionKey = selectedRef.current) => {
    if (client.status !== 'connected' || !sessionKey || !scenePublicationAuthority.current.isActive) return;
    const activityRevision = scenePublicationAuthority.current.capture();
    const reconciliationCandidates = [...new Set([...approvalReconciliationCandidates(messagesRef.current, sessionKey), ...runRegistry.current.approvals.pendingIds(sessionKey)])];
    try {
      const [exec, plugin] = await Promise.all([client.listApprovals('exec'), client.listApprovals('plugin')]);
      if (!scenePublicationAuthority.current.owns(activityRevision) || selectedRef.current !== sessionKey) return;
      const pending = [...pendingApprovalMessages(exec, 'exec', sessionKey), ...pendingApprovalMessages(plugin, 'plugin', sessionKey)];
      const reconciliationNow = Date.now();
      // List absence resolves only approvals pending when this read began.
      runRegistry.current.approvals.observe(sessionKey, pending);
      runRegistry.current.approvals.resolveAbsent(sessionKey, reconciliationCandidates, pending.flatMap(row => row.approval ? [row.approval.id] : []));
      publishSelectedRun(sessionKey);
      const candidateIds = new Set(reconciliationCandidates);
      const reconciliation = reconcileApprovalAbsence(messagesRef.current, pending, sessionKey, reconciliationNow, candidateIds);
      updateSessionMessages(sessionKey, approvalReconciliationAction(pending, sessionKey, reconciliationCandidates, reconciliationNow));
      let lifecycleChanged = false;
      for (const runId of reconciliation.expiredRunIds) lifecycleChanged = runRegistry.current.markRunUncertain(sessionKey, runId) || lifecycleChanged;
      if (lifecycleChanged) { persistRuns(); publishSelectedRun(sessionKey); }
    } catch (error) {
      if (scenePublicationAuthority.current.owns(activityRevision) && sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail(error instanceof Error ? error.message : 'pending approvals failed');
    }
    // The refs and setDetail are stable for the workspace's lifetime, as they were inline.
  }, [client, persistRuns, publishSelectedRun, updateSessionMessages]);
}

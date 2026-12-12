import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { incompleteApprovalRunMessage } from './approvalFinalization';
import { completedRunMessage, hasRenderedAssistantFinalForRun, reconcileCompletedRunMessage, reconcileOwnedPendingFinal, removeUnansweredRunLifecycle } from './runCompletionMessage';
import { settleRunToolMessages } from './runToolSettlement';

/** Caller samples registry ownership inside its React publication updater. */
export function reconcileVisibleRunCompletion(current: WorkspaceMessage[], sessionKey: string, runId: string,
  state: { incomplete: boolean; awaitingFinal: boolean; ownsRun: boolean; elapsedMs: number }) {
  const settled = settleRunToolMessages(current, sessionKey, runId, 'completed');
  if (state.incomplete) return reconcileCompletedRunMessage(settled, incompleteApprovalRunMessage(sessionKey, runId, state.elapsedMs));
  if (!hasRenderedAssistantFinalForRun(settled, runId)) return state.awaitingFinal
    ? reconcileOwnedPendingFinal(settled, sessionKey, runId, state.ownsRun)
    : removeUnansweredRunLifecycle(settled, sessionKey, runId);
  return reconcileCompletedRunMessage(settled, completedRunMessage(sessionKey, runId, state.elapsedMs));
}

/** A live lifecycle terminal's settlement, run in the publication updater after
 * the projected end is upserted. Every footer it writes over that end is built
 * by `runFooterFromEnd`, so the end's proof fields survive publication. The
 * caller samples registry ownership and elapsed time inside the updater. */
export function reconcileLiveRunTerminal(current: WorkspaceMessage[], sessionKey: string, runId: string,
  state: { phase: 'completed' | 'failed'; incomplete: boolean; unanswered: boolean; ownsRun: boolean; elapsedMs: number }) {
  const settled = settleRunToolMessages(current, sessionKey, runId, state.phase);
  if (state.incomplete) return reconcileCompletedRunMessage(settled, incompleteApprovalRunMessage(sessionKey, runId, state.elapsedMs));
  if (state.phase !== 'completed') return settled;
  if (!hasRenderedAssistantFinalForRun(settled, runId)) return state.unanswered
    ? removeUnansweredRunLifecycle(settled, sessionKey, runId)
    : reconcileOwnedPendingFinal(settled, sessionKey, runId, state.ownsRun);
  return reconcileCompletedRunMessage(settled, completedRunMessage(sessionKey, runId, state.elapsedMs));
}

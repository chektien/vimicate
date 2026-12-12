import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { reconcileApprovalAbsence } from './approvalFinalization';

export function reconcilePendingApprovalMessages(current: WorkspaceMessage[], pending: WorkspaceMessage[], sessionKey: string) {
  return reconcileApprovalAbsence(current, pending, sessionKey).messages;
}

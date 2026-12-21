import type { WorkspaceProject } from './workspaceTypes';

// Fixed project schema only, never recursive workspace/payload comparison.
// Record completeness makes a new scalar field a compile-time policy decision.
const scalarFields: Record<keyof Omit<WorkspaceProject, 'pendingQuestions' | 'questionDelivery'>, true> = {
  id: true, sessionKey: true, name: true, path: true, branch: true,
  starred: true, threadCount: true, state: true, runPhase: true, group: true,
  updatedAt: true, kind: true, parentSessionKey: true, rootSessionKey: true,
  projectName: true, unread: true, markedUnreadAt: true, modelProvider: true,
  model: true, agentRuntime: true, thinkingLevel: true, fastMode: true,
  totalTokens: true, contextTokens: true, estimatedCostUsd: true,
  sessionId: true, sessionStartedAtMs: true, backendLabel: true,
  workspaceHost: true, waitingForBackgroundProcess: true,
};
const keys = Object.keys(scalarFields) as (keyof typeof scalarFields)[];

/** One ordered scan of the already projected census, with no serialization. */
export function sameProjectPublication(left: readonly WorkspaceProject[], right: readonly WorkspaceProject[]) {
  return left === right || (left.length === right.length && left.every((project, index) => sameProject(project, right[index]!)));
}

/** A census projects every row afresh. Keep each equal project, so one changed row renders one card. */
export function retainEqualProjects(previous: WorkspaceProject[], next: WorkspaceProject[]): WorkspaceProject[] {
  if (sameProjectPublication(previous, next)) return previous;
  const byID = new Map(previous.map(project => [project.id, project]));
  return next.map(project => {
    const retained = byID.get(project.id);
    return retained && sameProject(retained, project) ? retained : project;
  });
}

function sameProject(left: WorkspaceProject, right: WorkspaceProject) {
  return left === right || (keys.every(key => left[key] === right[key])
    && sameDelivery(left.questionDelivery?.own, right.questionDelivery?.own)
    && sameDelivery(left.questionDelivery?.total, right.questionDelivery?.total)
    && sameDelivery(left.questionDelivery?.threads, right.questionDelivery?.threads)
    && left.pendingQuestions?.own === right.pendingQuestions?.own
    && left.pendingQuestions?.total === right.pendingQuestions?.total
    && left.pendingQuestions?.threads === right.pendingQuestions?.threads);
}

type DeliveryCounts = NonNullable<WorkspaceProject['questionDelivery']>['own'];
function sameDelivery(left: DeliveryCounts | undefined, right: DeliveryCounts | undefined) {
  return left?.sending === right?.sending && left?.unconfirmed === right?.unconfirmed && left?.failed === right?.failed;
}

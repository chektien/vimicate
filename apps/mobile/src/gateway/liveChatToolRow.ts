import { semanticWorkspaceRole, type WorkspaceMessage } from '../workspace/workspaceTypes';
import { gatewayContentText } from '../workspace/historyMessageProjection';
import { toolActivityFromContent, toolRowText, toolSkillEvidence, type ToolActivity } from '../tooling/toolActivity';
import { progressDeltaToolActivity } from './progressToolDelta';

/**
 * The tool row a live `chat` frame carries. `undefined` means the frame is
 * assistant text. `null` means it carries tool content without a recoverable
 * activity and publishes nothing. A frame carries a tool either as structured
 * tool content or as a runtime tool summary that the Gateway published as a
 * progress delta (`progressToolDelta.ts`).
 */
export function liveChatToolRow(payload: Record<string, unknown>, content: unknown, runId: string): WorkspaceMessage | null | undefined {
  const state = typeof payload.state === 'string' ? payload.state : '';
  if (semanticWorkspaceRole('assistant', content) === 'tool') {
    const activity = toolActivityFromContent(content, gatewayContentText(content));
    if (!activity) return null;
    const failed = state === 'error' || activity.status === 'failed';
    return toolRow(runId, activity.callId || String(payload.seq ?? 'tool'), failed ? { ...activity, status: 'failed' } : activity,
      failed ? 'error' : state === 'delta' ? 'streaming' : 'complete');
  }
  const progress = progressDeltaToolActivity(payload);
  if (!progress) return undefined;
  return toolRow(runId, progress.callId, progress, progress.status === 'failed' ? 'error' : progress.status === 'ok' ? 'complete' : 'streaming');
}

function toolRow(runId: string, callId: string, activity: ToolActivity, state: 'streaming' | 'complete' | 'error'): WorkspaceMessage {
  return {
    id: `live-tool-${runId}-${callId}`,
    role: 'tool',
    text: toolRowText(activity),
    state,
    runId,
    tool: { name: activity.name, summary: activity.summary, ...toolSkillEvidence(activity) },
  };
}

import { semanticWorkspaceRole, type WorkspaceMessage } from '../workspace/workspaceTypes';
import { gatewayContentText } from '../workspace/historyMessageProjection';
import { conciseToolSummary, toolActivityFromContent, toolRowText, toolSkillEvidence, type ToolActivity } from '../tooling/toolActivity';
import { progressDeltaToolActivity, progressSnapshotText, UNREAD_TOOL_PROGRESS } from './progressToolDelta';
import { isAcpRuntime } from '../workspace/acpSessionIdentity';

const UNREAD_PROGRESS_ID = 'acp-progress';
const MAX_UNREAD_DETAIL = 4_000;

/**
 * The tool row a live `chat` frame carries. `undefined` means the frame is
 * assistant text. `null` means it carries tool content without a recoverable
 * activity and publishes nothing. A frame carries a tool either as structured
 * tool content or as a runtime tool summary that the Gateway published as a
 * progress delta (`progressToolDelta.ts`).
 */
export function liveChatToolRow(payload: Record<string, unknown>, content: unknown, runId: string, agentRuntime = ''): WorkspaceMessage | null | undefined {
  const state = typeof payload.state === 'string' ? payload.state : '';
  if (semanticWorkspaceRole('assistant', content) === 'tool') {
    const activity = toolActivityFromContent(content, gatewayContentText(content));
    if (!activity) return null;
    const failed = state === 'error' || activity.status === 'failed';
    return toolRow(runId, activity.callId || String(payload.seq ?? 'tool'), failed ? { ...activity, status: 'failed' } : activity,
      failed ? 'error' : state === 'delta' ? 'streaming' : 'complete');
  }
  const progress = progressDeltaToolActivity(payload);
  if (!progress) {
    // The same snapshot shape also carries the queue notice and a slash
    // command's reply block, so an unread snapshot is shown as tool output only
    // on an ACP session and only once the accumulator has seen this run show an
    // answer or a parsed tool (`UNREAD_TOOL_PROGRESS`). It then becomes one
    // folded tool row per run, never answer text. Everything else stays text.
    const text = progressSnapshotText(payload);
    if (text === null || payload[UNREAD_TOOL_PROGRESS] !== true || !isAcpRuntime(agentRuntime)) return undefined;
    const body = text.replace(/^\s*\n/, '');
    const first = body.split('\n').find(line => line.trim()) ?? 'progress';
    const detail = body.length > MAX_UNREAD_DETAIL ? `${body.slice(0, MAX_UNREAD_DETAIL - 2)}\n…` : body;
    return toolRow(runId, UNREAD_PROGRESS_ID, {
      kind: 'call', name: 'tool', callId: UNREAD_PROGRESS_ID, status: 'running',
      summary: conciseToolSummary({ name: 'tool', phase: 'start', argumentsValue: { command: first } }),
      detail,
    }, 'streaming');
  }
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

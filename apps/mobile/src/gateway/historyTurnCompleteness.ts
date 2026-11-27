import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/** A bounded older-page read is justified only by concrete shared run identity. */
export function runMissingCanonicalPrompt(messages: WorkspaceMessage[]) {
  const seenUserRuns = new Set<string>();
  for (const message of messages) {
    // A prompt the Gateway saved for a run may carry only its submission key.
    if (message.role === 'user') for (const run of [message.runId, promptSubmissionRun(message)]) if (run) seenUserRuns.add(run);
    if (message.role === 'assistant' && message.runId && !seenUserRuns.has(message.runId)) return message.runId;
  }
  return '';
}

export function historyPageCompletesRun(messages: WorkspaceMessage[], runId: string) {
  return Boolean(runId && messages.some((message) => message.role === 'user' && (message.runId === runId || promptSubmissionRun(message) === runId)));
}

function promptSubmissionRun(message: WorkspaceMessage) {
  return message.idempotencyKey?.endsWith(':user') ? message.idempotencyKey.slice(0, -':user'.length) : '';
}

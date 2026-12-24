import { messagesFromPayload } from '../workspace/historyMessageProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const converted = new WeakMap<Record<string, unknown>, { workspacePath: string; messages: WorkspaceMessage[] }>();

/** The early preview and the history load both convert the newest page. A
 * received page never changes, and of the retained rows only one that asks a
 * question can change the result, so other pages are converted once. */
export function newestPageMessages(payload: Record<string, unknown>, workspacePath: string, retained: WorkspaceMessage[]) {
  if (retained.some(row => row.asyncQuestion)) return messagesFromPayload(payload, workspacePath, retained);
  const known = converted.get(payload);
  if (known?.workspacePath === workspacePath) return known.messages;
  const messages = messagesFromPayload(payload, workspacePath);
  converted.set(payload, { workspacePath, messages });
  return messages;
}

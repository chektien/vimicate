import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/**
 * The saved results that settle a live tool row. Codex history names the call
 * in its record key. Other history names it on the result part, and a call id
 * alone is not ownership there: the saved row must name the same run, or be a
 * Claude CLI native record, whose call ids are unique to one call. Rows of
 * different known generations never settle each other.
 */
export function savedToolResultIndex(history: WorkspaceMessage[]) {
  const keyed = new Set<string>();
  const named = new Map<string, WorkspaceMessage[]>();
  for (const row of history) {
    if (row.role !== 'tool') continue;
    const key = row.idempotencyKey?.match(/:tool:(.+):result$/i)?.[1];
    if (key) keyed.add(key);
    if (row.tool?.resultOf) named.set(row.tool.resultOf, [...(named.get(row.tool.resultOf) ?? []), row]);
  }
  return { settles(live: WorkspaceMessage) {
    if (live.role !== 'tool' || live.source !== 'live' || !live.runId) return false;
    const prefix = `live-tool-${live.runId}-`;
    const call = live.id.startsWith(prefix) ? live.id.slice(prefix.length) : '';
    if (!call) return false;
    return keyed.has(call) || (named.get(call) ?? []).some(saved =>
      (saved.runId ? saved.runId === live.runId : saved.cliProvenance?.kind === 'claude-native')
      && !(saved.transcriptSessionId && live.transcriptSessionId && saved.transcriptSessionId !== live.transcriptSessionId));
  } };
}

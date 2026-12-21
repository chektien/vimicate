import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/** A native narration record names the exact live transport ID it replaces.
 * Bridge that explicit alias before shared hydration has supplied metadata;
 * never infer item identity from equal prose or parse an ambiguous run/item ID. */
export function identifyCanonicalNarrationAliases(messages: WorkspaceMessage[]) {
  const owners = new Map<string, WorkspaceMessage | null>();
  for (const row of messages) {
    if (row.role !== 'narration' || row.source !== 'history' || !row.sessionKey
      || !row.runId || !row.transcriptSessionId || !row.narrationItemId) continue;
    const key = `${row.sessionKey}\0live-item-${row.runId}-${row.narrationItemId}`;
    const previous = owners.get(key);
    if (previous === null) continue;
    owners.set(key, previous && (previous.transcriptSessionId !== row.transcriptSessionId
      || previous.runId !== row.runId || previous.narrationItemId !== row.narrationItemId) ? null : row);
  }
  let changed = false;
  const identified = messages.map(row => {
    if (row.role !== 'narration' || !row.sessionKey || !row.runId) return row;
    const owner = owners.get(`${row.sessionKey}\0${row.id}`);
    if (!owner || !owner.transcriptSessionId || !owner.narrationItemId || owner.runId !== row.runId
      || row.transcriptSessionId && row.transcriptSessionId !== owner.transcriptSessionId
      || row.narrationItemId && row.narrationItemId !== owner.narrationItemId
      || row.transcriptSessionId === owner.transcriptSessionId && row.narrationItemId === owner.narrationItemId) return row;
    changed = true;
    return { ...row, transcriptSessionId: owner.transcriptSessionId, narrationItemId: owner.narrationItemId };
  });
  return changed ? identified : messages;
}

/** Unique row IDs rule out same-ID enrichment and conflicts. Complete
 * narration already has both coordinates that a live alias could supply.
 * For partial rows, ask the canonical owner rather than guessing from an ID.
 * Publication identities also cover questions and submission receipts. */
export function distinctTranscriptRows(messages: WorkspaceMessage[], publicationKey: (row: WorkspaceMessage) => string) {
  const ids = new Set<string>();
  const keys = new Set<string>();
  let checkAliases = false;
  for (const row of messages) {
    if (ids.has(row.id)) return false;
    ids.add(row.id);
    if (row.role === 'narration' && (!row.transcriptSessionId || !row.narrationItemId)) checkAliases = true;
    const key = publicationKey(row);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return !checkAliases || identifyCanonicalNarrationAliases(messages) === messages;
}

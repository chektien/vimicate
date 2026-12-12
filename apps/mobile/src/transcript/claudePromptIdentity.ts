import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { CACHED_PREVIEW_NOTICE } from '../gateway/sealedRunRetirement';

/** OpenClaw's imported-history merger matches a Claude CLI prompt to its
 * canonical prompt within five minutes of the canonical timestamp. */
const IMPORT_MATCH_WINDOW_MS = 300_000;
/** A Claude CLI clock may stamp a step just before the host record time. */
const CLI_CLOCK_SKEW_MS = 2_000;

/** A Claude CLI prompt import and its canonical prompt are one submission
 * only with explicit proof. Either OpenClaw's merger enriched the canonical
 * prompt with the native CLI session/external ID, or the import can belong
 * only to the run of one owner prompt (keyed `<run>:user`). That needs no
 * disagreeing run or CLI session tag, an import time from the owner prompt's
 * host record time (when its run took it, possibly long after a queued
 * acceptance) to five minutes after it, no later owner prompt recorded and no
 * reply of any run between them, and one claim on each side. Uniqueness on a
 * loaded page alone is not proof, and neither is text near a clock or a
 * truncated cache preview. Missing evidence leaves both rows visible, since a
 * visible duplicate is better than a hidden or reordered prompt.
 * This is display-only: retain both source rows in history/cache so a partial
 * canonical refresh cannot erase the native slot before its answer. */
export function reconcileClaudePromptIdentities(messages: WorkspaceMessage[]) {
  const owners = new Map<WorkspaceMessage, WorkspaceMessage>();
  const pair = (alias: WorkspaceMessage, canonical: WorkspaceMessage) => {
    if (alias.text !== canonical.text || [alias, canonical].some(row => row.attachments?.length || row.recovery
      || row.state === 'streaming' || row.state === 'error')
      || alias.runId && canonical.runId && alias.runId !== canonical.runId) return;
    owners.set(alias, canonical); owners.set(canonical, canonical);
  };
  const groups = new Map<string, WorkspaceMessage[]>();
  for (const row of messages) {
    const native = row.cliProvenance;
    if (!promptInScope(row) || native?.kind !== 'claude-native') continue;
    const key = JSON.stringify([row.sessionKey, row.transcriptSessionId, native.sessionId, native.externalId]);
    const group = groups.get(key) ?? [];
    group.push(row); groups.set(key, group);
  }
  for (const group of groups.values()) {
    // More than two claims is ambiguous, even if a third copy has bad content.
    if (group.length !== 2) continue;
    const alias = group.find(unlinkedImport);
    const canonical = group.find(row => row !== alias && canonicalPrompt(row));
    if (alias && canonical) pair(alias, canonical);
  }
  const recorded = messages.filter(row => promptInScope(row) && !row.cliProvenance && canonicalPrompt(row)
    && row.inputRecordedAtMs !== undefined && !owners.has(row));
  const imports = messages.filter(row => promptInScope(row) && unlinkedImport(row) && !owners.has(row));
  // Any owner prompt or import the clock and text allow is a rival claim,
  // even one the stricter run evidence then excludes.
  for (const alias of imports) {
    const [canonical, ...others] = recorded.filter(row => recordedClaim(alias, row));
    if (canonical && !others.length && imports.filter(row => recordedClaim(row, canonical)).length === 1
      && sameRun(messages, alias, canonical)) pair(alias, canonical);
  }
  if (!owners.size) return messages;
  const emitted = new Set<WorkspaceMessage>();
  return messages.flatMap(row => {
    const owner = owners.get(row);
    if (!owner) return [row];
    if (emitted.has(owner)) return [];
    emitted.add(owner);
    // Preserve the first already-published prompt slot; the canonical copy
    // owns metadata. Do not move it after native answers from the older page.
    return [owner];
  });
}

function promptInScope(row: WorkspaceMessage) {
  return row.role === 'user' && row.source === 'history' && Boolean(row.sessionKey) && Boolean(row.transcriptSessionId);
}

function unlinkedImport(row: WorkspaceMessage) {
  return row.cliProvenance?.kind === 'claude-native' && row.id === row.cliProvenance.externalId
    && !row.displayPosition && !row.idempotencyKey;
}

function canonicalPrompt(row: WorkspaceMessage) {
  return Boolean(row.displayPosition && row.idempotencyKey?.endsWith(':user'));
}

/** The import must not precede the owner prompt's host record time. The run
 * records its CLI copy only after taking the prompt, and live Claude threads
 * (5 Dec 2026) showed the import landing seconds after the record time, never
 * before it. An earlier copy is therefore unproven and fails open as two rows. */
function recordedClaim(alias: WorkspaceMessage, canonical: WorkspaceMessage) {
  const at = milliseconds(alias.timestamp), recorded = canonical.inputRecordedAtMs!;
  return alias.sessionKey === canonical.sessionKey && alias.transcriptSessionId === canonical.transcriptSessionId
    && alias.text === canonical.text && at !== null && at >= recorded && at - recorded <= IMPORT_MATCH_WINDOW_MS;
}

/** The import can belong to the owner prompt's run, and to no other. */
function sameRun(messages: WorkspaceMessage[], alias: WorkspaceMessage, canonical: WorkspaceMessage) {
  const at = milliseconds(alias.timestamp)!, recorded = canonical.inputRecordedAtMs!;
  const run = canonical.idempotencyKey!.slice(0, -':user'.length);
  const scope = (row: WorkspaceMessage) => row.source === 'history'
    && row.sessionKey === canonical.sessionKey && row.transcriptSessionId === canonical.transcriptSessionId;
  if ([alias, canonical].some(row => row.text.endsWith(CACHED_PREVIEW_NOTICE))
    || [canonical.runId, alias.runId, alias.inputReceiptRunId].some(tag => tag && tag !== run)) return false;
  // Positive, independent evidence: another row of the owner's run on this
  // page (its linked aggregate or a tagged native step) names exactly the
  // import's CLI session, or the run's unlinked aggregate repeats exactly the
  // text steps that one CLI session recorded in the turn. The import never
  // vouches for itself, and a run with no or conflicting session evidence
  // leaves both rows visible.
  const sessions = new Set(messages.flatMap(row => row !== alias && scope(row) && rowRun(row) === run
    && row.cliProvenance?.kind === 'claude-native' ? [row.cliProvenance.sessionId] : []));
  for (const session of aggregateSessions(messages, alias, run, recorded, scope)) sessions.add(session);
  if (alias.cliProvenance?.kind !== 'claude-native' || sessions.size !== 1 || !sessions.has(alias.cliProvenance.sessionId)) return false;
  return !messages.some(row => {
    if (row === canonical || row === alias || !scope(row)) return false;
    const time = row.role === 'user' ? row.inputRecordedAtMs ?? milliseconds(row.timestamp) : milliseconds(row.timestamp);
    // A later owner prompt was recorded first, so this turn was superseded.
    if (row.role === 'user' && row.displayPosition) {
      const later = row.displayPosition.source === canonical.displayPosition!.source
        ? row.displayPosition.rawSeq > canonical.displayPosition!.rawSeq : time !== null && time > recorded;
      return later && (time === null || time <= at);
    }
    // Any reply in between, from this run or another, tagged or not. A run's
    // prompt import cannot follow its own reply, and another run's reply
    // means the import belongs to a later turn.
    return (row.role === 'assistant' || row.role === 'narration' || row.role === 'tool')
      && time !== null && time >= recorded && time <= at;
  });
}

/** Shortest aggregate text, in non-whitespace characters, that may prove a CLI
 * session. A short acknowledgment such as `ok` or `Done.` recurs across turns,
 * so a stray step from the previous turn could match it. A character floor is
 * used rather than a step count because it bounds the text itself, while two
 * `ok` steps are no more distinctive than one. The live plain aggregate of a
 * one-step, one-answer turn clears it. */
const MIN_PROOF_TEXT_CHARS = 40;

/** CLI sessions whose text steps, from the record time (less the CLI clock
 * skew) to the run's unlinked aggregate, join to exactly the aggregate text.
 * A step tagged with any other run is never evidence for this run, and an
 * aggregate too short to be distinctive proves nothing (fail open). */
function aggregateSessions(messages: WorkspaceMessage[], alias: WorkspaceMessage, run: string, recorded: number,
  scope: (row: WorkspaceMessage) => boolean) {
  const proven: string[] = [];
  for (const aggregate of messages) {
    const end = milliseconds(aggregate.timestamp);
    if (aggregate.cliProvenance?.kind !== 'claude-aggregate' || aggregate.cliProvenance.runId !== run
      || aggregate.role !== 'assistant' || !scope(aggregate) || end === null || end < recorded
      || aggregate.text.endsWith(CACHED_PREVIEW_NOTICE)
      || Array.from(aggregate.text.replace(/\s/g, '')).length < MIN_PROOF_TEXT_CHARS) continue;
    const groups = new Map<string, WorkspaceMessage[]>();
    for (const row of messages) {
      const native = row.cliProvenance, time = milliseconds(row.timestamp);
      const tag = rowRun(row);
      if (row === alias || native?.kind !== 'claude-native' || !scope(row) || row.displayPosition || (tag && tag !== run)
        || (row.role !== 'assistant' && row.role !== 'narration') || !row.text.trim()
        || time === null || time < recorded - CLI_CLOCK_SKEW_MS || time > end) continue;
      groups.set(native.sessionId, [...groups.get(native.sessionId) ?? [], row]);
    }
    for (const [session, rows] of groups) {
      const parts = rows.sort((a, b) => milliseconds(a.timestamp)! - milliseconds(b.timestamp)!).map(row => row.text);
      if (parts.every(part => !part.endsWith(CACHED_PREVIEW_NOTICE))
        && ['\n', '\n\n'].some(joiner => parts.join(joiner) === aggregate.text)) proven.push(session);
    }
  }
  return proven;
}

function rowRun(row: WorkspaceMessage) {
  return row.runId || (row.cliProvenance?.kind === 'claude-aggregate' ? row.cliProvenance.runId : row.deliveryProvenance?.runId) || '';
}

function milliseconds(value: string | undefined) {
  if (!value) return null;
  const parsed = Number.isFinite(Number(value)) ? Number(value) : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

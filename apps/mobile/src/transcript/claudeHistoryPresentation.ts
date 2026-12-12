import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { reconcileClaudePromptIdentities } from './claudePromptIdentity';
import { CACHED_PREVIEW_NOTICE } from '../gateway/sealedRunRetirement';
import { plainDelivery, postSendNativeRecap, timestamp, unresultedPostSendRecap } from './claudePostSendRecap';

/** A Claude CLI clock may stamp a step just before the host record time. */
const CLI_CLOCK_SKEW_MS = 2_000;

/** Claude's native transcript splits one CLI delivery around tool calls. A
 * provider switch exposes its SQLite aggregate instead. Keep the native steps
 * at the aggregate's canonical turn slot, without rewriting stored history or
 * inventing native rawSeq/run authority for those steps. */
export function projectClaudeHistoryDeliveries(messages: WorkspaceMessage[]) {
  // Turn bounds come from the stored rows, before folding hides any of them.
  const stored = reconcileClaudePromptIdentities(messages);
  messages = projectMessageToolResults(stored);
  const matches: Array<{ aggregate: WorkspaceMessage; members: WorkspaceMessage[]; promptAliases: WorkspaceMessage[]; footers: WorkspaceMessage[]; promptless: boolean }> = [];
  for (const aggregate of messages) {
    const provenance = aggregate.cliProvenance;
    if (provenance?.kind !== 'claude-aggregate' || aggregate.role !== 'assistant'
      || aggregate.source !== 'history' || !aggregate.sessionKey || !aggregate.transcriptSessionId
      || !aggregate.displayPosition || aggregate.attachments?.length || aggregate.recovery
      || aggregate.idempotencyKey !== `cli-assistant:${provenance.runId}`
      || aggregate.state === 'streaming' || aggregate.state === 'error') continue;
    const scope = (row: WorkspaceMessage) => row.source === 'history'
      && row.sessionKey === aggregate.sessionKey && row.transcriptSessionId === aggregate.transcriptSessionId;
    const prompts = messages.filter(row => scope(row) && row.role === 'user'
      && row.idempotencyKey === `${provenance.runId}:user`
      && row.displayPosition?.source === aggregate.displayPosition!.source
      && row.displayPosition.rawSeq < aggregate.displayPosition!.rawSeq);
    if (prompts.length > 1) continue;
    const prompt = prompts[0];
    const turn = turnStart(stored, aggregate, prompt, scope);
    const end = timestamp(aggregate);
    if (!turn || end === null || end < turn.after || prompt && end - (turn.taken ?? turn.after) > 300_000) continue;
    const { after: start } = turn;

    const groups = new Map<string, WorkspaceMessage[]>();
    for (const row of messages) {
      const native = row.cliProvenance;
      const time = timestamp(row);
      if (native?.kind !== 'claude-native' || !scope(row) || row.displayPosition
        || time === null || time < start || prompt === undefined && time === start || time > end) continue;
      const group = groups.get(native.sessionId) ?? [];
      group.push(row); groups.set(native.sessionId, group);
    }
    const candidates = [...groups.values()].flatMap(group => {
      // Once the prompt carries a record time, the identity owner has judged
      // every same-text import already, so a remaining user row stays visible.
      const promptAliases = prompt && prompt.inputRecordedAtMs === undefined
        ? group.filter(row => nativePromptAlias(row, prompt, provenance.runId)) : [];
      if (promptAliases.length > 1) return [];
      const members = group.filter(row => row.role === 'assistant' || row.role === 'narration' || row.role === 'tool');
      if (members.length + promptAliases.length !== group.length) return [];
      if (members.some(row => row.attachments?.length
        || row.recovery || row.state === 'streaming' || row.state === 'error'
        || row.runId && row.runId !== provenance.runId
        || row.cliProvenance?.kind !== 'claude-native'
        || row.id !== row.cliProvenance.externalId && !row.id.startsWith(`${row.cliProvenance.externalId}#tool-`))) return [];
      members.sort((a, b) => timestamp(a)! - timestamp(b)!);
      const parts = members.filter(row => (row.role === 'assistant' || row.role === 'narration') && row.text.trim());
      if (parts.length < (prompt ? 2 : 1) || new Set(parts.map(row => row.cliProvenance?.kind === 'claude-native'
        ? row.cliProvenance.externalId : '')).size !== parts.length) return [];
      // A prompt-less aggregate can only repeat commentary. Positive evidence
      // from each text step's own record: Claude stopped it for a tool call.
      // A reply that ended its turn (end_turn, max_tokens) never qualifies.
      if (!prompt && (members.some(row => row.cliEndTurn) || parts.some(part => part.cliToolUse !== true))) return [];
      // Any turn fence after the first member, positioned or not, by time or
      // by order (a compaction boundary, a prompt, or a completion footer),
      // or a failure notice, means the members span more than one turn.
      if (!prompt && crossesTurnFence(messages, members, aggregate)) return [];
      // A cache preview cut off at its size limit is not exact text.
      if ([aggregate, ...parts].some(row => row.text.endsWith(CACHED_PREVIEW_NOTICE))) return [];
      // Exact text is a consistency check *after* source, generation, native
      // identities and the aggregate's turn bound are proven.
      // No similarity, generic text-only or cross-turn deduplication.
      if (!['\n', '\n\n'].some(joiner => parts.map(row => row.text).join(joiner) === aggregate.text)) return [];
      return [{ members, promptAliases }];
    });
    if (candidates.length !== 1) continue;
    const footers = messages.filter(row => row.role === 'run' && row.sessionKey === aggregate.sessionKey
      && (!row.transcriptSessionId || row.transcriptSessionId === aggregate.transcriptSessionId)
      && row.state === 'complete' && (row.runId === provenance.runId || row.id === `history-run-${aggregate.id}`));
    // A prompt-less turn leaves its footer where it is, so a surviving live
    // final is never preceded by a footer that moved to the promoted step.
    matches.push({ aggregate, ...candidates[0]!, footers: prompt ? footers : [], promptless: !prompt });
  }
  if (!matches.length) return messages;
  const uses = new Map<WorkspaceMessage, number>();
  for (const match of matches) for (const row of [...match.members, ...match.promptAliases]) uses.set(row, (uses.get(row) ?? 0) + 1);
  const accepted = matches.filter(match => [...match.members, ...match.promptAliases].every(row => uses.get(row) === 1));
  if (!accepted.length) return messages;
  const replacements = new Map(accepted.map(match => [match.aggregate, match]));
  const moved = new Set(accepted.flatMap(match => [...match.members, ...match.promptAliases, ...match.footers]));
  return messages.flatMap(row => {
    const match = replacements.get(row);
    if (match) {
      const footer = match.footers.find(candidate => candidate.id === `history-run-${row.id}`) ?? match.footers.at(-1);
      return [...finalPresentation(match), ...(footer ? [footer] : [])];
    }
    return moved.has(row) ? [] : [row];
  });
}

/** A completed message-tool send can also be persisted as the CLI's final
 * visible result. Retain the delivered row at its original slot and hide only
 * that result's unique alias. Keep all stored rows, native steps and footers.
 * Exact prose is a consistency check after typed run/generation/source proof.
 * The same proof also identifies Claude's own post-send end_turn text, which
 * is presented as narration rather than a second reply (never hidden). A
 * delivered final send may leave no result row; see `unresultedPostSendRecap`. */
function projectMessageToolResults(messages: WorkspaceMessage[]) {
  const groups = new Map<string, { mirrors: WorkspaceMessage[]; results: WorkspaceMessage[] }>();
  for (const row of messages) {
    const delivery = row.deliveryProvenance;
    if (!delivery || row.role !== 'assistant' || row.source !== 'history'
      || !row.sessionKey || !row.transcriptSessionId || !row.displayPosition
      || row.runId !== delivery.runId) continue;
    const key = JSON.stringify([row.sessionKey, row.transcriptSessionId, row.displayPosition.source, delivery.runId]);
    let group = groups.get(key);
    if (!group) { group = { mirrors: [], results: [] }; groups.set(key, group); }
    (delivery.kind === 'message-tool' ? group.mirrors : group.results).push(row);
  }
  const replacements = new Map<WorkspaceMessage, WorkspaceMessage[]>();
  const moved = new Set<WorkspaceMessage>();
  const narrated = new Map<WorkspaceMessage, WorkspaceMessage>();
  for (const { mirrors, results } of groups.values()) {
    // Without any result row, only an independently closed turn qualifies.
    const unresulted = results.length ? undefined : unresultedPostSendRecap(messages, mirrors);
    if (unresulted) narrated.set(unresulted, { ...unresulted, role: 'narration' });
    if (results.length !== 1) continue;
    const result = results[0]!;
    const matching = mirrors.filter(row => row.text === result.text);
    if (matching.length !== 1) continue;
    const mirror = matching[0]!;
    // The CLI result saves only the delivered text. The sent media stays on
    // the retained mirror, so hiding the text-only alias loses nothing.
    if (!plainDelivery(result) || !plainDelivery(mirror, true)
      || mirror.displayPosition!.rawSeq >= result.displayPosition!.rawSeq
      || !mirror.idempotencyKey?.startsWith(`${mirror.runId}:message-tool:`)) continue;
    // Run-detail placement can anchor an already witnessed footer to the
    // first same-run assistant, which is the mirror. The terminal result owns
    // its final slot even when its repeated prose is hidden. Move that one
    // existing footer there, never create completion from delivery evidence.
    const footers = messages.filter(row => row.role === 'run' && row.state === 'complete'
      && row.sessionKey === result.sessionKey && row.runId === result.runId
      && (!row.transcriptSessionId || row.transcriptSessionId === result.transcriptSessionId)
      && (row.id === `live-run-${result.runId}` || row.id === `history-run-${result.id}`));
    const footer = footers.length === 1 && messages.indexOf(footers[0]!) < messages.indexOf(result) ? footers[0] : undefined;
    if (footer) moved.add(footer);
    replacements.set(result, footer ? [footer] : []);
    const recap = plainDelivery(mirror) ? postSendNativeRecap(messages, mirror, result) : undefined;
    if (recap) narrated.set(recap, { ...recap, role: 'narration' });
  }
  return replacements.size || narrated.size ? messages.flatMap(row => replacements.get(row) ?? (moved.has(row) ? [] : [narrated.get(row) ?? row])) : messages;
}

/** A prompted turn starts at its run-bound prompt, with no other prompt or
 * boundary before the aggregate. A queued prompt's run took it at its host
 * record time, so the turn starts there less a CLI clock skew and its
 * five-minute bound runs from there. A turn a background task woke has no
 * prompt, so it starts after the nearest earlier positioned row of the same
 * source, which must not be an unmatched prompt. A page that starts inside the
 * turn has no earlier row and keeps its aggregate. */
function turnStart(messages: WorkspaceMessage[], aggregate: WorkspaceMessage, prompt: WorkspaceMessage | undefined, scope: (row: WorkspaceMessage) => boolean) {
  const source = aggregate.displayPosition!.source, at = aggregate.displayPosition!.rawSeq;
  const earlier = messages.filter(row => scope(row) && row.displayPosition?.source === source && row.displayPosition.rawSeq < at);
  if (prompt) {
    const after = timestamp(prompt);
    if (after === null || earlier.some(row => (row.role === 'user' || row.role === 'boundary') && row !== prompt
      && row.displayPosition!.rawSeq > prompt.displayPosition!.rawSeq)) return null;
    const taken = Math.max(after, prompt.inputRecordedAtMs ?? after);
    return { after: Math.max(after, taken - CLI_CLOCK_SKEW_MS), taken };
  }
  const previous = earlier.reduce<WorkspaceMessage | undefined>((best, row) => !best || row.displayPosition!.rawSeq > best.displayPosition!.rawSeq ? row : best, undefined);
  // Without an earlier row the page starts inside the turn, so commentary of
  // an earlier turn could satisfy the join. Keep the aggregate.
  if (!previous) return null;
  if (previous.role === 'user') return null;
  const after = timestamp(previous);
  return after === null ? null : { after };
}

function crossesTurnFence(messages: WorkspaceMessage[], members: WorkspaceMessage[], aggregate: WorkspaceMessage) {
  const first = timestamp(members[0]!)!, end = timestamp(aggregate)!;
  const from = Math.min(...members.map(row => messages.indexOf(row)).filter(index => index >= 0)), to = messages.indexOf(aggregate);
  const own = new Set(members);
  // Any other reply in between (another session's, or a saved final) also ends a turn.
  return messages.some((row, index) => (row.role === 'user' || row.role === 'boundary' || row.role === 'run' || row.role === 'error'
    || row !== aggregate && !own.has(row) && (row.role === 'assistant' || row.role === 'narration') && Boolean(row.text.trim()))
    && (!row.sessionKey || row.sessionKey === aggregate.sessionKey)
    && ((index > from && index < to) || (() => { const time = timestamp(row); return time !== null && time > first && time < end; })()));
}

/** The aggregate was this turn's delivered reply. A prompted turn keeps its
 * native steps as they are. A prompt-less turn is commentary only, so its
 * last text step is presented as the reply (display only; stored rows and
 * their owners are unchanged). */
function finalPresentation(match: { members: WorkspaceMessage[]; promptless: boolean }) {
  if (!match.promptless) return match.members;
  const last = match.members.findLastIndex(row => (row.role === 'assistant' || row.role === 'narration') && row.text.trim());
  return last < 0 || match.members[last]!.role === 'assistant' ? match.members
    : match.members.map((row, index) => index === last ? { ...row, role: 'assistant' as const } : row);
}

function nativePromptAlias(row: WorkspaceMessage, prompt: WorkspaceMessage, runId: string) {
  const provenance = row.cliProvenance;
  return row.role === 'user' && provenance?.kind === 'claude-native'
    && row.id === provenance.externalId && row.text === prompt.text
    && !row.attachments?.length && !prompt.attachments?.length && !row.recovery
    && row.state !== 'streaming' && row.state !== 'error'
    && !row.text.endsWith(CACHED_PREVIEW_NOTICE) && !prompt.text.endsWith(CACHED_PREVIEW_NOTICE)
    && (!row.runId || row.runId === runId);
}

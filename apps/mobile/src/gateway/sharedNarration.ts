import { narrationInsideHistoryWindow, sharedNarrationWindowCache } from './sharedNarrationWindow';
import { type WorkspaceMessage, type WorkspaceProject } from '../workspace/workspaceTypes';
import { authoritativeHistoryChronology } from '../workspace/historyMessageProjection';
import { coalesceTranscriptIdentities } from './transcriptIdentityWall';
import { narrationOwnershipConflicts } from './narrationTextConvergence';
import { gatewaySessionGeneration } from './registrySessionIdentity';
import { withoutCoveredSilencedFinals } from './silencedFinalConvergence';

export const SHARED_NARRATION_CONTRACT = 'shared-narration-v1';
const PAGE_LIMIT = 128;
const MAX_RECORDS = 2_048;
const MAX_PAGES = 16;
const MAX_TEXT_BYTES = 64 * 1024;
const NATIVE_NARRATION_TIME_TOLERANCE_MS = 5_000;

export type SharedNarrationState = { sessionKey: string; sessionId: string };
export type SharedNarrationTransport = {
  sharedNarrationRequest: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

export function sharedNarrationStateForProject(
  project: WorkspaceProject | undefined,
  registry: Record<string, unknown> | null,
): SharedNarrationState | null {
  if (record(registry?.capabilities).sharedNarration !== SHARED_NARRATION_CONTRACT || !project) return null;
  const generation = gatewaySessionGeneration(project, registry);
  if (!generation) return null;
  return { sessionKey: project.sessionKey, sessionId: generation.sessionId };
}

export function sameSharedNarrationIdentity(left: SharedNarrationState | null, right: SharedNarrationState | null) {
  return left?.sessionKey === right?.sessionKey && left?.sessionId === right?.sessionId;
}

/** What a live refresh holds: an earlier complete snapshot of the same state and the rows now shown. */
export type HeldNarration = { known: WorkspaceMessage[]; shown: WorkspaceMessage[] };

/** With `held`, a long snapshot is refreshed from its tail. Without it, every record is read. */
export async function loadSharedNarration(
  transport: SharedNarrationTransport,
  state: SharedNarrationState,
  signal?: AbortSignal,
  held?: HeldNarration,
): Promise<WorkspaceMessage[]> {
  // A host write invalidates a multi-page read. Start one fresh snapshot,
  // never append its rows to the abandoned one or retry arbitrary failures.
  for (let attempt = 0; ; attempt += 1) {
    try {
      return held && held.known.length > PAGE_LIMIT && !attempt
        ? await loadTail(transport, state, held, signal)
        : await loadSnapshot(transport, state, signal);
    } catch (error) {
      if (signal?.aborted || attempt >= 1 || !(error instanceof Error)
        || !/^(?:vimicate narration page failed: )?vimicate shared narration: snapshot changed$/.test(error.message)) throw error;
    }
  }
}

type SnapshotPage = { token: string; total: number; messages: WorkspaceMessage[]; hasMore: boolean };

/** One validated page. A continuation carries its view's token and total. */
async function readPage(transport: SharedNarrationTransport, state: SharedNarrationState, cursor: number, limit: number,
  view?: Pick<SnapshotPage, 'token' | 'total'>, signal?: AbortSignal): Promise<SnapshotPage> {
  if (signal?.aborted) throw new Error('Shared narration hydration retired.');
  const payload = await transport.sharedNarrationRequest({
    contract: SHARED_NARRATION_CONTRACT,
    stableSessionKey: state.sessionKey,
    sessionId: state.sessionId,
    cursor,
    limit,
    ...(view ? { snapshotToken: view.token } : {}),
  });
  if (signal?.aborted) throw new Error('Shared narration hydration retired.');
  assertEnvelope(payload, state, cursor);
  const token = text(payload.snapshotToken);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || (view && token !== view.token)) {
    throw new Error('Shared narration snapshot changed during hydration.');
  }
  const total = integer(payload.totalRecords);
  if (total < 0 || total > MAX_RECORDS || (view && total !== view.total)) {
    throw new Error('Shared narration changed its bounded record total.');
  }
  const records = Array.isArray(payload.records) ? payload.records : [];
  if (records.length > limit) throw new Error('Shared narration exceeded its page bound.');
  const messages = records.map(raw => {
    const parsed = parseRecord(raw, state.sessionKey);
    return { ...parsed.message, transcriptSessionId: state.sessionId, narrationItemId: parsed.itemId };
  });
  const expectedNext = cursor + records.length;
  const hasMore = payload.hasMore === true;
  if (hasMore) {
    const nextCursor = integer(payload.nextCursor);
    if (nextCursor !== expectedNext || nextCursor <= cursor || nextCursor >= total) {
      throw new Error('Shared narration returned a non-monotonic cursor.');
    }
  } else if (payload.nextCursor != null || expectedNext !== total) {
    throw new Error('Shared narration ended with an incomplete snapshot.');
  }
  return { token, total, messages, hasMore };
}

function assertDistinct(messages: WorkspaceMessage[]) {
  const seen = new Set<string>();
  const seenMessageIDs = new Set<string>();
  for (const message of messages) {
    const identity = recordIdentity(message);
    if (seen.has(identity)) throw new Error('Shared narration repeated a record identity.');
    if (seenMessageIDs.has(message.id)) throw new Error('Shared narration collided on a transport message identity.');
    seen.add(identity);
    seenMessageIDs.add(message.id);
  }
}

async function loadSnapshot(transport: SharedNarrationTransport, state: SharedNarrationState, signal?: AbortSignal,
  view?: Pick<SnapshotPage, 'token' | 'total'>): Promise<WorkspaceMessage[]> {
  const messages: WorkspaceMessage[] = [];
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const page = await readPage(transport, state, messages.length, PAGE_LIMIT, view, signal);
    view = page;
    messages.push(...page.messages);
    if (page.hasMore) continue;
    assertDistinct(messages);
    return messages;
  }
  throw new Error('Shared narration exceeded its page bound.');
}

/**
 * The host appends records, drops the oldest and revises a record in place, by
 * contract any record and in practice the newest. The first record and the
 * total prove that nothing was added or removed before the last page. A
 * revision there leaves no trace in either, but it also arrives live, so a
 * shown row with other text than the held record means a full read. So does
 * any other mismatch.
 */
async function loadTail(transport: SharedNarrationTransport, state: SharedNarrationState, { known, shown }: HeldNarration, signal?: AbortSignal) {
  const head = await readPage(transport, state, 0, 1, undefined, signal);
  if (!head.hasMore) return head.messages;
  const all = () => loadSnapshot(transport, state, signal, head);
  if (head.total <= PAGE_LIMIT) return all();
  const tail = await readPage(transport, state, head.total - PAGE_LIMIT, PAGE_LIMIT, head, signal);
  const first = indexOfRecord(known, head.messages[0]);
  const join = indexOfRecord(known, tail.messages[0]);
  if (tail.hasMore || first < 0 || known[first]!.text !== head.messages[0]!.text
    || join < first || join - first + tail.messages.length !== head.total) return all();
  const kept = known.slice(first, join);
  // A shown row may keep a native id, so match it by record identity too.
  const live = new Map(shown.filter(row => row.role === 'narration').flatMap(row => [[row.id, row.text.trim()], [recordIdentity(row), row.text.trim()]]));
  if (kept.some(record => [record.id, recordIdentity(record)].some(key => live.has(key) && live.get(key) !== record.text))) return all();
  const messages = [...kept, ...tail.messages];
  assertDistinct(messages);
  return messages;
}

function recordIdentity(message: WorkspaceMessage) { return `${message.runId}\u0000${message.narrationItemId}`; }
function indexOfRecord(messages: WorkspaceMessage[], record: WorkspaceMessage | undefined) {
  if (!record) return -1;
  const identity = recordIdentity(record);
  return messages.findIndex(message => recordIdentity(message) === identity);
}

/** Merge durable preambles by their live item identity, then order every
 * timestamped Gateway-history row and locally authored prompt in the one
 * canonical source coordinate. Local prompts remain optimistic while a run is
 * active, but their accepted-at timestamp is still authoritative relative to
 * the host-recorded narration timestamp. Excluding them here grouped every
 * steer ahead of a delayed preamble until chat.history caught up. */
export function mergeSharedNarration(messages: WorkspaceMessage[], narration: WorkspaceMessage[]) {
  narration = narrationInsideHistoryWindow(narration, messages);
  messages = sharedNarrationWindowCache(messages, messages);
  const known = new Map<string, WorkspaceMessage[]>();
  const items = new Map<string, WorkspaceMessage[]>();
  const itemKey = (row: WorkspaceMessage) => JSON.stringify([row.sessionKey, row.transcriptSessionId, row.narrationItemId]);
  for (const row of narration) {
    known.set(row.id, [...(known.get(row.id) ?? []), row]);
    if (row.transcriptSessionId && row.narrationItemId) items.set(itemKey(row), [...(items.get(itemKey(row)) ?? []), row]);
  }
  const nativeMatches = nativeNarrationMatches(messages, narration);
  const identified = messages.map(row => {
    const owners = known.get(row.id) ?? (row.role === 'narration' && row.transcriptSessionId && row.narrationItemId ? items.get(itemKey(row)) : undefined) ?? [];
    const candidates = owners.filter(shared => !narrationOwnershipConflicts(row, shared));
    const shared = candidates.length === 1 ? candidates[0] : candidates.length ? undefined : nativeMatches.get(row.id);
    if (!shared || narrationOwnershipConflicts(row, shared) || !shared.transcriptSessionId || !shared.narrationItemId) return row;
    if (row.role !== 'narration' && row.role !== 'assistant') return row;
    return {
      ...row,
      role: 'narration' as const,
      transcriptSessionId: shared.transcriptSessionId,
      narrationItemId: shared.narrationItemId,
      ...(shared.runId ? { runId: shared.runId } : {}),
    };
  });
  return withoutCoveredSilencedFinals(authoritativeHistoryChronology(
    coalesceTranscriptIdentities([...identified, ...narration]),
    (message) => message.source === 'history' || message.source === 'local' && message.role === 'user',
  ));
}

/** OpenClaw 2 stores a flushed pre-tool text item as a native assistant event,
 * while the live and durable item streams identify that same publication as
 * narration. Correlate only an exact, timestamp-near, one-to-one pair. Equal
 * text in multiple turns remains deliberately ambiguous and is never merged. */
function nativeNarrationMatches(messages: WorkspaceMessage[], narration: WorkspaceMessage[]) {
  // Exact text is necessary but never sufficient. Only narrow the search,
  // leaving every ownership, time and ambiguity check below intact.
  const byText = new Map<string, WorkspaceMessage[]>();
  for (const message of messages) {
    if (message.role !== 'assistant' || message.source !== 'history') continue;
    const matching = byText.get(message.text);
    if (matching) matching.push(message);
    else byText.set(message.text, [message]);
  }
  if (!byText.size) return new Map<string, WorkspaceMessage>();
  const candidates = new Map<string, WorkspaceMessage[]>();
  for (const shared of narration) {
    if (!shared.transcriptSessionId || !shared.narrationItemId) continue;
    const possible = byText.get(shared.text);
    if (!possible) continue;
    const compatible = possible.filter(message => nativeNarrationCandidate(message, shared));
    const exact = compatible.filter(message => message.id === shared.id
      || message.cliProvenance?.kind === 'claude-native' && message.cliProvenance.externalId === shared.id
      || message.narrationItemId === shared.narrationItemId);
    const runOwned = compatible.filter(message => message.runId && message.runId === shared.runId);
    const matches = exact.length ? exact : runOwned.length ? runOwned : compatible;
    if (matches.length === 1) candidates.set(shared.id, matches);
  }
  const sharedByNativeID = new Map<string, WorkspaceMessage[]>();
  for (const shared of narration) {
    const [native] = candidates.get(shared.id) ?? [];
    if (!native) continue;
    const existing = sharedByNativeID.get(native.id) ?? [];
    existing.push(shared);
    sharedByNativeID.set(native.id, existing);
  }
  return new Map([...sharedByNativeID].flatMap(([nativeID, shared]) => shared.length === 1 ? [[nativeID, shared[0]!] as const] : []));
}

function nativeNarrationCandidate(message: WorkspaceMessage, shared: WorkspaceMessage) {
  if (message.role !== 'assistant' || message.source !== 'history'
    || message.sessionKey !== shared.sessionKey
    || message.transcriptSessionId !== shared.transcriptSessionId
    || message.runId && shared.runId && message.runId !== shared.runId
    || message.narrationItemId && message.narrationItemId !== shared.narrationItemId
    || message.text !== shared.text) return false;
  const nativeTime = timestampMilliseconds(message.timestamp);
  const sharedTime = timestampMilliseconds(shared.timestamp);
  return nativeTime !== null && sharedTime !== null
    && Math.abs(nativeTime - sharedTime) <= NATIVE_NARRATION_TIME_TOLERANCE_MS;
}

function timestampMilliseconds(value: string | undefined) {
  if (!value) return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return Math.abs(numeric) < 100_000_000_000 ? numeric * 1_000 : numeric;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function assertEnvelope(payload: Record<string, unknown>, state: SharedNarrationState, cursor: number) {
  if (payload.contract !== SHARED_NARRATION_CONTRACT
    || text(payload.stableSessionKey) !== state.sessionKey
    || text(payload.sessionId).toLowerCase() !== state.sessionId
    || integer(payload.cursor) !== cursor) {
    throw new Error('Shared narration returned an invalid authority envelope.');
  }
}

function parseRecord(value: unknown, sessionKey: string) {
  const raw = record(value);
  const runId = opaqueID(raw.runId, 'runId');
  const itemId = opaqueID(raw.itemId, 'itemId');
  const progressText = boundedText(raw.text);
  const firstSequence = positiveInteger(raw.firstSequence, 'firstSequence');
  const lastSequence = positiveInteger(raw.lastSequence, 'lastSequence');
  const firstTimestampMs = timestamp(raw.firstTimestampMs, 'firstTimestampMs');
  const lastTimestampMs = timestamp(raw.lastTimestampMs, 'lastTimestampMs');
  positiveInteger(raw.revision, 'revision');
  if (lastSequence < firstSequence || lastTimestampMs < firstTimestampMs) throw new Error('Shared narration record order regressed.');
  return {
    runId,
    itemId,
    message: {
      id: `live-item-${runId}-${itemId}`,
      role: 'narration' as const,
      text: progressText,
      timestamp: String(firstTimestampMs),
      runId,
      sessionKey,
      source: 'history' as const,
    },
  };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }
function integer(value: unknown) { return typeof value === 'number' && Number.isSafeInteger(value) ? value : -1; }
function positiveInteger(value: unknown, label: string) {
  const parsed = integer(value);
  if (parsed < 1) throw new Error(`Shared narration ${label} is invalid.`);
  return parsed;
}
function timestamp(value: unknown, label: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) throw new Error(`Shared narration ${label} is invalid.`);
  return value;
}
function opaqueID(value: unknown, label: string) {
  const parsed = text(value);
  if (!/^[\x21-\x7e]{1,256}$/.test(parsed)) throw new Error(`Shared narration ${label} is invalid.`);
  return parsed;
}
function boundedText(value: unknown) {
  const parsed = text(value);
  // Three UTF-8 bytes per UTF-16 code unit is a safe upper bound, even
  // for unpaired surrogates. Only walk text that could exceed the cap.
  if (!parsed || (parsed.length * 3 > MAX_TEXT_BYTES && utf8ByteLength(parsed) > MAX_TEXT_BYTES)) throw new Error('Shared narration text is invalid.');
  return parsed;
}
function utf8ByteLength(value: string) {
  let bytes = 0;
  for (const symbol of value) {
    const point = symbol.codePointAt(0) ?? 0;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

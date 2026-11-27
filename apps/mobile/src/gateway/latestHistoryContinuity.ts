import { HistoryTraversalChanged, recordHistoryTransport } from './historyTransport';
import { absorbedLiveMessageMatches, transcriptPublicationIdentity } from './transcriptIdentityWall';
import { canonicalIndexForFirstLiveFinal } from './liveAssistantHistoryPlacement';
import type { OpenClawClient } from './OpenClawClient';
import { historyCursorFromPayload, mergeOlderHistory, type HistoryCursor } from './historyPagination';
import { type WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { MAX_VISIBLE_HISTORY_ROWS, transcriptPresentationRowCost } from './historyWindow';
import { withHistoryRunCompletions } from './historyRunCompletion';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';

const MAX_CONTINUITY_PAGES = 6;
/** Thread entry trades a short bounded wait for an unbroken tail; a longer gap still opens on the newest window. */
const MAX_ENTRY_CONTINUITY_PAGES = 2;
export type NativeContinuityMode = 'refresh' | 'entry';

type CompletedLatestHistory<T> = T & {
  cursor: HistoryCursor;
  messages: WorkspaceMessage[];
  nativeHistoryFloor?: NativeHistoryFloor;
};

/**
 * A latest-page refresh can arrive after more than one transport page was
 * appended elsewhere. Native placement coordinates let us prove that the
 * retained tail and the fresh page have a hole. Fill that hole before the
 * normal bounded publication decides which contiguous edge to retain.
 *
 * Bridge reads are deliberately non-consuming: the public cursor still names
 * the first latest page, so rows omitted by the presentation budget remain
 * reachable through ordinary older-history loading.
 *
 * Thread entry bridges too, with a smaller page budget. Publishing only the
 * newest page there replaced every mounted row of a busy thread with one raw
 * page (about a dozen display rows for tool-heavy Codex work), detached older
 * live rows above it, and left the reader to page manually. When the bridge
 * cannot join, the contiguous pages already read still fill the fresh window.
 */
export async function completedNativeHistoryContinuity<T>(
  client: OpenClawClient,
  sessionKey: string,
  completed: CompletedLatestHistory<T>,
  retained: WorkspaceMessage[],
  workspacePath: string,
  owns: () => boolean,
  mode: NativeContinuityMode = 'refresh',
  projectionContext?: (() => WorkspaceMessage[]) | undefined,
  origin: HistoryReadOrigin = 'latest',
): Promise<CompletedLatestHistory<T> | null> {
  if (!owns()) return null;
  const edge = nativeContinuityEdge(retained, completed.messages, sessionKey);
  if (!edge) return completed;

  let messages = completed.messages;
  let pageCursor = completed.cursor;
  let transport = completed.cursor.transport;
  const bridged = () => ({ ...completed, messages, cursor: { ...completed.cursor, transport } });
  const pageBudget = mode === 'entry' ? MAX_ENTRY_CONTINUITY_PAGES : MAX_CONTINUITY_PAGES;
  for (let pageCount = 0; pageCount < pageBudget && pageCursor.hasMore && pageCursor.nextOffset !== null; pageCount += 1) {
    const offset = pageCursor.nextOffset;
    const payload = await client.history(sessionKey, 80, offset, origin);
    if (!owns()) return null;
    const older = client.decorateMessages(messagesFromPayload(payload, workspacePath, [...retained, ...messages, ...(projectionContext?.() ?? [])]), sessionKey);
    let next: HistoryCursor;
    try {
      next = recordHistoryTransport(historyCursorFromPayload(payload, sessionKey), offset, older, payload, { ...pageCursor, transport });
    } catch (error) {
      // A running thread can append between entry reads. Offsets counted from
      // the old tail no longer prove contiguity, so this page is discarded;
      // entry still reveals the verified newest page rather than an error.
      if (mode === 'entry' && error instanceof HistoryTraversalChanged) return freshNativeWindow(completed, sessionKey, edge);
      throw error;
    }
    transport = next.transport;
    messages = mergeOlderHistory(older, messages, sessionKey);
    if (nativeEdgeReached(messages, edge)) return bridged();
    if (!next.hasMore || next.nextOffset === null) return freshNativeWindow(bridged(), sessionKey, edge);
    if (next.nextOffset <= offset) throw new Error('history continuity page did not advance');
    // The presentation window would discard the retained edge anyway.
    if (exceedsPresentationBudget(messages)) return freshNativeWindow(bridged(), sessionKey, edge);
    pageCursor = next;
  }
  // A device may be days behind. The budget bounds catch-up work, not the
  // age of a usable cache: publish a fresh window rather than retrying the
  // same impossible bridge forever. Do not join the disconnected old edge.
  // Contiguous pages already read stay in that window; their transport
  // receipts keep the omitted older span pageable.
  return freshNativeWindow(bridged(), sessionKey, edge);
}

function exceedsPresentationBudget(messages: WorkspaceMessage[]) {
  return withHistoryRunCompletions(messages)
    .reduce((cost, message) => cost + transcriptPresentationRowCost(message), 0) >= MAX_VISIBLE_HISTORY_ROWS;
}

function freshNativeWindow<T>(completed: CompletedLatestHistory<T>, sessionKey: string, edge: NativeContinuityEdge): CompletedLatestHistory<T> {
  const rawSeq = Math.min(...completed.messages.filter(message => message.source === 'history'
    && message.sessionKey === sessionKey && message.transcriptSessionId === edge.transcriptSessionId
    && message.displayPosition?.source === edge.source).map(message => message.displayPosition!.rawSeq));
  return { ...completed, nativeHistoryFloor: { source: edge.source, transcriptSessionId: edge.transcriptSessionId, rawSeq, members: completed.messages.map(transcriptPublicationIdentity) } };
}

type NativeContinuityEdge = {
  source: string;
  transcriptSessionId: string;
  members: Set<string>;
};

function nativeContinuityEdge(retained: WorkspaceMessage[], latest: WorkspaceMessage[], sessionKey: string): NativeContinuityEdge | null {
  const first = latest.find(message => message.source === 'history' && message.sessionKey === sessionKey
    && message.transcriptSessionId && message.displayPosition);
  if (!first?.transcriptSessionId || !first.displayPosition) return null;
  const nativeRetained = retained.filter(message => (message.source === 'history' || message.source === 'live')
    && message.sessionKey === sessionKey && message.transcriptSessionId === first.transcriptSessionId
    && message.displayPosition?.source === first.displayPosition!.source);
  const members = new Set(nativeRetained.map(nativeWitness));
  return members.size && !latest.some(message => members.has(nativeWitness(message)))
    ? { source: first.displayPosition.source, transcriptSessionId: first.transcriptSessionId, members } : null;
}

function nativeEdgeReached(messages: WorkspaceMessage[], edge: NativeContinuityEdge) {
  return messages.some(message => message.source === 'history'
    && message.transcriptSessionId === edge.transcriptSessionId
    && message.displayPosition?.source === edge.source
    && edge.members.has(nativeWitness(message)));
}

export type NativeHistoryFloor = { source: string; transcriptSessionId: string; rawSeq: number; members?: string[] };

/** Applied to the current tail at publication time, never by clearing a cache. */
export function retainedNativeHistoryWindow(messages: WorkspaceMessage[], sessionKey: string, floor?: NativeHistoryFloor) {
  if (!floor) return messages;
  const removed = new Set(messages.filter(message => message.source === 'history' && message.sessionKey === sessionKey
    && message.transcriptSessionId === floor.transcriptSessionId && message.displayPosition?.source === floor.source
    && (floor.members ? !floor.members.includes(transcriptPublicationIdentity(message)) : message.displayPosition.rawSeq < floor.rawSeq)));
  if (!removed.size) return messages;
  return messages.filter(message => !removed.has(message) && !liveCopyOfRemovedCanonical(messages, message, removed));
}

/**
 * Latest merges always carry live finals, so a terminal live copy whose saved
 * pair falls below the floor would otherwise outlive it as an orphan above the
 * page. Retire it only when exact identity proof (an absorbed alias or the
 * first-live-final owner) binds it to a canonical row being removed here. The
 * durable reply remains reachable through older history; unproven, pending or
 * failure rows are never inferred from age or text.
 */
function liveCopyOfRemovedCanonical(messages: WorkspaceMessage[], message: WorkspaceMessage, removed: Set<WorkspaceMessage>) {
  if (message.source !== 'live' || message.role !== 'assistant' || message.state !== 'complete') return false;
  const absorbed = messages.findIndex(candidate => absorbedLiveMessageMatches(candidate, message));
  const index = absorbed >= 0 ? absorbed : canonicalIndexForFirstLiveFinal(messages, message);
  return index >= 0 && removed.has(messages[index]!);
}

/** Native position is a scoped record witness, never a transport offset. */
function nativeWitness(message: WorkspaceMessage) {
  return message.displayPosition && message.transcriptSessionId
    ? `${message.sessionKey}\0${message.transcriptSessionId}\0${message.displayPosition.source}\0${message.displayPosition.rawSeq}`
    : transcriptPublicationIdentity(message);
}

import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { OpenClawClient } from './OpenClawClient';
import type { ArchivedHistoryState } from './archivedHistory';
import { type HistoryCursor } from './historyPagination';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { HistoryArchiveRecovery } from './historyArchiveRecovery';
import type { HistoryRefreshDeferral } from './historyRefreshDeferral';
import type { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import type { SessionHistoryCache } from './sessionHistoryCache';
import type { CanonicalHistoryFreshness } from './canonicalHistoryFreshness';
import { canPageOlder, returnToLatestHistory, type HistoryFailure, type HistoryWindowMode, type ReviewEntryIntent, type ThreadEntryHistoryPresentation } from './sessionHistoryView';
import { latestHistoryRefreshAction } from './historyReviewPublication';
import { readLatestHistoryWindow } from './latestHistoryRead';
import { pendingInputCustodyCandidates } from './pendingInputSnapshot';
import type { LatestHistoryRecovery } from './latestHistoryRecovery';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';
import { latestHistoryProofs, type LatestHistoryVouch } from './latestHistoryProof';

type Cell<T> = { current: T };
type MessageAction = WorkspaceMessage[] | ((current: WorkspaceMessage[]) => WorkspaceMessage[]);
/**
 * `keep-review` is a background owner's refresh, such as delayed-final
 * recovery. It never inherits a reveal the reader armed (a failed `G`), never
 * consumes an archive recovery and never takes over the bounded retry
 * schedule, so it cannot replace a mounted review. It joins any request
 * already in flight, the reader's `G` included, whose own owner decides that
 * request's presentation, so it never supersedes the reader's read. A reader's
 * read never joins a keep-review read: it runs on its own, supersedes it and
 * reports into the retry schedule, and the keep-review caller receives its
 * result instead.
 */
export type LatestHistoryPresentation = ThreadEntryHistoryPresentation | 'keep-review';
type LatestResult = Promise<WorkspaceMessage[] | undefined>;
/** `read` is a reader's latest read, `restore` the reader's `G`. `successor` is the reader read that superseded a keep-review read. */
type InFlightLatest = { request: LatestResult; owns: () => boolean; kind: 'read' | 'keep-review' | 'restore'; successor?: LatestResult };
/** Dependencies reference the existing history owner and its bounded recovery schedule. */
export type LatestHistoryActionsContext = {
  projectionContext?: (() => WorkspaceMessage[]) | undefined;
  client: OpenClawClient;
  historyFreshness?: CanonicalHistoryFreshness | undefined;
  latestRecovery?: LatestHistoryRecovery | undefined;
  onLatestLoading?: ((sessionKey: string, request: object, loading: boolean, owns: () => boolean) => void) | undefined;
  onNativePage?: (sessionKey: string, page: Record<string, unknown>, owns: () => boolean) => void;
  selectedRef: Cell<string>;
  publicationAuthority: Cell<HistoryPublicationAuthority | null>;
  latestRequestRevision: Cell<number>;
  historySelectionRevision: Cell<number>;
  windowMode: Cell<HistoryWindowMode>;
  reviewEntryIntent: Cell<ReviewEntryIntent>;
  historyFailure: Cell<HistoryFailure>;
  cursor: Cell<HistoryCursor | null>;
  archive: Cell<ArchivedHistoryState | null>;
  workspacePath: Cell<string>;
  olderRequest: Cell<OlderHistoryRequestAuthority>;
  deferredLatestRefresh: Cell<HistoryRefreshDeferral>;
  archiveRecovery: Cell<HistoryArchiveRecovery>;
  latestTailCache: Cell<SessionHistoryCache>;
  historyCache: Cell<SessionHistoryCache>;
  hydrateSharedNarration: (sessionKey: string, isCurrent: () => boolean, origin: HistoryReadOrigin) => Promise<WorkspaceMessage[] | null>;
  setHistoryMessages: (sessionKey: string, action: MessageAction, side: HistoryWindowMode, ownsPublication: () => boolean, cursor?: HistoryCursor | null) => void;
  setHistoryProblem: (problem: string) => void;
  setLoadingOlder: (loading: boolean) => void;
  setCanLoadOlder: (canLoad: boolean) => void;
  onDetail: (detail: string) => void;
  persistLater: (sessionKey: string, messages: WorkspaceMessage[]) => void;
  persistHistoryReview: (sessionKey: string, messages: WorkspaceMessage[]) => void;
  clearPersistedHistoryReview: (sessionKey: string) => void;
};

export function createLatestHistoryActions(context: LatestHistoryActionsContext) {
  const {
    client,
    historyFreshness,
    selectedRef,
    publicationAuthority,
    latestRequestRevision,
    historySelectionRevision,
    windowMode,
    reviewEntryIntent,
    historyFailure,
    cursor,
    archive,
    workspacePath,
    olderRequest,
    deferredLatestRefresh,
    archiveRecovery,
    latestTailCache,
    historyCache,
    hydrateSharedNarration,
    setHistoryMessages,
    setHistoryProblem,
    setLoadingOlder,
    setCanLoadOlder,
    onDetail,
    persistLater,
    persistHistoryReview,
    clearPersistedHistoryReview,
  } = context;

  // Every owner that refreshes a session's latest history wants the same
  // publication. Recovery pollers, the run monitor and the live-event refresh
  // each used to issue their own Gateway history and narration request, and
  // revision supersession then discarded all but the newest: N concurrent
  // callers cost N request sets and N-1 of them resolved to nothing, so a
  // caller that polls until it sees a final never saw one. A caller that does
  // not change the presentation now joins the request already in flight.
  const inFlightLatest = new Map<string, InFlightLatest>();
  const proofs = latestHistoryProofs(client, historyFreshness);

  function track(sessionKey: string, entry: InFlightLatest, settled?: () => void) {
    const previous = inFlightLatest.get(sessionKey);
    if (previous?.kind === 'keep-review') previous.successor = entry.request;
    inFlightLatest.set(sessionKey, entry);
    const settle = () => {
      if (inFlightLatest.get(sessionKey)?.request !== entry.request) return;
      inFlightLatest.delete(sessionKey);
      settled?.();
    };
    entry.request.then(settle, settle);
  }

  // A superseded keep-review read resolves to the reader read that replaced it.
  const resultOf = (entry: InFlightLatest): LatestResult => entry.kind !== 'keep-review' ? entry.request
    : entry.request.then(result => result ?? entry.successor);

  function resetLatestPagination(latest: HistoryCursor) {
    const previous = archive.current;
    if (previous) archive.current = { identity: previous.identity, ...(previous.workspacePath ? { workspacePath: previous.workspacePath } : {}), exhausted: false };
    setCanLoadOlder(canPageOlder(latest, archive.current));
  }

  // Thread re-entry and reconnect hydration only: reuse the retained latest
  // tail while nothing has touched the session since its last canonical read.
  function reusableTail(sessionKey: string) {
    if (!historyFreshness || client.status !== 'connected' || selectedRef.current !== sessionKey) return null;
    if (windowMode.current !== 'latest' || olderRequest.current.isActive() || inFlightLatest.has(sessionKey)) return null;
    const tail = latestTailCache.current.restore(sessionKey);
    return tail?.length ? tail : null;
  }
  // Live delivery for the selected thread still needs its subscription.
  const follow = (sessionKey: string, tail: WorkspaceMessage[]) => client.followSession(sessionKey).then(() => tail);
  function reuseUnchangedLatest(sessionKey: string) {
    const tail = reusableTail(sessionKey);
    return tail && historyFreshness!.isFresh(sessionKey) ? follow(sessionKey, tail) : null;
  }
  // `origin` names the owner that issued this load. A joining caller adds no
  // read, and retries scheduled by latestRecovery count as latest hydration.
  /** `vouch.proof`, when given, was read for this request before its read. `vouch` reports whether it vouches for the page. */
  function loadHistory(sessionKey: string, requestedPresentation: LatestHistoryPresentation = 'preserve-review', requireFreshSnapshot = false, reuseUnchanged = false, origin: HistoryReadOrigin = 'latest',
    vouch: LatestHistoryVouch = {}): Promise<WorkspaceMessage[] | undefined> {
    const keepReview = requestedPresentation === 'keep-review';
    const presentation = keepReview ? 'preserve-review'
      : context.latestRecovery?.presentation(requestedPresentation) ?? requestedPresentation;
    const reusing = reuseUnchanged && !requireFreshSnapshot && !context.latestRecovery?.snapshot();
    // Only the census clock moved: an unchanged Gateway proof (BUG-337) keeps the tail, else it vouches for the read.
    const reused = reusing ? reuseUnchangedLatest(sessionKey) ?? proofs.reuse(sessionKey, origin, () => reusableTail(sessionKey), tail => follow(sessionKey, tail),
      proven => loadHistory(sessionKey, requestedPresentation, requireFreshSnapshot, false, origin, proven)) : null;
    if (reused) return reused;
    const inFlight = requestedPresentation !== 'reveal-current' ? inFlightLatest.get(sessionKey) : undefined;
    // A reader's read joins only another reader read. Riding on a keep-review
    // read would skip the retry schedule, the reveal and the archive recovery.
    const joined = keepReview || inFlight?.kind === 'read' ? inFlight : undefined;
    // A remote input can arrive after an existing request captured its snapshot.
    // Keep ordinary coalescing, but reread after that request for explicit input
    // or terminal authority. Its captured owner also cancels the queued reread.
    if (joined?.owns()) return requireFreshSnapshot
      ? resultOf(joined).then(result => joined.owns() ? loadHistory(sessionKey, keepReview ? 'keep-review' : 'preserve-review', false, false, origin, vouch) : result)
      : resultOf(joined);
    const freshnessToken = historyFreshness?.token(sessionKey);
    const request = loadLatestHistory(sessionKey, presentation, origin, keepReview, vouch);
    if (freshnessToken) request.then(result => { if (result !== undefined) historyFreshness!.record(sessionKey, freshnessToken, undefined, vouch.read ? vouch.proof : undefined); }, () => undefined);
    // Census/read-ack refreshes may arrive during thread entry. They can join
    // its reveal request, but must not supersede it with preserve-review and
    // leave the old transcript mounted until a subsequent selection.
    const authority = publicationAuthority.current;
    const activityRevision = authority?.capture();
    const requestRevision = latestRequestRevision.current;
    const connectionRevision = client.connectionRevision;
    const selectionRevision = historySelectionRevision.current;
    // Joining shares publication authority as well as data. A resumed scene,
    // re-entered thread or replacement request cannot use a retired promise.
    const owns = () => client.status === 'connected' && client.connectionRevision === connectionRevision && authority === publicationAuthority.current && activityRevision !== undefined
      && Boolean(authority?.owns(activityRevision)) && selectedRef.current === sessionKey
      && requestRevision === latestRequestRevision.current && selectionRevision === historySelectionRevision.current;
    const entry: InFlightLatest = { request, owns, kind: keepReview ? 'keep-review' : 'read' };
    track(sessionKey, entry, () => context.onLatestLoading?.(sessionKey, request, false, owns));
    context.onLatestLoading?.(sessionKey, request, true, owns);
    return resultOf(entry);
  }

  function latestReadInput(sessionKey: string, owns: () => boolean, narration: WorkspaceMessage[], origin: HistoryReadOrigin) {
    const retained = () => latestTailCache.current.restore(sessionKey) ?? historyCache.current.restore(sessionKey) ?? [];
    return { client, sessionKey, workspacePath: workspacePath.current, owns, narration, origin, retained,
      context: () => [...retained(), ...(context.projectionContext?.() ?? [])], projectionContext: context.projectionContext };
  }

  async function loadLatestHistory(sessionKey: string, presentation: ThreadEntryHistoryPresentation, origin: HistoryReadOrigin, keepReview: boolean, vouched: LatestHistoryVouch) {
    const latestRecovery = keepReview ? undefined : context.latestRecovery;
    if (client.status !== 'connected' || !publicationAuthority.current?.isActive || selectedRef.current !== sessionKey) return;
    if (olderRequest.current.isActive()) {
      if (selectedRef.current === sessionKey) deferredLatestRefresh.current.request(sessionKey);
      return;
    }
    deferredLatestRefresh.current.retire();
    const requestRevision = ++latestRequestRevision.current;
    const activityRevision = publicationAuthority.current.capture();
    const selectionRevision = historySelectionRevision.current;
    const reviewingOlder = windowMode.current === 'older';
    const connectionRevision = client.connectionRevision;
    const ownsRecovery = () => client.status === 'connected' && client.connectionRevision === connectionRevision
      && Boolean(publicationAuthority.current?.owns(activityRevision)) && selectedRef.current === sessionKey;
    const ownsLatest = () => ownsRecovery() && requestRevision === latestRequestRevision.current
      && selectionRevision === historySelectionRevision.current;
    const retry = () => { void loadHistory(sessionKey, 'preserve-review', false, false, origin); };
    latestRecovery?.started(sessionKey, ownsRecovery, retry, presentation);
    const pendingCandidates = pendingInputCustodyCandidates(
      latestTailCache.current.restore(sessionKey) ?? historyCache.current.restore(sessionKey) ?? [],
      sessionKey,
    );
    if (!reviewingOlder) {
      setHistoryProblem('');
      historyFailure.current = null;
    }
    try {
      // Both snapshots follow subscription admission: commentary written while
      // switching must be covered either by the snapshot or by live delivery.
      // A retired selection must not start another set of expensive reads.
      // Read before the page, so it vouches for this read.
      const proofRead = vouched.proof ? undefined : proofs.beforeRead(sessionKey, origin);
      await client.followSession(sessionKey);
      if (proofRead) vouched.proof = await proofRead;
      if (!ownsLatest()) return;
      const newestPage = () => client.history(sessionKey, 80, 0, origin).then(page => {
        if (page && ownsLatest() && windowMode.current === 'latest') context.onNativePage?.(sessionKey, page, ownsLatest);
        return page;
      });
      const [payload, narration] = await Promise.all([newestPage(), hydrateSharedNarration(sessionKey, ownsLatest, origin)]);
      if (!payload || !narration || !ownsLatest()) return;
      const completed = await readLatestHistoryWindow({ ...latestReadInput(sessionKey, ownsLatest, narration, origin), newestPage,
        mode: presentation === 'reveal-current' ? 'entry' : 'refresh' }, payload);
      if (!completed) return;
      // A lookback problem leaves the tail incomplete, so no proof vouches for it.
      vouched.read = !completed.lookbackProblem;
      latestRecovery?.reset();
      const latest = completed.cursor;

      const projected = completed.messages;
      const pendingInputs = completed.pendingInputSnapshot
        ? { snapshot: completed.pendingInputSnapshot, candidates: pendingCandidates }
        : undefined;
      if (windowMode.current !== 'latest') {
        const currentTail = latestTailCache.current.restore(sessionKey) ?? [];
        const publication = latestHistoryRefreshAction(
          projected,
          sessionKey,
          () => latestTailCache.current.restore(sessionKey),
          pendingInputs,
          completed.nativeHistoryFloor,
        );
        const published = publication(currentTail);
        latestTailCache.current.store(sessionKey, published);
        persistLater(sessionKey, published);
        const recoveringArchive = !keepReview && published.length > 0 && archiveRecovery.current.consume(sessionKey);
        if (published.length && (presentation === 'reveal-current' || recoveringArchive)) {
          // A thread-entry request reveals a nonempty current tail. An
          // archived-family authority rejection also makes the mounted review
          // obsolete. In either case this canonical latest publication is the
          // sole atomic writer that returns the pane to the live tail.
          resetLatestPagination(latest);
          windowMode.current = 'latest';
          reviewEntryIntent.current = null;
          historyFailure.current = completed.lookbackProblem ? 'latest' : null;
          setHistoryProblem(completed.lookbackProblem);
          setHistoryMessages(sessionKey, publication, 'latest', ownsLatest, latest);
          clearPersistedHistoryReview(sessionKey);
          if (recoveringArchive) setCanLoadOlder(false);
          return published;
        }
        return projected;
      }
      // Run settlement must inspect the exact publication that the transcript
      // receives, not the raw Gateway projection. The publication retains the
      // optimistic prompt's accepted run identity beside a canonical final
      // whose history row may omit runId. Returning the raw projection caused
      // completed restored runs to inject a stale "final answer pending" row
      // until a project switch rebuilt the same history window.
      const currentTail = latestTailCache.current.restore(sessionKey)
        ?? historyCache.current.restore(sessionKey)
        ?? [];
      const publication = latestHistoryRefreshAction(
        projected,
        sessionKey,
        () => latestTailCache.current.restore(sessionKey),
        pendingInputs,
        completed.nativeHistoryFloor,
      );
      const published = publication(currentTail);
      historyFailure.current = completed.lookbackProblem ? 'latest' : null;
      setHistoryProblem(completed.lookbackProblem);
      setHistoryMessages(sessionKey, publication, 'latest', ownsLatest, latest);
      return published;
    } catch (error) {
      if (!ownsLatest()) return;
      const problem = error instanceof Error ? error.message : 'history failed';
      if (selectedRef.current === sessionKey && windowMode.current === 'latest') { historyFailure.current = 'latest'; setHistoryProblem(problem); }
      onDetail(problem);
      latestRecovery?.failed(sessionKey, ownsRecovery, publicationAuthority.current!.signal, retry);
      return undefined;
    }
  }

  async function restoreLatestHistory() {
    const sessionKey = selectedRef.current; if (!sessionKey || client.status !== 'connected' || !publicationAuthority.current?.isActive) return;
    historySelectionRevision.current += 1;
    olderRequest.current.retire(); deferredLatestRefresh.current.retire(); setLoadingOlder(false);
    const requestRevision = ++latestRequestRevision.current;
    const activityRevision = publicationAuthority.current.capture();
    const selectionRevision = historySelectionRevision.current;
    const connectionRevision = client.connectionRevision;
    const ownsRecovery = () => client.status === 'connected' && client.connectionRevision === connectionRevision
      && Boolean(publicationAuthority.current?.owns(activityRevision)) && selectedRef.current === sessionKey;
    const ownsLatest = () => ownsRecovery() && requestRevision === latestRequestRevision.current
      && selectionRevision === historySelectionRevision.current;
    context.latestRecovery?.started(sessionKey, ownsRecovery, () => { void loadHistory(sessionKey); }, 'reveal-current');
    const pendingCandidates = pendingInputCustodyCandidates(
      latestTailCache.current.restore(sessionKey) ?? historyCache.current.restore(sessionKey) ?? [],
      sessionKey,
    );
    setHistoryProblem('');
    historyFailure.current = null;
    // A background keep-review read joins this `G` rather than superseding it.
    const request = readRestoredLatest(sessionKey, ownsLatest, ownsRecovery, pendingCandidates);
    track(sessionKey, { request, owns: ownsLatest, kind: 'restore' });
    await request;
  }

  async function readRestoredLatest(sessionKey: string, ownsLatest: () => boolean, ownsRecovery: () => boolean,
    pendingCandidates: ReturnType<typeof pendingInputCustodyCandidates>): LatestResult {
    try {
      const narrationRequest = hydrateSharedNarration(sessionKey, ownsLatest, 'latest');
      const newestPage = () => client.history(sessionKey, 80, 0, 'latest');
      const payload = await newestPage(); if (!ownsLatest()) return;
      const narration = await narrationRequest; if (!narration || !ownsLatest()) return;
      const completed = await readLatestHistoryWindow({ ...latestReadInput(sessionKey, ownsLatest, narration, 'latest'), mode: 'refresh', newestPage }, payload);
      if (!completed) return;
      context.latestRecovery?.reset();
      const mountedReview = historyCache.current.restore(sessionKey) ?? [];
      const projected = completed.messages;
      const pendingInputs = completed.pendingInputSnapshot
        ? { snapshot: completed.pendingInputSnapshot, candidates: pendingCandidates }
        : undefined;
      const currentTail = latestTailCache.current.restore(sessionKey) ?? [];
      const publication = latestHistoryRefreshAction(
        projected,
        sessionKey,
        () => latestTailCache.current.restore(sessionKey),
        pendingInputs,
        completed.nativeHistoryFloor,
      );
      const publishedLatest = publication(currentTail);
      const restored = returnToLatestHistory(windowMode.current, publishedLatest, mountedReview);
      if (restored.windowMode === 'latest') resetLatestPagination(completed.cursor);
      windowMode.current = restored.windowMode;
      reviewEntryIntent.current = restored.windowMode === 'latest' ? null : 'fallback';
      historyFailure.current = completed.lookbackProblem ? 'latest' : null;
      setHistoryProblem(completed.lookbackProblem);
      setHistoryMessages(
        sessionKey,
        restored.windowMode === 'latest' ? publication : restored.messages,
        restored.windowMode,
        ownsLatest,
        completed.cursor,
      );
      if (restored.windowMode === 'latest') clearPersistedHistoryReview(sessionKey);
      else persistHistoryReview(sessionKey, restored.messages);
      setCanLoadOlder(canPageOlder(cursor.current, archive.current));
      return publishedLatest;
    } catch (error) {
      if (!ownsLatest()) return undefined;
      const problem = error instanceof Error ? error.message : 'latest history failed';
      historyFailure.current = 'latest';
      setHistoryProblem(problem);
      onDetail(problem);
      context.latestRecovery?.failed(sessionKey, ownsRecovery, publicationAuthority.current!.signal, () => { void loadHistory(sessionKey); });
      return undefined;
    }
  }

  return { loadHistory, restoreLatestHistory };
}

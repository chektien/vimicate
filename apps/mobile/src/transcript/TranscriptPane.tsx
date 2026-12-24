import { TranscriptHistoryRecoveryNotice } from './TranscriptHistoryRecoveryNotice';
import { useCommitActivity } from '../diagnostics/useCommitActivity';
import { useTranscriptListChrome } from './useTranscriptListChrome';
import { TranscriptHistoryOmission } from './TranscriptHistoryOmission';
import { transcriptItemType } from './transcriptItemType';
import { useTranscriptSessionPosition } from './useTranscriptSessionPosition';
import { type SessionTranscriptViewportPosition, type SessionViewportCapture, type SessionViewportEntry } from './sessionTranscriptViewportPosition';
import { transcriptForwardReviewBoundary } from './transcriptForwardReviewBoundary';
import { QuestionTargetScope } from '../questions/QuestionTargetScope';
import { TranscriptDateDivider } from './TranscriptDateDivider';
import { useTranscriptResponseNotice } from './useTranscriptResponseNotice';
import { TranscriptNewResponses } from './TranscriptNewResponses';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { FlashList } from '@shopify/flash-list';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { ApprovalDecision, WorkspaceMessage } from '../workspace/workspaceTypes';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import { TranscriptCursorRow } from './TranscriptCursorRow';
import { TranscriptCursorContext, useTranscriptCursor } from './useTranscriptCursor';
import { projectTranscriptVimState, type TranscriptBuffer, type TranscriptVimState } from './transcriptVim';
import { useTranscriptViewport } from './useTranscriptViewport';
import { transcriptEnclosingGroupFold } from './transcriptEnclosingFold';
import { buildVisibleTranscriptRenderRows, retainStableTranscriptRenderRows, transcriptNavigationSourceRows, transcriptRenderIndexForSourceRow } from './transcriptVisibleRows';
import { transcriptVisibleContentAnchor } from './transcriptViewportPolicy';
import type { TranscriptRevealOwnership } from './transcriptTailFollowPolicy';
import { TRANSCRIPT_BOTTOM_INSET, TRANSCRIPT_HORIZONTAL_INSET } from './transcriptPaneGeometry';
import { TRANSCRIPT_PANE_BORDER_WIDTH } from './transcriptFocusMetrics';
import { retainTranscriptRecyclerTopology } from './transcriptRecyclerTopology';
import { SessionTranscriptFoldCache } from './sessionTranscriptFoldCache';
import { useTranscriptLayoutDiagnostics } from './useTranscriptLayoutDiagnostics';
import { useTranscriptTailPaintBreadcrumb } from './useTranscriptTailPaintBreadcrumb';
import { useOlderHistoryRequestPresentation } from './useOlderHistoryRequestPresentation';
import { transcriptLinkAtVisibleSourceCursor } from './transcriptRenderedCursor';
import type { CompiledMarkdownLine, TranscriptLinkTarget } from './transcriptMarkdown';

export type TranscriptPaneHandle = {
  reveal: (sourceRow: number, force?: boolean, ownership?: TranscriptRevealOwnership, previousSourceRow?: number) => void;
  restoreSessionPosition: (position: SessionTranscriptViewportPosition) => void;
  revealAfterRevision: (sourceRow: number, viewPosition?: number, rowOffset?: number) => void;
  viewPositionForSourceRow: (sourceRow: number) => number | null;
  captureReviewPosition: () => { sourceRow: number; viewPosition: number; rowOffset?: number } | null;
  toggleFold: (messageId: string, revealSourceRow?: number) => void;
  setFoldExpanded: (messageId: string, expanded: boolean, revealSourceRow?: number) => void;
  foldAtSourceRow: (sourceRow: number) => { messageId: string; messageIndex: number; sourceRow: number; expanded: boolean } | null;
  enclosingFoldAtSourceRow: TranscriptPaneHandle['foldAtSourceRow'];
  recoveryAtSourceRow: (sourceRow: number) => { messageId: string; state: NonNullable<WorkspaceMessage['recovery']>['state'] } | null;
  linkAtSourceCursor: (sourceRow: number, sourceColumn: number) => TranscriptLinkTarget | null;
  renderedLineAtSourceRow: (sourceRow: number) => CompiledMarkdownLine | undefined;
  navigationSourceRows: () => readonly number[];
  requestOlderHistory: () => boolean;
  requestNewerHistory: () => boolean;
};

// Memoised: the shell's stable handlers let unrelated shell commits skip the pane.
export const TranscriptPane = memo(forwardRef<TranscriptPaneHandle, {
  sessionEntry?: SessionViewportEntry;
  onSessionRetire?: (datasetKey: string, capture: SessionViewportCapture | null) => void;
  historyLoading?: boolean;
  questionNotice?: string;
  hasNewerHistory?: boolean;
  responseMessages?: WorkspaceMessage[];
  onJumpToLatest?: () => void;
  onLoadNewer?: ((expandedMessageIDs: ReadonlySet<string>, retainedBoundaryMessageID?: string) => unknown | Promise<unknown>) | undefined;
  datasetKey: string;
  messages: WorkspaceMessage[];
  buffer: TranscriptBuffer;
  navigation: TranscriptVimState;
  focused: boolean;
  fontScale: number;
  onFocus: () => void;
  onSelect: (messageIndex: number, lineInMessage: number) => void;
  onNavigationProjection: (expected: TranscriptVimState, projected: TranscriptVimState) => void;
  onViewportReview: (sessionKey: string) => void;
  onApprovalDecision: (message: WorkspaceMessage, decision: ApprovalDecision) => void;
  onRecoverMessage: (messageID: string) => void;
  onOpenMedia: (attachments: NonNullable<WorkspaceMessage['attachments']>, initialID: string) => void;
  canLoadOlder: boolean;
  loadingOlder: boolean;
  historyProblem?: string;
  onLoadOlder: (expandedMessageIDs: ReadonlySet<string>) => unknown | Promise<unknown>;
  onRetryHistory: (expandedMessageIDs: ReadonlySet<string>) => void;
}>(function TranscriptPane({ sessionEntry, onSessionRetire, historyLoading, questionNotice, hasNewerHistory = false, responseMessages, onJumpToLatest, onLoadNewer, datasetKey, messages, buffer, navigation, focused, fontScale, onFocus, onSelect, onNavigationProjection, onViewportReview, onApprovalDecision, onRecoverMessage, onOpenMedia, canLoadOlder, loadingOlder, historyProblem, onLoadOlder, onRetryHistory }, ref) {
  useCommitActivity('commit transcript');
  const newResponses = useTranscriptResponseNotice(datasetKey, responseMessages ?? messages, !navigation.followTail);
  const loadedMessages = useRef(messages);
  useLayoutEffect(() => { loadedMessages.current = messages; }, [messages]);
  const expandedMessageCache = useMemo(() => new SessionTranscriptFoldCache(), []);
  const [foldRevision, setFoldRevision] = useState(0);
  const expandedMessages = useMemo(() => expandedMessageCache.expanded(datasetKey), [datasetKey, expandedMessageCache, foldRevision]);
  const latestActions = { onFocus, onSelect, onNavigationProjection, onApprovalDecision, onRecoverMessage, onOpenMedia, onJumpToLatest, onLoadNewer, onRetryHistory: () => onRetryHistory(expandedMessages), onLoadOlder: () => onLoadOlder(expandedMessages) };
  const actions = useRef(latestActions);
  useLayoutEffect(() => { actions.current = latestActions; });
  const toggleMessageFold = useCallback((messageID: string, _revealSourceRow?: number) => {
    if (expandedMessageCache.toggle(datasetKey, messageID)) setFoldRevision((current) => current + 1);
  }, [datasetKey, expandedMessageCache]);
  const setMessageFoldExpanded = useCallback((messageID: string, expanded: boolean, _revealSourceRow?: number) => {
    if (expandedMessageCache.setExpanded(datasetKey, messageID, expanded)) setFoldRevision((current) => current + 1);
  }, [datasetKey, expandedMessageCache]);
  const rowsRef = useRef<TranscriptRenderRow[]>([]);
  const rows = useMemo(() => retainStableTranscriptRenderRows(rowsRef.current,
    buildVisibleTranscriptRenderRows(messages, expandedMessages)), [expandedMessages, messages]);
  // Imperative input and the visible recycler keep the committed snapshot if
  // React suspends or abandons a newer render. Rendering must not publish it.
  useLayoutEffect(() => { rowsRef.current = rows; }, [rows]);
  // FlashList is memoised and measures every mounted row after its own renders.
  // The shell's closures change on each keystroke, so list props reach them
  // through the committed actions and change only with what the list shows.
  const captureOlderHistoryAnchor = useRef(() => {});
  const loadOlder = useCallback(() => { captureOlderHistoryAnchor.current(); return actions.current.onLoadOlder(); }, []);
  const olderHistory = useOlderHistoryRequestPresentation({ datasetKey, messages, canLoadOlder, loadingOlder, historyProblem, onLoadOlder: loadOlder });
  const recyclerTopologyRef = useRef<TranscriptRenderRow[]>([]);
  const recyclerTopology = useMemo(() => {
    // FlashList owns ordered keys and native cell geometry. Current row
    // presentation travels through extraData instead, so a streaming text
    // revision cannot be mistaken for a recycler data-model mutation.
    const retained = retainTranscriptRecyclerTopology(recyclerTopologyRef.current, rows);
    return retained;
  }, [rows]);
  useLayoutEffect(() => { recyclerTopologyRef.current = recyclerTopology; }, [recyclerTopology]);
  const navigationRows = useMemo(() => transcriptNavigationSourceRows(rows), [rows]);
  const navigationIndexBySourceRow = useMemo(() => new Map(navigationRows.map((sourceRow, index) => [sourceRow, index])), [navigationRows]);
  const navigationRowsRef = useRef(navigationRows);
  useLayoutEffect(() => { navigationRowsRef.current = navigationRows; }, [navigationRows]);
  const projectedNavigation = useMemo(() => projectTranscriptVimState(navigation, buffer, navigationRows), [navigation, buffer, navigationRows]);
  const cursorNavigationIndex = navigationIndexBySourceRow.get(projectedNavigation.cursor.row) ?? 0;
  const { owner: cursor, view: cursorView } = useTranscriptCursor(projectedNavigation, focused, cursorNavigationIndex);
  const [measuredExtent, measureRows] = useReducer((revision: number) => revision + 1, 0);
  useEffect(() => {
    if (projectedNavigation.cursor.row !== navigation.cursor.row
      || (!!navigation.anchor && projectedNavigation.anchor?.row !== navigation.anchor.row)) {
      actions.current.onNavigationProjection(navigation, projectedNavigation);
    }
  }, [navigation, projectedNavigation]);
  // Viewport generation follows the recycler's ordered-key topology. Text-only
  // presentation revisions travel through extraData and must not invalidate
  // FlashList's mounted-cell proof while its native geometry is unchanged.
  const viewportRowKeys = useMemo(() => recyclerTopology.map(row => row.key), [recyclerTopology]);
  const acknowledgeUserReachedEnd = useCallback(() => newResponses.acknowledge(messages), [messages, newResponses.acknowledge]);
  const cursorRenderIndex = transcriptRenderIndexForSourceRow(rows, projectedNavigation.cursor.row);
  const sessionPosition = useTranscriptSessionPosition({ datasetKey, rows, buffer, navigation: projectedNavigation,
    entry: sessionEntry, onRetire: onSessionRetire, historyLoading });
  // TEMPORARY BUG-328 tail-paint breadcrumb. Remove once BUG-328 is resolved.
  const tailPaint = useTranscriptTailPaintBreadcrumb(datasetKey, rows, fontScale, hasNewerHistory);
  const viewport = useTranscriptViewport<TranscriptRenderRow>(datasetKey, recyclerTopology, rows.length, cursorRenderIndex, projectedNavigation.cursor.row, onViewportReview, viewportRowKeys, acknowledgeUserReachedEnd, sessionPosition.options, tailPaint.diagnosticsFor);
  useLayoutEffect(() => { captureOlderHistoryAnchor.current = viewport.captureOlderHistoryAnchor; }, [viewport.captureOlderHistoryAnchor]);
  useEffect(() => {
    if (!olderHistory.refreshing) viewport.retireUnchangedOlderHistoryAnchor();
  }, [olderHistory.refreshing, viewport.retireUnchangedOlderHistoryAnchor]);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const newerAttempt = useRef<object | null>(null);
  useLayoutEffect(() => { newerAttempt.current = null; setLoadingNewer(false); }, [datasetKey]);
  useEffect(() => () => { newerAttempt.current = null; }, []);
  const requestNewerHistory = useCallback(() => {
    const loadNewer = actions.current.onLoadNewer;
    if (!hasNewerHistory || !loadNewer || loadingOlder || newerAttempt.current) return false;
    const attempt = {}; newerAttempt.current = attempt; setLoadingNewer(true);
    const anchor = viewport.captureReviewAnchor('start');
    const retainedBoundaryMessageID = transcriptForwardReviewBoundary(messages,
      anchor ? rowsRef.current[anchor.row]?.messageIndex : undefined, expandedMessages);
    viewport.captureOlderHistoryAnchor();
    void Promise.resolve().then(() => loadNewer(expandedMessages, retainedBoundaryMessageID)).then(async result => {
      if (result && typeof result === 'object' && 'publication' in result) await result.publication;
    }).catch(() => undefined).finally(() => {
      if (newerAttempt.current !== attempt) return;
      newerAttempt.current = null; setLoadingNewer(false); viewport.retireUnchangedOlderHistoryAnchor();
    });
    return true;
  }, [messages, expandedMessages, hasNewerHistory, loadingOlder, viewport.captureReviewAnchor, viewport.captureOlderHistoryAnchor, viewport.retireUnchangedOlderHistoryAnchor]);
  const onCommitLayoutEffect = useTranscriptLayoutDiagnostics(datasetKey, recyclerTopology, rows, viewport.list);
  const onTranscriptLayoutCommit = useCallback(() => {
    viewport.onOlderHistoryLayoutCommit();
    onCommitLayoutEffect();
    tailPaint.layoutCommit(viewport.list.current);
  }, [onCommitLayoutEffect, tailPaint, viewport.list, viewport.onOlderHistoryLayoutCommit]);
  const gutterWidth = Math.max(42 * fontScale, String(Math.max(1, buffer.lines.length)).length * 8 * fontScale + 12);
  const revealSourceRow = useCallback((sourceRow: number, force = false, ownership: TranscriptRevealOwnership = 'review', previousSourceRow?: number) => {
    const target = transcriptRenderIndexForSourceRow(rowsRef.current, sourceRow);
    if (ownership === 'review' && previousSourceRow !== undefined
      && sourceRow >= previousSourceRow && target === rowsRef.current.length - 1) {
      newResponses.acknowledge(loadedMessages.current);
    }
    viewport.reveal(
      target,
      force,
      ownership,
      previousSourceRow === undefined ? undefined : transcriptRenderIndexForSourceRow(rowsRef.current, previousSourceRow),
    );
  }, [viewport.reveal, newResponses.acknowledge]);
  const revealSourceRowAfterRevision = useCallback((sourceRow: number, viewPosition?: number, rowOffset?: number) => {
    viewport.revealAfterRevision(transcriptRenderIndexForSourceRow(rowsRef.current, sourceRow), viewPosition, rowOffset);
  }, [viewport.revealAfterRevision]);
  const viewPositionForSourceRow = useCallback((sourceRow: number) => viewport.viewPositionForRow(transcriptRenderIndexForSourceRow(rowsRef.current, sourceRow)), [viewport.viewPositionForRow]);
  const listExtraData = useMemo(() => ({ cursor, measuredExtent, rowGeneration: rows, boundaryMessageIDs: olderHistory.boundaryMessageIDs }), [cursor, measuredExtent, rows, olderHistory.boundaryMessageIDs]);
  const itemType = useCallback((_item: TranscriptRenderRow, index: number) => transcriptItemType(rows[index]), [rows]);
  const keyExtractor = useCallback((item: TranscriptRenderRow) => item.key, []);
  const chrome = useTranscriptListChrome({ actions, questionNotice, loadingOlder, loadingNewer, historyProblem, canLoadOlder, hasNewerHistory,
    canJumpToLatest: Boolean(onJumpToLatest), canLoadNewer: Boolean(onLoadNewer), requestOlderHistory: olderHistory.request, requestNewerHistory,
    fontScale, date: rows[0]?.chronology.dividerLabel, omission: Boolean(rows[0]?.message.historyOmission) });
  const renderRow = useCallback(({ index }: { item: TranscriptRenderRow; index: number }) => {
    const item = rows[index];
    if (!item) return null;
    const content = <TranscriptCursorRow
      cursor={cursor}
      rendered={cursorView}
      row={item}
      followingDateLabel={rows[index + 1]?.firstInMessage ? rows[index + 1]?.chronology.dividerLabel : undefined}
      fontScale={fontScale}
      gutterWidth={gutterWidth}
      sourceNavigationIndex={index}
      onExtentChange={measureRows}
      onPress={() => { viewport.holdReviewAnchor(item.fold ? 'fold' : 'navigation'); actions.current.onFocus(); actions.current.onSelect(item.messageIndex, item.lineInMessage); if (item.fold) toggleMessageFold(item.foldKey ?? item.message.id, item.sourceRow); }}
      onToggleFold={() => { actions.current.onSelect(item.messageIndex, item.lineInMessage); viewport.holdReviewAnchor(); toggleMessageFold(item.foldKey ?? item.message.id, item.sourceRow); }}
      onApprovalDecision={(decision) => actions.current.onApprovalDecision(item.message, decision)}
      onRecoverMessage={() => actions.current.onRecoverMessage(item.message.id)}
      onOpenMedia={(initialID) => { if (item.message.attachments) actions.current.onOpenMedia(item.message.attachments, initialID); }}
    />;
    const source = item.lastInMessage && (item.message.question || item.message.asyncQuestion)
      ? <QuestionTargetScope key={`${datasetKey}:${item.key}`} cancel={viewport.cancelRegionReveal} capture={() => viewport.captureRegionPosition(index)} reveal={region => viewport.revealRegion(index, region)}>{content}</QuestionTargetScope>
      : content;
    // Like day separators, the load boundary trails the preceding cell so
    // inserting it never moves the retained text within its cell.
    const following = rows[index + 1];
    const omission = following?.firstInMessage && !following.toolGroupDepth && following.message.historyOmission;
    const continuation = omission ? <TranscriptHistoryOmission fontScale={fontScale} onLoadOlder={olderHistory.request} /> : null;
    const boundary = following?.firstInMessage && olderHistory.boundaryMessageIDs.includes(following.message.id);
    return <View style={index === rows.length - 1 && !hasNewerHistory ? styles.tailCell : undefined}>{boundary
      ? <>{source}{continuation}<TranscriptDateDivider label="Previously loaded" accessibilityLabel="Older history boundary" fontScale={fontScale} /></>
      : continuation ? <>{source}{continuation}</> : source}</View>;
    // The cursor is absent on purpose. Mounted rows read it themselves, and a
    // render for any other reason takes the cursor of its own commit.
  }, [datasetKey, hasNewerHistory, cursor, fontScale, gutterWidth, olderHistory.request, olderHistory.boundaryMessageIDs, rows, toggleMessageFold, viewport.holdReviewAnchor, viewport.cancelRegionReveal, viewport.captureRegionPosition, viewport.revealRegion]);
  useImperativeHandle(ref, () => ({
    reveal: revealSourceRow,
    revealAfterRevision: revealSourceRowAfterRevision,
    restoreSessionPosition: anchor => sessionPosition.restore(anchor, viewport.revealAfterRevision),
    viewPositionForSourceRow,
    captureReviewPosition: () => {
      const anchor = viewport.captureSessionReviewAnchor();
      if (!anchor) return null;
      const row = rowsRef.current[anchor.row];
      return row ? { sourceRow: row.sourceRow, viewPosition: 0, rowOffset: anchor.rowOffset } : null;
    },
    toggleFold: (messageId, sourceRow) => { viewport.holdReviewAnchor(); toggleMessageFold(messageId, sourceRow); },
    setFoldExpanded: (messageId, expanded, sourceRow) => { viewport.holdReviewAnchor(); setMessageFoldExpanded(messageId, expanded, sourceRow); },
    foldAtSourceRow: (sourceRow) => {
      const row = rowsRef.current[transcriptRenderIndexForSourceRow(rowsRef.current, sourceRow)];
      return row?.fold ? { messageId: row.foldKey ?? row.message.id, messageIndex: row.messageIndex, sourceRow: row.sourceRow, expanded: row.fold.expanded } : null;
    },
    enclosingFoldAtSourceRow: (sourceRow) => transcriptEnclosingGroupFold(rowsRef.current, sourceRow),
    recoveryAtSourceRow: (sourceRow) => {
      const row = rowsRef.current[transcriptRenderIndexForSourceRow(rowsRef.current, sourceRow)];
      return row?.message.recovery ? { messageId: row.message.id, state: row.message.recovery.state } : null;
    },
    renderedLineAtSourceRow: (sourceRow) => rowsRef.current.find((row) => row.sourceRow === sourceRow)?.compiled,
    linkAtSourceCursor: (sourceRow, sourceColumn) => transcriptLinkAtVisibleSourceCursor(rowsRef.current, sourceRow, sourceColumn),
    navigationSourceRows: () => navigationRowsRef.current,
    requestOlderHistory: olderHistory.request,
    requestNewerHistory,
  }), [sessionPosition, viewport.revealAfterRevision, olderHistory.request, requestNewerHistory, revealSourceRow, revealSourceRowAfterRevision, setMessageFoldExpanded, toggleMessageFold, viewPositionForSourceRow, viewport.holdReviewAnchor, viewport.captureSessionReviewAnchor]);
  return (
    <Pressable accessible={false} onPress={onFocus} style={[styles.root, focused && styles.focused]}>
      <View style={styles.viewport}><TranscriptCursorContext value={cursorView}><FlashList scrollsToTop={false}
        // A session-keyed recycler cannot retain a foreign native offset.
        // The session owner performs the one source-position restoration.
        key={datasetKey}
        initialScrollIndex={sessionPosition.index}
        ref={viewport.list}
        data={recyclerTopology}
        extraData={listExtraData}
        keyExtractor={keyExtractor}
        getItemType={itemType}
        drawDistance={1_200}
        maintainVisibleContentPosition={transcriptVisibleContentAnchor}
        onLayout={viewport.onLayout}
        onScroll={viewport.onScroll}
        onScrollBeginDrag={viewport.onScrollBeginDrag}
        onScrollEndDrag={viewport.onScrollEndDrag}
        onMomentumScrollBegin={viewport.onMomentumScrollBegin}
        onMomentumScrollEnd={viewport.onMomentumScrollEnd}
        onViewableItemsChanged={viewport.onViewableItemsChanged}
        scrollEventThrottle={32}
        onContentSizeChange={viewport.onContentSizeChange}
        onCommitLayoutEffect={onTranscriptLayoutCommit}
        onRefresh={canLoadOlder || (loadingOlder && !loadingNewer) ? olderHistory.request : undefined}
        refreshing={olderHistory.refreshing && !loadingNewer}
        contentContainerStyle={styles.content}
        ListHeaderComponent={chrome.header}
        ListFooterComponent={chrome.footer}
        renderItem={renderRow}
        ListEmptyComponent={chrome.empty}
      /></TranscriptCursorContext>
      {olderHistory.status ? <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`Older history status: ${olderHistory.status}`} pointerEvents="none" style={styles.historyFeedback}><Text style={styles.historyFeedbackText}>{olderHistory.status}</Text></View> : null}
      {!focused ? <View pointerEvents="none" style={styles.dim} /> : null}
      {(hasNewerHistory || newResponses.visible) && onJumpToLatest ? <TranscriptNewResponses onPress={onJumpToLatest} history={!newResponses.visible} /> : null}</View>
      <TranscriptHistoryRecoveryNotice key={datasetKey} fontScale={fontScale} loading={!!historyLoading && !loadingOlder} />
    </Pressable>
  );
}));

const styles = StyleSheet.create({
  viewport: { flex: 1, minHeight: 0 },
  // Focus changes colour only. A border-width change alters the FlashList
  // content width, rewraps long rows, and can move its retained anchor.
  root: { flex: 1, minHeight: 0, backgroundColor: colors.canvas, borderWidth: TRANSCRIPT_PANE_BORDER_WIDTH, borderColor: colors.border }, focused: { borderColor: colors.activeAccent }, content: { paddingHorizontal: TRANSCRIPT_HORIZONTAL_INSET }, tailCell: { paddingBottom: TRANSCRIPT_BOTTOM_INSET }, historyFeedback: { position: 'absolute', top: 0, left: 0, right: 0, minHeight: 34, alignItems: 'center', justifyContent: 'center', zIndex: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.canvas, paddingHorizontal: 8, paddingVertical: 4 }, historyFeedbackText: { color: colors.yellow, fontFamily: type.mono, fontSize: 9, fontWeight: '700' }, dim: { position: 'absolute', inset: 0, backgroundColor: 'rgba(29,32,33,0.18)' },
});

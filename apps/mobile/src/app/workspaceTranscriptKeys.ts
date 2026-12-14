import type { Dispatch, RefObject, SetStateAction } from 'react';
import VimicateEditor, { type HardwareKeyEvent } from '../../modules/vimicate-editor';
import type { useGatewayWorkspace } from '../gateway/useGatewayWorkspace';
import { normalizedHardwareKey } from '../keyboard/hardwareKey';
import { insertPromptHandoff, type PromptState } from '../prompt/vimPromptCore';
import { routeTranscriptQuestionKey } from '../questions/transcriptQuestionNavigation';
import type { TranscriptBuffer } from '../transcript/transcriptBuffer';
import { composeTranscriptHandoff } from '../transcript/transcriptHandoff';
import { requestsNewerTranscriptAtReviewBottom, requestsOlderTranscriptAtReviewTop } from '../transcript/transcriptHistoryLoadKey';
import { transcriptDisclosureCommandForKey, transcriptFoldLineInMessage } from '../transcript/transcriptFoldCommand';
import { handleTranscriptKeyWithDiagnostics as handleTranscriptKey } from '../transcript/transcriptKeyDiagnostics';
import type { TranscriptLinkOpener } from '../transcript/TranscriptLinkOpener';
import type { TranscriptPaneHandle } from '../transcript/TranscriptPane';
import { focusTranscriptMessage, focusedTranscriptLine, transcriptLineAt, type TranscriptHandoffVariant, type TranscriptVimState } from '../transcript/transcriptVim';
import type { WorkspaceFocus } from '../workspace/focusRouting';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

type Gateway = ReturnType<typeof useGatewayWorkspace>;

/** The shell state a transcript-pane key reads and writes. AppShell stays the
 * single hardware-key router and calls this only for the focused transcript. */
export type WorkspaceTranscriptKeyContext = {
  activeTranscriptBufferRef: RefObject<TranscriptBuffer>;
  transcriptNavigationRef: RefObject<TranscriptVimState>;
  transcript: RefObject<TranscriptPaneHandle | null>;
  messages: readonly WorkspaceMessage[];
  setTranscriptNavigation: Dispatch<SetStateAction<TranscriptVimState>>;
  gateway: Pick<Gateway, 'questions' | 'asyncQuestions' | 'recoverMessage'>;
  launchWorkspaceTask: (task: () => unknown | Promise<unknown>, fallback: string) => void;
  linkOpener: TranscriptLinkOpener;
  restoreLatestHistory: () => void;
  beginSearch: (scope: WorkspaceFocus) => void;
  setPrompt: Dispatch<SetStateAction<PromptState>>;
  setVimStatus: (status: string) => void;
  focus: (target: WorkspaceFocus) => void;
};

export function routeWorkspaceTranscriptKey(event: HardwareKeyEvent, context: WorkspaceTranscriptKeyContext) {
  const { activeTranscriptBufferRef, transcriptNavigationRef, transcript, messages, setTranscriptNavigation, gateway, launchWorkspaceTask, linkOpener, restoreLatestHistory, beginSearch, setPrompt, setVimStatus } = context;
  const buffer = activeTranscriptBufferRef.current;
  if (routeTranscriptQuestionKey({ buffer, navigation: transcriptNavigationRef.current, sourceRows: transcript.current?.navigationSourceRows() ?? [], messages, event, select: setTranscriptNavigation, reveal: row => transcript.current?.revealAfterRevision(row, 0),
    handle: (message, key, entry) => message.question ? gateway.questions.handleKey(message.question, key, entry) : gateway.asyncQuestions?.handleKey(message, key, entry) ?? false })) return;
  const normalizedKey = normalizedHardwareKey(event);
  const cleanNormalState = !transcriptNavigationRef.current.pending
    && !transcriptNavigationRef.current.count
    && !transcriptNavigationRef.current.visualMode;
  if (requestsOlderTranscriptAtReviewTop(
    event,
    transcriptNavigationRef.current.cursor.row,
    transcript.current?.navigationSourceRows() ?? [],
    cleanNormalState,
  ) && transcript.current?.requestOlderHistory()) return;
  if (requestsNewerTranscriptAtReviewBottom(event, transcriptNavigationRef.current.cursor.row, transcript.current?.navigationSourceRows() ?? [], cleanNormalState) && transcript.current?.requestNewerHistory()) return;
  const fold = transcript.current?.foldAtSourceRow(transcriptNavigationRef.current.cursor.row);
  const recovery = transcript.current?.recoveryAtSourceRow(transcriptNavigationRef.current.cursor.row);
  const disclosure = transcriptDisclosureCommandForKey(transcriptNavigationRef.current, event, fold, recovery);
  if (disclosure?.type === 'fold') {
    const next = focusTranscriptMessage(buffer, transcriptNavigationRef.current, disclosure.target.messageIndex, transcriptFoldLineInMessage(buffer, disclosure.target.messageIndex, disclosure.target.sourceRow));
    setTranscriptNavigation(next);
    transcript.current?.setFoldExpanded(disclosure.target.messageId, disclosure.expanded, disclosure.target.sourceRow);
    return;
  }
  if (disclosure?.type === 'recover') { launchWorkspaceTask(() => gateway.recoverMessage(disclosure.messageId), 'message recovery failed'); return; }
  if (normalizedKey === 'enter' && !event.shift && !event.control && !event.command && !event.option && cleanNormalState) { const cursor = transcriptNavigationRef.current.cursor; const link = transcript.current?.linkAtSourceCursor(cursor.row, cursor.column); if (link) { void linkOpener.openLink(link); return; } }
  if (normalizedKey === 'G' && !transcriptNavigationRef.current.pending && !transcriptNavigationRef.current.count) restoreLatestHistory();
  const previousNavigation = transcriptNavigationRef.current; const result = handleTranscriptKey(buffer, previousNavigation, event, transcript.current?.navigationSourceRows(), transcript.current?.renderedLineAtSourceRow);
  setTranscriptNavigation(result.state);
  if (result.effect.type === 'start-search') beginSearch('transcript');
  if (result.effect.type === 'yank' && result.effect.text) {
    setPrompt((current) => ({ ...current, register: result.effect.type === 'yank' ? result.effect.text : current.register, registerKind: result.effect.type === 'yank' ? 'character' : current.registerKind }));
    VimicateEditor.setClipboardText(result.effect.text);
    setVimStatus(`${result.effect.text.split('\n').length} line${result.effect.text.includes('\n') ? 's' : ''} yanked`);
  }
  if (result.effect.type === 'toggle-fold') {
    const line = transcriptLineAt(buffer, result.state.cursor.row);
    const target = transcript.current?.foldAtSourceRow(result.state.cursor.row);
    // A line with no fold of its own closes the open group around it, and the cursor moves to that header.
    const group = target ? null : transcript.current?.enclosingFoldAtSourceRow(result.state.cursor.row);
    if (group) {
      setTranscriptNavigation(focusTranscriptMessage(buffer, result.state, group.messageIndex, 0));
      transcript.current?.setFoldExpanded(group.messageId, false, group.sourceRow);
      // The cursor's old row folds away, so the header is what stays in view, and review keeps it there.
      transcript.current?.reveal(group.sourceRow, false, 'review', previousNavigation.cursor.row);
      return;
    } else {
      if (line?.messageId === result.effect.messageId) {
        setTranscriptNavigation(focusTranscriptMessage(buffer, result.state, line.messageIndex, transcriptFoldLineInMessage(buffer, line.messageIndex, target?.sourceRow ?? result.state.cursor.row)));
      }
      transcript.current?.toggleFold(target?.messageId ?? result.effect.messageId, result.state.cursor.row);
    }
  }
  if (result.effect.type === 'handoff') handoffResponse(result.effect.variant, context);
  if (result.handled && !result.state.pending && !result.state.count) transcript.current?.reveal(result.state.cursor.row, false, result.state.followTail ? 'tail' : 'review', previousNavigation.cursor.row);
}

function handoffResponse(variant: TranscriptHandoffVariant, { activeTranscriptBufferRef, transcriptNavigationRef, messages, setPrompt, setVimStatus, focus }: WorkspaceTranscriptKeyContext) {
  const buffer = activeTranscriptBufferRef.current;
  const navigation = transcriptNavigationRef.current;
  const line = focusedTranscriptLine(buffer, navigation);
  const message = line ? messages[line.messageIndex] : null;
  if (!line || !message) return;
  const payload = composeTranscriptHandoff(message, line.lineInMessage, navigation.cursor.column, variant);
  setPrompt((current) => insertPromptHandoff(current, payload.text, payload.caretOffset));
  setVimStatus(payload.shape === 'quoted' ? 'quoted text handed to prompt' : `${payload.shape} response handed to prompt`);
  focus('prompt');
}

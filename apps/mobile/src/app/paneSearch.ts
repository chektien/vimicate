import { findTextSearchMatch } from '../search/paneSearch';
import { movePromptSearchCursor, type PromptState } from '../prompt/vimPromptCore';
import { applyTranscriptSearch, type TranscriptVimState } from '../transcript/transcriptVim';
import { transcriptLineAt, type TranscriptBuffer } from '../transcript/transcriptBuffer';
import type { QuestionRecord } from '../questions/questionTypes';

export type PaneSearchScope = 'projects' | 'prompt' | 'transcript';
export type PaneSearchContext = {
  setStatus: (status: string) => void;
  revealProject: (query: string, direction: 1 | -1) => { matched: boolean };
  prompt: () => PromptState;
  setPrompt: (update: (current: PromptState) => PromptState) => void;
  transcriptBuffer: () => TranscriptBuffer;
  transcriptNavigation: () => TranscriptVimState;
  navigationRows: () => readonly number[] | undefined;
  setTranscriptNavigation: (state: TranscriptVimState) => void;
  revealTranscriptRow: (row: number) => void;
  /** A match on a pending question card enters its prompt section on the matching option. */
  focusQuestionMatch: (record: QuestionRecord, query: string) => void;
};

/** One `/`, `?`, `n` or `N` step in the focused pane. The shell keeps the remembered queries. */
export function runPaneSearch(scope: PaneSearchScope, query: string, direction: 1 | -1, context: PaneSearchContext) {
  const report = (matched: boolean) => context.setStatus(matched ? `/${query}` : `pattern not found: ${query}`);
  if (scope === 'projects') { report(context.revealProject(query, direction).matched); return; }
  if (scope === 'prompt') {
    const prompt = context.prompt();
    const cursor = findTextSearchMatch(prompt.text, query, prompt.visualCursor ?? prompt.selection.end, direction);
    if (cursor !== null) context.setPrompt((current) => movePromptSearchCursor(current, cursor));
    report(cursor !== null);
    return;
  }
  const buffer = context.transcriptBuffer();
  const result = applyTranscriptSearch(buffer, context.transcriptNavigation(), query, direction, context.navigationRows());
  context.setTranscriptNavigation(result.state);
  if (result.matched) {
    const row = result.state.cursor.row;
    context.revealTranscriptRow(row);
    const question = buffer.messages?.[transcriptLineAt(buffer, row)?.messageIndex ?? -1]?.question;
    // A visual selection keeps the transcript's coordinates, as j does inside it.
    if (question && !result.state.visualMode) context.focusQuestionMatch(question, query);
  }
  report(result.matched);
}

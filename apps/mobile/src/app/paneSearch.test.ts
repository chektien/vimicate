import { describe, expect, it, vi } from 'vitest';
import { questionMessages } from '../gateway/gatewayQuestions';
import type { QuestionRecord } from '../questions/questionTypes';
import { createTranscriptBuffer } from '../transcript/transcriptBuffer';
import { createTranscriptVimState, type TranscriptVimState } from '../transcript/transcriptVim';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { runPaneSearch, type PaneSearchContext } from './paneSearch';

// Synthetic fixtures only.
const base: WorkspaceMessage[] = [{ id: 'a1', role: 'assistant', text: 'Synthetic reply before the card', sessionKey: 's', timestamp: '1' }];
const card: QuestionRecord = { id: 'q', sessionKey: 's', createdAtMs: 2, expiresAtMs: Number.MAX_SAFE_INTEGER, status: 'pending',
  questions: [{ questionId: 'r', header: 'Review', question: 'Does the synthetic change look right?', options: [{ label: 'Looks good' }, { label: 'Review later' }] }] };

function harness(visual = false) {
  const buffer = createTranscriptBuffer(questionMessages(base, [card]));
  let navigation: TranscriptVimState = { ...createTranscriptVimState(buffer), cursor: { row: 0, column: 0 }, ...(visual ? { visualMode: 'line' as const, anchor: { row: 0, column: 0 } } : {}) };
  const context: PaneSearchContext = {
    setStatus: vi.fn(), revealProject: () => ({ matched: false }), prompt: () => { throw new Error('unused'); }, setPrompt: vi.fn(),
    transcriptBuffer: () => buffer, transcriptNavigation: () => navigation, navigationRows: () => undefined,
    setTranscriptNavigation: (next) => { navigation = next; }, revealTranscriptRow: vi.fn(), focusQuestionMatch: vi.fn(),
  };
  return { context, navigation: () => navigation, buffer };
}

describe('transcript pane search into question cards', () => {
  it('lands on the card and asks the question owner to enter it at the match', () => {
    const test = harness();
    runPaneSearch('transcript', 'review la', 1, test.context);
    expect(test.navigation().cursor.row).toBe(test.buffer.firstRowByMessage[1]);
    expect(test.context.focusQuestionMatch).toHaveBeenCalledWith(card, 'review la');
    expect(test.context.setStatus).toHaveBeenCalledWith('/review la');
  });

  it('never enters a card from a visual selection', () => {
    const test = harness(true);
    runPaneSearch('transcript', 'review la', 1, test.context);
    expect(test.navigation().visualMode).toBe('line');
    expect(test.context.focusQuestionMatch).not.toHaveBeenCalled();
  });

  it('reports a miss without entering anything', () => {
    const test = harness();
    runPaneSearch('transcript', 'absent synthetic phrase', 1, test.context);
    expect(test.context.focusQuestionMatch).not.toHaveBeenCalled();
    expect(test.context.setStatus).toHaveBeenCalledWith('pattern not found: absent synthetic phrase');
  });
});

import { describe, expect, it, vi } from 'vitest';
vi.mock('../../modules/vimicate-editor', () => ({ default: { setClipboardText: vi.fn() } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordViewportDiagnostic: vi.fn() }));
import type { HardwareKeyEvent } from '../../modules/vimicate-editor';
import { projectTranscriptDisplayGroups } from '../transcript/transcriptDisplayProjection';
import { transcriptEnclosingGroupFold } from '../transcript/transcriptEnclosingFold';
import { buildVisibleTranscriptRenderRows, transcriptNavigationSourceRows, transcriptRenderIndexForSourceRow } from '../transcript/transcriptVisibleRows';
import { createTranscriptBuffer, createTranscriptVimState, type TranscriptVimState } from '../transcript/transcriptVim';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { routeWorkspaceTranscriptKey, type WorkspaceTranscriptKeyContext } from './workspaceTranscriptKeys';

const key = (value: string): HardwareKeyEvent => ({ key: value, shift: false, control: false, option: false, command: false });
const speech = (id: string, text: string): WorkspaceMessage => ({ id, role: 'assistant', text, voiceSpoken: true, voiceTranscript: true });

function harness(expanded: string[], cursorRow: number, followTail: boolean) {
  const messages = projectTranscriptDisplayGroups([{ id: 'asked', role: 'user', text: 'What is the plan?' }, speech('one', 'first\nsecond'), speech('two', 'third')]);
  const buffer = createTranscriptBuffer(messages);
  const rows = buildVisibleTranscriptRenderRows(messages, new Set(expanded));
  const navigation = { current: { ...createTranscriptVimState(buffer), cursor: { row: cursorRow, column: 0 }, followTail } as TranscriptVimState };
  const handle = {
    foldAtSourceRow: (sourceRow: number) => {
      const row = rows[transcriptRenderIndexForSourceRow(rows, sourceRow)];
      return row?.fold ? { messageId: row.foldKey ?? row.message.id, messageIndex: row.messageIndex, sourceRow: row.sourceRow, expanded: row.fold.expanded } : null;
    },
    enclosingFoldAtSourceRow: (sourceRow: number) => transcriptEnclosingGroupFold(rows, sourceRow),
    recoveryAtSourceRow: () => null, navigationSourceRows: () => transcriptNavigationSourceRows(rows), renderedLineAtSourceRow: () => undefined,
    linkAtSourceCursor: () => null, requestOlderHistory: () => false, requestNewerHistory: () => false,
    reveal: vi.fn(), revealAfterRevision: vi.fn(), toggleFold: vi.fn(), setFoldExpanded: vi.fn(),
  };
  const context = {
    activeTranscriptBufferRef: { current: buffer }, transcriptNavigationRef: navigation, transcript: { current: handle }, messages,
    setTranscriptNavigation: (next: TranscriptVimState | ((state: TranscriptVimState) => TranscriptVimState)) => { navigation.current = typeof next === 'function' ? next(navigation.current) : next; },
    gateway: { questions: { handleKey: () => false }, asyncQuestions: { handleKey: () => false }, recoverMessage: vi.fn() },
    launchWorkspaceTask: vi.fn(), linkOpener: { openLink: vi.fn() }, restoreLatestHistory: vi.fn(), beginSearch: vi.fn(),
    setPrompt: vi.fn(), setVimStatus: vi.fn(), focus: vi.fn(),
  } as unknown as WorkspaceTranscriptKeyContext;
  const press = (...keys: string[]) => keys.forEach((value) => routeWorkspaceTranscriptKey(key(value), context));
  return { handle, navigation, press, rows, buffer };
}

describe('transcript fold keys on a Voice transcript', () => {
  // Source rows: 0 asked, 1 header, 2 and 3 the first reply, 4 the second reply.
  it.each([[3, false], [4, false], [4, true]])('za on spoken row %i closes the transcript and reveals its header for review (following the tail: %s)', (row, followTail) => {
    const { handle, navigation, press } = harness(['voice-group:one'], row, followTail);
    press('z', 'a');
    expect(handle.setFoldExpanded).toHaveBeenCalledTimes(1);
    expect(handle.setFoldExpanded).toHaveBeenCalledWith('voice-group:one', false, 1);
    expect(handle.toggleFold).not.toHaveBeenCalled();
    expect(navigation.current.cursor.row).toBe(1);
    expect(navigation.current.followTail).toBe(false);
    // One reveal, of the header, owned by review. Never the row that just folded away, and never the tail.
    expect(handle.reveal.mock.calls).toEqual([[1, false, 'review', row]]);
    expect(handle.reveal.mock.calls.some(([sourceRow]) => sourceRow === row)).toBe(false);
    expect(handle.reveal.mock.calls.some(([, , ownership]) => ownership === 'tail')).toBe(false);
  });

  it('za on the header itself still toggles the header', () => {
    const { handle, press } = harness(['voice-group:one'], 1, false);
    press('z', 'a');
    expect(handle.toggleFold).toHaveBeenCalledWith('voice-group:one', 1);
    expect(handle.setFoldExpanded).not.toHaveBeenCalled();
  });

  it('za on an ordinary line outside any group keeps its existing toggle', () => {
    const { handle, press } = harness(['voice-group:one'], 0, false);
    press('z', 'a');
    expect(handle.toggleFold).toHaveBeenCalledWith('asked', 0);
    expect(handle.setFoldExpanded).not.toHaveBeenCalled();
  });
});

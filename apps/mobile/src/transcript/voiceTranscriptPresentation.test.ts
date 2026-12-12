import { describe, expect, it } from 'vitest';
import { colors } from '../theme/tokens';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { transcriptMessageMarker, transcriptMessagePresentation } from './transcriptPresentation';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';

const said = (id: string, role: 'user' | 'assistant'): WorkspaceMessage => ({ id, role, text: id, sessionKey: 's', voiceSpoken: true });

describe('Live Voice lines in the shared transcript', () => {
  it('read as commentary rows with the voice glyph, green for you and blue for the voice, with no prompt band', () => {
    expect(transcriptMessagePresentation(said('you', 'user'))).toEqual({ marker: '≋', tone: colors.activeAccent, tier: 'conversation', conversation: true, user: false });
    expect(transcriptMessagePresentation(said('voice', 'assistant'))).toEqual({ marker: '≋', tone: colors.blue, tier: 'conversation', conversation: true, user: false });
    expect(transcriptMessageMarker(said('you', 'user'))).toBe('≋');
  });

  it('leave typed turns and other roles unchanged', () => {
    expect(transcriptMessagePresentation({ role: 'user' }).marker).toBe('❯');
    expect(transcriptMessagePresentation({ role: 'user' }).user).toBe(true);
    expect(transcriptMessagePresentation({ role: 'narration', voiceSpoken: true }).marker).toBe('※');
  });

  it('stay inline in order between typed turns rather than folding away', () => {
    const rows = buildVisibleTranscriptRenderRows([{ id: 'typed', role: 'user', text: 'typed' }, said('Test', 'user'), said("I'm here.", 'assistant'), { id: 'answer', role: 'assistant', text: 'answer' }], new Set());
    expect(rows.map(row => [row.compiled.source, row.presentation.marker])).toEqual([['typed', '❯'], ['Test', '≋'], ["I'm here.", '≋'], ['answer', '']]);
  });
});

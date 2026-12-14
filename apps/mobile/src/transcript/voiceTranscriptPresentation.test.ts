import { describe, expect, it } from 'vitest';
import { colors } from '../theme/tokens';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { transcriptMessageMarker, transcriptMessagePresentation } from './transcriptPresentation';
import { buildVisibleTranscriptRenderRows, transcriptNavigationSourceRows, transcriptRenderIndexForSourceRow } from './transcriptVisibleRows';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { transcriptEnclosingGroupFold } from './transcriptEnclosingFold';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';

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

  // A provider-owned call records the backing agent's answer and the voice
  // model's spoken rendition of it as two assistant rows.
  describe('provider-owned assistant speech', () => {
    const speech = (id: string, text = id): WorkspaceMessage => ({ ...said(id, 'assistant'), text, voiceTranscript: true });
    const answer: WorkspaceMessage = { id: 'answer', role: 'assistant', text: 'The plan has three steps.', sessionKey: 's' };
    const consult = [said('What is the plan?', 'user'), speech('filler', 'Let me check.'), answer, speech('rendition', 'The plan has three steps, roughly.\nFirst one.')];
    const shown = (messages: WorkspaceMessage[], expanded: string[] = [], previous?: WorkspaceMessage[]) => buildVisibleTranscriptRenderRows(projectTranscriptDisplayGroups(messages, previous), new Set(expanded));
    const text = (rows: ReturnType<typeof shown>) => rows.map(row => row.compiled.source);

    it('shows the backing answer once and folds each spoken run under a collapsed Voice transcript header', () => {
      const rows = shown(consult);
      expect(rows.map(row => [row.key, row.compiled.source, row.presentation.marker])).toEqual([
        ['What is the plan?:0', 'What is the plan?', '≋'],
        ['voice-group:filler:fold', 'Voice transcript · 1 line', '≋'],
        ['answer:0', 'The plan has three steps.', ''],
        ['voice-group:rendition:fold', 'Voice transcript · 2 lines', '≋'],
      ]);
      expect(rows.map(row => row.fold?.expanded)).toEqual([undefined, false, undefined, false]);
      expect(rows.filter(row => row.compiled.source.includes('three steps'))).toHaveLength(1);
      expect(rows[1]!.message).toMatchObject({ role: 'tool', toolGroup: { count: 1, lastMessageId: 'filler', kind: 'voice' } });
    });

    it('keeps the folded speech inside its header for the cursor and search, and opens it in place', () => {
      const collapsed = shown(consult)[3]!;
      expect(collapsed).toMatchObject({ sourceRow: 4, lastSourceRowInMessage: 6, firstInMessage: true, lastInMessage: true });
      const rows = shown(consult, ['voice-group:rendition']);
      expect(rows.slice(3).map(row => [row.key, row.compiled.source, row.sourceRow, row.fold?.expanded, row.toolGroupDepth])).toEqual([
        ['voice-group:rendition:fold', 'Voice transcript · 2 lines', 4, true, undefined],
        ['rendition:0', 'The plan has three steps, roughly.', 5, undefined, 1],
        ['rendition:1', 'First one.', 6, undefined, 1],
      ]);
      expect(rows[1]!.fold?.expanded).toBe(false);
      // Folded lines are not cursor stops, and a position inside them resolves to their header.
      expect(transcriptNavigationSourceRows(shown(consult))).toEqual([0, 1, 3, 4]);
      expect(transcriptRenderIndexForSourceRow(shown(consult), 6)).toBe(3);
      expect(transcriptNavigationSourceRows(rows)).toEqual([0, 1, 3, 4, 5, 6]);
    });

    it('groups adjacent speech into one transcript and never hides speech that has no backing answer', () => {
      const messages = [said('Again?', 'user'), speech('one', 'Sure, again.'), speech('two', 'Good point.'), said('Thanks', 'user')];
      expect(shown(messages).map(row => [row.key, row.compiled.source])).toEqual([
        ['Again?:0', 'Again?'], ['voice-group:one:fold', 'Voice transcript · 2 replies · 2 lines'], ['Thanks:0', 'Thanks']]);
      expect(shown(messages, ['voice-group:one']).map(row => [row.key, row.compiled.source, row.presentation.marker, row.fold?.expanded])).toEqual([
        ['Again?:0', 'Again?', '≋', undefined], ['voice-group:one:fold', 'Voice transcript · 2 replies · 2 lines', '≋', true],
        ['one:0', 'Sure, again.', '≋', undefined], ['two:0', 'Good point.', '≋', undefined], ['Thanks:0', 'Thanks', '≋', undefined]]);
    });

    // The rows OpenClaw 2026.12.10 records for one provider-owned consult, read as the app reads history.
    it('shows one reply for a recorded consult, on a fresh read and after a cache restore', () => {
      const provenance = { kind: 'realtime_voice', sourceChannel: 'talk' };
      const voice = (id: string, seq: number, text: string) => ({ role: 'assistant', content: [{ type: 'text', text }], api: 'realtime', provider: 'openai',
        model: 'realtime-voice', stopReason: 'stop', timestamp: 1_797_000_000_000 + seq * 1000, provenance, __openclaw: { id, seq, voiceTranscript: 'provider-owned' } });
      const run = 'talk-realtime-relay-consult-11111111-1111-4111-8111-111111111111';
      const payload = { sessionKey: 'agent:main:one', messages: [
        { role: 'user', content: [{ type: 'text', text: 'What is the plan?' }], timestamp: 1_797_000_001_000, provenance, __openclaw: { id: 'asked', seq: 1 } },
        voice('filler', 2, 'Let me check.'),
        { role: 'assistant', content: [{ type: 'text', text: 'The plan has three steps.' }], api: 'cli', provider: 'claude-cli', model: 'synthetic', stopReason: 'stop',
          timestamp: 1_797_000_003_000, idempotencyKey: `cli-assistant:${run}`, __openclaw: { id: 'answer', seq: 3, runId: run, idempotencyKey: `cli-assistant:${run}` } },
        voice('rendition', 4, 'The plan has three steps, roughly.'),
      ] };
      const read = messagesFromPayload(payload);
      const expected = ['What is the plan?', 'Voice transcript · 1 line', 'The plan has three steps.', 'Voice transcript · 1 line'];
      expect(text(shown(read))).toEqual(expected);
      expect(text(shown(parsedTranscriptCache(serializedTranscriptCache(read))))).toEqual(expected);
      // A consult that failed or was never answered leaves its speech reachable.
      const unanswered = read.filter(row => row.id !== 'answer');
      expect(text(shown(unanswered))).toEqual(['What is the plan?', 'Voice transcript · 2 replies · 2 lines']);
      expect(text(shown(unanswered, ['voice-group:filler']))).toEqual(['What is the plan?', 'Voice transcript · 2 replies · 2 lines', 'Let me check.', 'The plan has three steps, roughly.']);
    });

    it('leaves unmarked speech from older calls and chat-backed Talk exactly as before', () => {
      const older = [said('Test', 'user'), said("I'm here.", 'assistant'), answer];
      expect(shown(older).map(row => [row.key, row.compiled.source, row.fold])).toEqual([
        ['Test:0', 'Test', undefined], ["I'm here.:0", "I'm here.", undefined], ['answer:0', 'The plan has three steps.', undefined]]);
    });

    it('keeps a header over blank speech, so nothing vanishes or sticks open, and shows no header for speech that is all blank', () => {
      const blanks = [speech('blank', '  '), speech('break', '<br>'), speech('note', '<!-- pause -->')];
      for (const blank of blanks) {
        const run = [said('Hi', 'user'), blank, speech('hello', 'Hello')];
        expect(text(shown(run))).toEqual(['Hi', 'Voice transcript · 1 line']);
        const open = shown(run, [`voice-group:${blank.id}`]);
        expect(open[1]).toMatchObject({ key: `voice-group:${blank.id}:fold`, fold: { expanded: true } });
        expect(open.some(row => row.compiled.source === 'Hello')).toBe(true);
        expect(shown([said('Hi', 'user'), blank]).map(row => row.fold)).toEqual([undefined]);
      }
    });

    it('leaves a details block and an oversized reply their own folds inside the open transcript', () => {
      const details = speech('details', '<details><summary>More</summary>\nhidden\n</details>\nafter');
      const long = speech('long', Array.from({ length: 700 }, (_, line) => `line ${line}`).join('\n'));
      const rows = shown([said('Hi', 'user'), details, long], ['voice-group:details']);
      const header = rows[1]!;
      expect(header).toMatchObject({ key: 'voice-group:details:fold', fold: { expanded: true } });
      expect(header.foldKey).toBeUndefined();
      const inner = rows.filter(row => row.fold && row !== header);
      expect(inner.map(row => [row.message.id, row.foldKey ?? `${row.message.id}:message`, row.fold!.expanded])).toEqual([
        ['details', 'details:details:0', false], ['long', 'long:message', false]]);
      expect(rows.filter(row => row.message.toolGroup).map(row => row.message.id)).toEqual(['voice-group:details']);
      // Closing the header hides every inner fold again.
      expect(text(shown([said('Hi', 'user'), details, long]))).toEqual(['Hi', 'Voice transcript · 2 replies · 704 lines']);
    });

    it('ends a spoken run at a tool row and at anything a reader must act on', () => {
      const tool: WorkspaceMessage = { id: 'call', role: 'tool', text: 'tool · read', sessionKey: 's' };
      const withFile: WorkspaceMessage = { ...speech('file', 'See this.'), attachments: [{ id: 'a', filename: 'a.png' } as never] };
      const rows = shown([speech('one'), tool, speech('two'), withFile, speech('three')]);
      expect(rows.map(row => row.message.id)).toEqual(['voice-group:one', 'tool-group:call', 'voice-group:two', 'file', 'voice-group:three']);
      expect(rows.map(row => row.message.toolGroup?.kind)).toEqual(['voice', undefined, 'voice', undefined, 'voice']);
    });

    it('keeps the header, its fold and its list identity when an older page extends the run at its start', () => {
      const tail = [speech('two', 'Good point.'), said('Thanks', 'user')];
      const committed = projectTranscriptDisplayGroups(tail);
      expect(committed[0]!.id).toBe('voice-group:two');
      const extended = [speech('one', 'Sure, again.'), ...tail];
      const rows = shown(extended, ['voice-group:two'], committed);
      expect(rows.map(row => [row.key, row.compiled.source, row.fold?.expanded])).toEqual([
        ['voice-group:two:fold', 'Voice transcript · 2 replies · 2 lines', true], ['one:0', 'Sure, again.', undefined], ['two:0', 'Good point.', undefined], ['Thanks:0', 'Thanks', undefined]]);
      // An unchanged run keeps the exact header object, so its row is not rebuilt.
      expect(projectTranscriptDisplayGroups(tail, committed)[0]).toBe(committed[0]);
    });

    it('closes an open transcript from any spoken line, but leaves a reply with its own fold to close itself first', () => {
      const long = speech('long', Array.from({ length: 700 }, (_, line) => `line ${line}`).join('\n'));
      const rows = shown([said('Hi', 'user'), speech('one', 'first\nsecond'), long, answer], ['voice-group:one', 'long']);
      const at = (id: string, line: number) => rows.find(row => row.message.id === id && row.lineInMessage === line)!.sourceRow;
      const header = { messageId: 'voice-group:one', messageIndex: 1, sourceRow: 1, expanded: true };
      expect(transcriptEnclosingGroupFold(rows, at('one', 0))).toEqual(header);
      expect(transcriptEnclosingGroupFold(rows, at('one', 1))).toEqual(header);
      expect(transcriptEnclosingGroupFold(rows, at('long', 3))).toBeNull();
      expect(transcriptEnclosingGroupFold(rows, at('answer', 0))).toBeNull();
      expect(transcriptEnclosingGroupFold(rows, at('Hi', 0))).toBeNull();
      expect(transcriptEnclosingGroupFold(rows, 1)).toBeNull();
    });
  });
});

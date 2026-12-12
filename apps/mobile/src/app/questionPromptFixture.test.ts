// Pins the isolated blocking-question QA fixture that the simulator walk uses.
// It routes real j/k keys through the transcript question router over the
// fixture's own buffer, with the Gateway question owner's draft and
// interaction rules. Native geometry and the physical keyboard are not modeled.
import { expect, it } from 'vitest';
import type { HardwareKeyEvent } from '../../modules/vimicate-editor';
import { createTranscriptBuffer, createTranscriptVimState, handleTranscriptKey } from '../transcript/transcriptVim';
import { buildVisibleTranscriptRenderRows, transcriptNavigationSourceRows } from '../transcript/transcriptVisibleRows';
import { routeTranscriptQuestionKey } from '../questions/transcriptQuestionNavigation';
import { emptyQuestionDraft, questionEntryDraft, questionKey, type QuestionEntry, type QuestionKeyResult } from '../questions/questionDraft';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { QUESTION_PROMPT_FIXTURE_MODE, QUESTION_PROMPT_FOLLOWING_TEXT, questionPromptFixtureMessages } from './questionPromptFixture';
import { fixtureMessagesForMode } from './uiFixtureMessages';

it('keeps one ordinary row below the pending blocking card', () => {
  const messages = fixtureMessagesForMode(QUESTION_PROMPT_FIXTURE_MODE, 0)!;
  expect(messages.map(message => message.id)).toEqual(['qp-user', 'qp-assistant', 'qp-following']);
  const [, card, following] = messages;
  expect(card!.question).toMatchObject({ status: 'pending' });
  expect(card!.question!.questions.map(question => [question.header, question.options.length, Boolean(question.isOther), Boolean(question.multiSelect)]))
    .toEqual([['Channel', 3, true, false], ['Notes', 3, false, true]]);
  expect(following).toMatchObject({ role: 'assistant', text: QUESTION_PROMPT_FOLLOWING_TEXT, state: 'complete' });
  expect(following!.question ?? following!.asyncQuestion).toBeUndefined();
  expect(messages.some(message => message.runId)).toBe(false);
  expect(Number(following!.timestamp)).toBeGreaterThan(Number(card!.timestamp));
});

it('walks every card control forward with j and in reverse with k, from inside and from below', () => {
  const messages: WorkspaceMessage[] = questionPromptFixtureMessages(Date.now());
  const record = messages[1]!.question!;
  const buffer = createTranscriptBuffer(messages);
  const sourceRows = transcriptNavigationSourceRows(buildVisibleTranscriptRenderRows(messages, new Set()));
  const [userRow, anchor, followingRow] = [0, 1, 2].map(index => buffer.firstRowByMessage[index]!) as [number, number, number];
  expect(sourceRows).toEqual([userRow, anchor, followingRow]);
  let navigation = { ...createTranscriptVimState(buffer), cursor: { row: userRow, column: 0 }, followTail: false };
  let draft = emptyQuestionDraft(), interacting = false, actions = 0;
  // The Gateway owner's handleKey rules for j, k and entry, without the network.
  const handle = (_message: WorkspaceMessage, event: HardwareKeyEvent, entry?: QuestionEntry): QuestionKeyResult => {
    if (entry || !interacting) { if (!entry) return false; draft = questionEntryDraft(record, draft, entry); interacting = true; return true; }
    const next = questionKey(record, draft, event.key, event.shift); if (!next) { interacting = false; return false; }
    if (next.action === 'before' || next.action === 'after') { interacting = false; return next.action; }
    if (next.action) actions++;
    draft = next.draft; return true;
  };
  const press = (key: 'j' | 'k') => {
    const event = { key, shift: false, control: false, command: false, option: false };
    if (!routeTranscriptQuestionKey({ buffer, navigation, sourceRows, messages, event, handle, reveal: () => undefined, select: next => { navigation = next; } })) {
      navigation = handleTranscriptKey(buffer, navigation, event, sourceRows).state;
    }
    return { row: navigation.cursor.row, stop: interacting ? `${draft.active}:${draft.cursor}` : null };
  };
  // Channel 0:0-0:3 (Other last), Notes 1:0-1:2, footer Submit 2:0 and Cancel 2:1.
  const stops = ['0:0', '0:1', '0:2', '0:3', '1:0', '1:1', '1:2', '2:0', '2:1'];
  const inCard = (stop: string) => ({ row: anchor, stop });

  expect(press('j')).toEqual({ row: anchor, stop: null });
  for (const stop of stops) expect(press('j')).toEqual(inCard(stop));
  for (const stop of stops.slice(0, -1).reverse()) expect(press('k')).toEqual(inCard(stop));
  expect(press('k')).toEqual({ row: anchor, stop: null });
  expect(press('k')).toEqual({ row: userRow, stop: null });

  expect(press('j')).toEqual({ row: anchor, stop: null });
  for (const stop of stops) expect(press('j')).toEqual(inCard(stop));
  expect(press('j')).toEqual({ row: followingRow, stop: null });
  // Reverse entry from the row below lands on Cancel, the card's last control.
  for (const stop of [...stops].reverse()) expect(press('k')).toEqual(inCard(stop));
  expect(press('k')).toEqual({ row: anchor, stop: null });
  expect(press('k')).toEqual({ row: userRow, stop: null });
  expect(actions).toBe(0);
  expect(draft.selected).toEqual({});
});

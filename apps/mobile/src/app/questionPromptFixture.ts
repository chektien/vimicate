import type { WorkspaceMessage } from '../workspace/workspaceTypes';

export const QUESTION_PROMPT_FIXTURE_MODE = 'qa-question-prompt-v1' as const;
export const OPTIONAL_QUESTION_FIXTURE_MODE = 'qa-optional-question-v1' as const;
export const OPTIONAL_QUESTION_FIXTURE = {
  title: 'Where are you seeing the Enter-to-transcript delay?',
  options: ['iPad app', 'iPhone app', 'Mac or browser'],
};

/**
 * Isolated QA design fixture: one pending compact optional question between two
 * ordinary rows. Its text is the exact structured fallback, so the renderer
 * compacts it into one card anchor. Rows carry no run, so the card stays pending.
 */
export function optionalQuestionFixtureMessages(nowMs = Date.now()): WorkspaceMessage[] {
  const sessionKey = 'fixture-optional-question-session';
  const { title, options } = OPTIONAL_QUESTION_FIXTURE;
  return [
    { id: 'oq-user', role: 'user', text: 'Check where the Enter delay happens.', source: 'history', sessionKey, timestamp: String(nowMs - 90_000) },
    { id: 'oq-review', role: 'assistant', text: 'Reviewed the keyboard trace.', source: 'history', sessionKey, state: 'complete', timestamp: String(nowMs - 60_000) },
    { id: 'oq-question', role: 'assistant', text: [title, ...options.map(option => `- ${option}`)].join('\n'), source: 'history', sessionKey, state: 'complete', timestamp: String(nowMs - 45_000),
      asyncQuestion: { itemId: 'oq-item', questions: [{ title, options }] } },
    { id: 'oq-continuation', role: 'assistant', text: 'Work continues while the question waits.', source: 'history', sessionKey, state: 'complete', timestamp: String(nowMs - 30_000) },
  ];
}

/** The ordinary row below the blocking card, so k can enter the card from below. */
export const QUESTION_PROMPT_FOLLOWING_TEXT = 'Release notes draft saved while the prompt waits.';

/** Isolated QA design fixture: one pending two-question agent prompt above one ordinary row. */
export function questionPromptFixtureMessages(nowMs = Date.now()): WorkspaceMessage[] {
  const sessionKey = 'fixture-question-session';
  return [
    { id: 'qp-user', role: 'user', text: 'Tidy the release notes and ship the OTA.', source: 'history', sessionKey, timestamp: String(nowMs - 60_000) },
    { id: 'qp-assistant', role: 'assistant', text: 'Two decisions before I publish.', source: 'history', sessionKey, state: 'complete', timestamp: String(nowMs - 30_000),
      question: {
        id: 'qp-record', sessionKey, createdAtMs: nowMs - 30_000, expiresAtMs: nowMs + 9 * 60_000, status: 'pending',
        questions: [
          { questionId: 'channel', header: 'Channel', question: 'Which channel should the update go to?', isOther: true, options: [
            { label: 'TestFlight', description: 'Internal group home only' },
            { label: 'Production', description: 'Every installed build on runtime 0.1.1' },
            { label: 'Hold', description: 'Commit the notes, publish later' },
          ] },
          { questionId: 'notes', header: 'Notes', question: 'Which items belong in the release notes?', multiSelect: true, options: [
            { label: 'Transcript accuracy' }, { label: 'Font steps' }, { label: 'Question cards' },
          ] },
        ],
      } },
    { id: 'qp-following', role: 'assistant', text: QUESTION_PROMPT_FOLLOWING_TEXT, source: 'history', sessionKey, state: 'complete', timestamp: String(nowMs - 15_000) },
  ];
}

const QUESTION_FIXTURES = { [QUESTION_PROMPT_FIXTURE_MODE]: questionPromptFixtureMessages, [OPTIONAL_QUESTION_FIXTURE_MODE]: optionalQuestionFixtureMessages };
export type QuestionFixtureMode = keyof typeof QUESTION_FIXTURES;
export const isQuestionFixtureMode = (mode: string | undefined): mode is QuestionFixtureMode => mode === QUESTION_PROMPT_FIXTURE_MODE || mode === OPTIONAL_QUESTION_FIXTURE_MODE;
export const questionFixtureMessages = (mode: QuestionFixtureMode) => QUESTION_FIXTURES[mode]();

import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { privateQuestionText } from './asyncQuestionContract';
import { questionNeedsOtherSurface, type QuestionRecord } from './questionTypes';

const squashed = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The card renders its prompt section, with options, only while it can be answered here. */
function answerControlsVisible(record: QuestionRecord) {
  return record.status === 'pending' && !record.pendingOmitted && !questionNeedsOtherSurface(record);
}

/**
 * What transcript search reads from a question card: header, prompt and
 * non-secret answers, plus option labels and descriptions while the card shows
 * them. An answered card hides its options, so offered-but-unchosen labels such
 * as "Review later" never match it. The text never enters the transcript
 * buffer, so rows, line numbers, yank and layout are unchanged. One part per
 * line, so a match never spans parts.
 */
export function questionCardSearchText(message: WorkspaceMessage): string {
  const parts: string[] = [];
  const record = message.question;
  if (record) {
    const options = answerControlsVisible(record);
    for (const question of record.questions) {
      parts.push(question.header, question.question);
      if (options) parts.push(...question.options.flatMap((option) => [option.label, option.description ?? '']));
    }
    if (!questionNeedsOtherSurface(record)) {
      for (const answers of [record.answers, record.submittedAnswers]) {
        for (const values of Object.values(answers?.answers ?? {})) parts.push(...values);
      }
    }
  }
  const asyncQuestion = message.asyncQuestion;
  if (asyncQuestion && !message.asyncQuestionPrivate) {
    for (const question of asyncQuestion.questions) parts.push(privateQuestionText(question.title));
  }
  return parts.map(squashed).filter(Boolean).join('\n');
}

/**
 * Where a search match sits inside a card's prompt section: the first matching
 * option, else the first option under the first matching header or prompt.
 * Null when the card shows no answer controls or nothing in them matches.
 */
export function questionSearchTarget(record: QuestionRecord, query: string): { question: number; option: number } | null {
  const needle = squashed(query).toLocaleLowerCase();
  if (!needle || !answerControlsVisible(record)) return null;
  const has = (text: string | undefined) => squashed(text).toLocaleLowerCase().includes(needle);
  // An option is the response being looked for, so it wins over prompt text
  // that merely mentions it, wherever that prompt sits.
  for (const [question, entry] of record.questions.entries()) {
    const option = entry.options.findIndex((candidate) => has(candidate.label) || has(candidate.description));
    if (option >= 0) return { question, option };
  }
  const prompt = record.questions.findIndex((entry) => has(entry.header) || has(entry.question));
  return prompt >= 0 ? { question: prompt, option: 0 } : null;
}

import { describe, expect, it } from 'vitest';
import { questionSearchTarget } from './questionSearchText';
import type { QuestionRecord } from './questionTypes';

// Synthetic fixtures only.
const record = (extra: Partial<QuestionRecord> = {}): QuestionRecord => ({
  id: 'q', sessionKey: 's', createdAtMs: 1, expiresAtMs: Number.MAX_SAFE_INTEGER, status: 'pending',
  questions: [
    { questionId: 'a', header: 'Layout', question: 'Is the synthetic layout right?', options: [{ label: 'Looks good' }, { label: 'Needs changes', description: 'Something is off' }, { label: 'Review later' }] },
    { questionId: 'b', header: 'Palette', question: 'Which synthetic palette?', options: [{ label: 'Warm' }, { label: 'Cool' }] },
  ], ...extra,
});

describe('question search target inside a card', () => {
  it('points at the matching option, in display order', () => {
    expect(questionSearchTarget(record(), 'review la')).toEqual({ question: 0, option: 2 });
    expect(questionSearchTarget(record(), 'something is off')).toEqual({ question: 0, option: 1 });
    expect(questionSearchTarget(record(), 'cool')).toEqual({ question: 1, option: 1 });
  });

  it('prefers a matching option over prompt text that mentions it', () => {
    const card = record({ questions: [{ questionId: 'a', header: 'OTA', question: 'Does /review la land on the Review later option?', options: [{ label: 'Looks good' }, { label: 'Needs changes' }, { label: 'Review later' }] }] });
    expect(questionSearchTarget(card, 'review la')).toEqual({ question: 0, option: 2 });
    expect(questionSearchTarget(record(), 'warm')).toEqual({ question: 1, option: 0 });
  });

  it('points at the first option under a matching header or prompt', () => {
    expect(questionSearchTarget(record(), 'synthetic palette')).toEqual({ question: 1, option: 0 });
    expect(questionSearchTarget(record(), 'layout')).toEqual({ question: 0, option: 0 });
  });

  it('has no target when the card shows no answer controls or nothing matches', () => {
    expect(questionSearchTarget(record({ status: 'answered' }), 'review la')).toBeNull();
    expect(questionSearchTarget(record({ pendingOmitted: true }), 'review la')).toBeNull();
    expect(questionSearchTarget(record({ questions: [{ questionId: 's', header: 'Key', question: 'Enter a synthetic value', options: [], isSecret: true }] }), 'synthetic value')).toBeNull();
    expect(questionSearchTarget(record(), 'not present anywhere')).toBeNull();
    expect(questionSearchTarget(record(), '   ')).toBeNull();
  });
});

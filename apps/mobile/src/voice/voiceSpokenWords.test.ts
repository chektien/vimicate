import { expect, it } from 'vitest';
import { MAX_SOUND_TAG, SpokenWords } from './voiceSpokenWords';

const partials = (...parts: string[]) => { const words = new SpokenWords(); return parts.map(part => words.heard(part, false)); };

it('hears words in any script, however short', () => {
  expect(partials('Yes', ' 5 ', '好', 'はい')).toEqual([true, true, true, true]);
});

it('hears nothing in silence, punctuation or sound tags, even when a tag arrives in pieces', () => {
  expect(partials('', ' ', '…', '?!', '[music]', '(door closes)', '<noise>', '*coughs*', '【音楽】', '（笑）', '♪')).not.toContain(true);
  expect(partials('[back', 'ground ', 'noise]', ' .')).not.toContain(true);
});

it('hears words beside a tag', () => {
  expect(partials('[music] stop')).toEqual([true]);
  expect(partials('[mus', 'ic] stop')).toEqual([false, true]);
});

it('a bracket that never closes stops hiding words', () => {
  expect(partials('(', 'a'.repeat(MAX_SOUND_TAG), ' and then')).toEqual([false, false, true]);
});

it('a final counts only when its words were not heard as partials', () => {
  const words = new SpokenWords();
  expect(words.heard('Hel', false)).toBe(true);
  expect(words.heard('Hello.', true)).toBe(false);
  expect(words.heard('Hello.', true)).toBe(true);
  expect(words.heard('[noise', false)).toBe(false);
  expect(words.heard('Hello.', true)).toBe(true);
  expect(words.heard('[noise]', true)).toBe(false);
});

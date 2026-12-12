/** One speaker's live caption. Deltas append; a final replaces with the whole utterance. */
export type VoiceCaption = Readonly<{ text: string; final: boolean }>;

export const emptyCaption: VoiceCaption = { text: '', final: true };
const MAX_CAPTION = 600;

export function appendCaption(previous: VoiceCaption, text: string, final: boolean): VoiceCaption {
  if (final) return { text: text.trim() ? tail(text) : previous.text, final: true };
  const base = previous.final ? '' : previous.text;
  return { text: tail(base + text), final: false };
}

// Captions show the latest words; durable rows come from thread history.
const tail = (text: string) => text.length > MAX_CAPTION ? `…${text.slice(-MAX_CAPTION)}` : text;

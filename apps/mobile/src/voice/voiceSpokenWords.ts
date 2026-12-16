/** Speech-to-text writes sounds in brackets or asterisks, such as `[music]`, `(laughs)` or `*coughs*`. */
const SOUND_TAGS: Readonly<Record<string, string>> = { '[': ']', '(': ')', '<': '>', '*': '*', '【': '】', '（': '）', '［': '］' };
/** A bracket still open after this many characters is taken as ordinary text, so it cannot hide real words for long. */
export const MAX_SOUND_TAG = 40;
const WORD = /[\p{L}\p{N}]/u;

/**
 * Whether one relay's user transcript carries words: a letter or digit outside a sound tag. A tag may arrive split
 * across partials. GPT-Live streams partials as it hears them and sends the final only when OpenClaw flushes it, at
 * the next delegation or as the relay closes, so a final counts only when none of its words came as partials.
 */
export class SpokenWords {
  private closer = '';
  private tagged = 0;
  private counted = false;

  heard(text: string, final: boolean) {
    if (!final) { const words = this.scan(text); this.counted ||= words; return words; }
    const counted = this.counted;
    this.counted = false; this.closer = '';
    const words = !counted && this.scan(text);
    this.closer = '';
    return words;
  }

  private scan(text: string) {
    let words = false;
    for (const character of text) {
      if (this.closer) {
        this.tagged += 1;
        if (character === this.closer || this.tagged >= MAX_SOUND_TAG) this.closer = '';
      } else if (SOUND_TAGS[character]) { this.closer = SOUND_TAGS[character]; this.tagged = 0; }
      else if (WORD.test(character)) words = true;
    }
    return words;
  }
}

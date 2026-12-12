/**
 * Whether a reply chunk carries sound. GPT-Live's relay plays in continuous
 * output mode, so the Gateway streams real-time paced 20 ms PCM16 chunks for
 * the whole call and most of them are digital silence. A 34 s relay probe on
 * OpenClaw 2026.11.11 sent 1,705 chunks: 1,685 had an RMS of 0 or about
 * 2.4e-6, and the speech chunks were about 0.13. The threshold sits far above
 * that floor and far below speech (about -50 dBFS), so a quiet trailing
 * syllable still counts and dither never does.
 */
export const AUDIBLE_RMS = 0.003;

const DECODE = (() => {
  const table = new Int16Array(128).fill(-1);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let index = 0; index < alphabet.length; index += 1) table[alphabet.charCodeAt(index)] = index;
  return table;
})();

/**
 * RMS of a base64 little-endian PCM16 chunk on a 0..1 scale, decoded in place
 * without allocating. The input is already validated as padded base64 by the
 * event parser; an odd trailing byte is ignored, and an empty chunk is 0.
 */
export function pcm16Rms(audioBase64: string): number {
  let sum = 0;
  let samples = 0;
  let low = -1;
  const take = (byte: number) => {
    if (low < 0) { low = byte; return; }
    const value = (byte << 8 | low) << 16 >> 16;
    low = -1;
    sum += value * value;
    samples += 1;
  };
  for (let index = 0; index + 3 < audioBase64.length; index += 4) {
    const a = DECODE[audioBase64.charCodeAt(index)] ?? -1, b = DECODE[audioBase64.charCodeAt(index + 1)] ?? -1;
    const c = DECODE[audioBase64.charCodeAt(index + 2)] ?? -1, d = DECODE[audioBase64.charCodeAt(index + 3)] ?? -1;
    if (a < 0 || b < 0) break;
    take((a << 2 | b >> 4) & 0xff);
    if (c < 0) break;
    take((b << 4 | c >> 2) & 0xff);
    if (d < 0) break;
    take((c << 6 | d) & 0xff);
  }
  return samples ? Math.sqrt(sum / samples) / 32768 : 0;
}

export const isAudibleChunk = (audioBase64: string) => pcm16Rms(audioBase64) >= AUDIBLE_RMS;

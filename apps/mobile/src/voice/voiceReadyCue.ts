/**
 * The Live Voice ready cue: a soft rising two-note chime, synthesized once as
 * 24 kHz mono PCM16 (the call's playback format) and played through the call's
 * own output, so echo cancellation keeps it out of the microphone.
 */
const RATE = 24_000;
const NOTES: readonly { hz: number; ms: number }[] = [{ hz: 660, ms: 80 }, { hz: 990, ms: 140 }];
const GAP_MS = 20;
const PEAK = 0.2;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard padded base64, without depending on a global encoder. */
export function base64FromBytes(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!, b = bytes[index + 1], c = bytes[index + 2];
    out += ALPHABET[a >> 2]! + ALPHABET[(a & 3) << 4 | (b ?? 0) >> 4]!
      + (b === undefined ? '=' : ALPHABET[(b & 15) << 2 | (c ?? 0) >> 6]!) + (c === undefined ? '=' : ALPHABET[c & 63]!);
  }
  return out;
}

/** Little-endian PCM16 samples of the chime: each note fades in over 5 ms and decays to silence. */
export function readyCueSamples(): Int16Array {
  const gap = Math.round(RATE * GAP_MS / 1000);
  const total = NOTES.reduce((sum, note) => sum + Math.round(RATE * note.ms / 1000), 0) + gap * (NOTES.length - 1);
  const samples = new Int16Array(total);
  let offset = 0;
  NOTES.forEach((note, noteIndex) => {
    const length = Math.round(RATE * note.ms / 1000);
    const attack = Math.round(RATE * 0.005);
    for (let index = 0; index < length; index += 1) {
      const envelope = Math.min(1, index / attack) * Math.pow(1 - index / length, 2);
      samples[offset + index] = Math.round(Math.sin(2 * Math.PI * note.hz * index / RATE) * envelope * PEAK * 32767);
    }
    offset += length + (noteIndex < NOTES.length - 1 ? gap : 0);
  });
  return samples;
}

let cached: string | null = null;
/** The chime as a base64 PCM16 chunk, built on first use. */
export function voiceReadyCue(): string {
  if (cached === null) {
    const samples = readyCueSamples();
    const bytes = new Uint8Array(samples.length * 2);
    samples.forEach((value, index) => { bytes[index * 2] = value & 0xff; bytes[index * 2 + 1] = value >> 8 & 0xff; });
    cached = base64FromBytes(bytes);
  }
  return cached;
}

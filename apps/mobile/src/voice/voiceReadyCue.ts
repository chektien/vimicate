/**
 * The Live Voice call cues: a soft rising two-note chime when the call is ready
 * and the same notes falling when it ends, synthesized once as 24 kHz mono
 * PCM16 (the call's playback format) and played through the call's own output,
 * so echo cancellation keeps them out of the microphone.
 */
const RATE = 24_000;
type Note = { hz: number; ms: number };
const READY_NOTES: readonly Note[] = [{ hz: 660, ms: 80 }, { hz: 990, ms: 140 }];
const END_NOTES: readonly Note[] = [{ hz: 990, ms: 80 }, { hz: 660, ms: 140 }];
const GAP_MS = 20;
/**
 * 0.3 peak with a 1.5-power decay puts each note near -19 dBFS RMS, about the level of reply speech.
 * The earlier 0.2 peak with squared decay, near -24 dBFS, was too quiet to hear reliably on a phone speaker.
 */
const PEAK = 0.3;
const DECAY_POWER = 1.5;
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

/** Samples of a chime: each note fades in over 5 ms and decays to silence. */
function chimeSamples(notes: readonly Note[]): Int16Array {
  const gap = Math.round(RATE * GAP_MS / 1000);
  const total = notes.reduce((sum, note) => sum + Math.round(RATE * note.ms / 1000), 0) + gap * (notes.length - 1);
  const samples = new Int16Array(total);
  let offset = 0;
  notes.forEach((note, noteIndex) => {
    const length = Math.round(RATE * note.ms / 1000);
    const attack = Math.round(RATE * 0.005);
    for (let index = 0; index < length; index += 1) {
      const envelope = Math.min(1, index / attack) * Math.pow(1 - index / length, DECAY_POWER);
      samples[offset + index] = Math.round(Math.sin(2 * Math.PI * note.hz * index / RATE) * envelope * PEAK * 32767);
    }
    offset += length + (noteIndex < notes.length - 1 ? gap : 0);
  });
  return samples;
}

export const readyCueSamples = () => chimeSamples(READY_NOTES);
export const endChimeSamples = () => chimeSamples(END_NOTES);

/** Little-endian PCM16 bytes as base64. */
function encode(samples: Int16Array) {
  const bytes = new Uint8Array(samples.length * 2);
  samples.forEach((value, index) => { bytes[index * 2] = value & 0xff; bytes[index * 2 + 1] = value >> 8 & 0xff; });
  return base64FromBytes(bytes);
}

let readyCached: string | null = null;
let endCached: string | null = null;
/** The ready chime as a base64 PCM16 chunk, built on first use. */
export function voiceReadyCue(): string { return readyCached ??= encode(readyCueSamples()); }
/** The end chime, the ready chime's notes falling. */
export function voiceEndChime(): string { return endCached ??= encode(endChimeSamples()); }

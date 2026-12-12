/** Test chunks shaped like the Gateway relay's: 20 ms of 24 kHz PCM16 (480 samples, 960 bytes), base64. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function pcm16Chunk(sample: (index: number) => number, samples = 480) {
  const bytes: number[] = [];
  for (let index = 0; index < samples; index += 1) { const value = sample(index) & 0xffff; bytes.push(value & 0xff, value >> 8); }
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[index], bytes[index + 1], bytes[index + 2]];
    const word = a << 16 | b << 8 | c;
    out += ALPHABET[word >> 18 & 63]! + ALPHABET[word >> 12 & 63]!
      + (index + 1 < bytes.length ? ALPHABET[word >> 6 & 63]! : '=') + (index + 2 < bytes.length ? ALPHABET[word & 63]! : '=');
  }
  return out;
}

export const SILENT_REPLY_CHUNK = pcm16Chunk(() => 0);
/** The measured continuous-output floor: a few ±1 LSB samples, RMS about 2.4e-6. */
export const FLOOR_REPLY_CHUNK = pcm16Chunk(index => index % 160 === 0 ? 1 : 0);
/** Speech at the measured level, RMS about 0.13. */
export const SPEECH_REPLY_CHUNK = pcm16Chunk(index => index % 2 ? 4260 : -4260);

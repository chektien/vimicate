import { expect, it } from 'vitest';
import { pcm16Rms } from './voiceAudibility';
import { base64FromBytes, endChimeSamples, readyCueSamples, voiceEndChime, voiceReadyCue } from './voiceReadyCue';

it('encodes standard padded base64', () => {
  // RFC 4648 section 10 test vectors.
  const vectors: [string, string][] = [['', ''], ['f', 'Zg=='], ['fo', 'Zm8='], ['foo', 'Zm9v'], ['foob', 'Zm9vYg=='], ['fooba', 'Zm9vYmE='], ['foobar', 'Zm9vYmFy']];
  for (const [text, encoded] of vectors) expect(base64FromBytes(new TextEncoder().encode(text))).toBe(encoded);
  expect(base64FromBytes(Uint8Array.from([0xfb, 0xff, 0xbf]))).toBe('+/+/');
});

it('is a short, soft two-note chime that never clips and ends in silence', () => {
  const samples = readyCueSamples();
  expect(samples.length).toBe(Math.round(24_000 * 0.24)); // 80 + 20 + 140 ms
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  expect(peak).toBeGreaterThan(32767 * 0.25);
  expect(peak).toBeLessThanOrEqual(Math.round(32767 * 0.3));
  expect(Math.abs(samples[0]!)).toBe(0);
  expect(Math.abs(samples[samples.length - 1]!)).toBeLessThan(50);
  const cue = voiceReadyCue();
  expect(cue).toBe(voiceReadyCue()); // built once
  expect(cue.length).toBe(Math.ceil(samples.length * 2 / 3) * 4); // padded base64 of every sample byte
  expect(pcm16Rms(cue)).toBeGreaterThan(0.003); // clearly audible
});

it('is about as loud as reply speech, near -19 dBFS RMS on each note rather than the first version\'s -24', () => {
  const samples = readyCueSamples();
  const note = samples.subarray(0, Math.round(24_000 * 0.08));
  const rms = Math.sqrt(note.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / note.length);
  const dbfs = 20 * Math.log10(rms);
  expect(dbfs).toBeGreaterThan(-21);
  expect(dbfs).toBeLessThan(-17);
});

it('ends with the same notes falling, as long and as soft as the ready chime', () => {
  const ready = readyCueSamples(), end = endChimeSamples();
  expect(end.length).toBe(ready.length);
  const peak = (samples: Int16Array) => samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  expect(peak(end)).toBeLessThanOrEqual(Math.round(32767 * 0.3));
  expect(end[0]).toBe(0);
  expect(Math.abs(end[end.length - 1]!)).toBeLessThan(50);
  expect(voiceEndChime()).toBe(voiceEndChime());
  expect(voiceEndChime()).not.toBe(voiceReadyCue());
});

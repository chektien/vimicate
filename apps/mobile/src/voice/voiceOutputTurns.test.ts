import { describe, expect, it } from 'vitest';
import { AUDIBLE_RMS, isAudibleChunk, pcm16Rms } from './voiceAudibility';
import { AUDIBLE_HANGOVER_MS, CATCH_UP_BACKLOG_MS, MAX_QUEUED_PLAYBACK_CHUNKS, OVERFLOW_RESUME_SILENCE_MS, VoiceOutputTurns } from './voiceOutputTurns';
import { FLOOR_REPLY_CHUNK as FLOOR, SILENT_REPLY_CHUNK as SILENT, SPEECH_REPLY_CHUNK as SPEECH } from './voiceReplyAudioFixture';

const CHUNK_MS = 20;

function turns(clock = { now: 0 }) {
  const flips: boolean[] = [];
  const acks: string[] = [];
  const sink = { enqueued: [] as number[], flushed: [] as number[] };
  const events = { overflowed: 0, recovered: 0, skippedMs: 0 };
  const output = new VoiceOutputTurns({
    enqueuePlayback: (_audio, _generation, sequence) => { sink.enqueued.push(sequence); },
    flushPlayback: generation => { sink.flushed.push(generation); },
  }, name => acks.push(name), audible => flips.push(audible), {
    overflowed: () => { events.overflowed += 1; },
    recovered: () => { events.recovered += 1; },
    skippedSilence: ms => { events.skippedMs += ms; },
  }, () => clock.now);
  return { output, flips, acks, sink, events, clock };
}

const RESUME_CHUNKS = Math.ceil(OVERFLOW_RESUME_SILENCE_MS / CHUNK_MS);

/** GPT-Live's continuous call: one turn id for the whole call. Fills the queue with unplayed speech until it overflows. */
function overflowedCall() {
  const call = turns();
  for (let index = 0; index <= MAX_QUEUED_PLAYBACK_CHUNKS; index += 1) call.output.audio('call', SPEECH);
  expect(call.events.overflowed).toBe(1);
  expect(call.sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS);
  return call;
}

describe('reply audibility', () => {
  it('measures PCM16 RMS from base64 against the documented threshold', () => {
    expect(pcm16Rms(SILENT)).toBe(0);
    expect(pcm16Rms(FLOOR)).toBeCloseTo(2.4e-6, 7);
    expect(pcm16Rms(SPEECH)).toBeCloseTo(0.13, 2);
    expect(pcm16Rms('')).toBe(0);
    // An odd trailing byte is ignored rather than read as a sample.
    expect(pcm16Rms('BBBB')).toBeCloseTo(0x1004 / 32768, 6);
    expect(isAudibleChunk(FLOOR)).toBe(false);
    expect(isAudibleChunk(SPEECH)).toBe(true);
    expect(AUDIBLE_RMS).toBeGreaterThan(pcm16Rms(FLOOR) * 100);
  });

  it('a continuous silent stream queues audio but never raises audibility', () => {
    const { output, flips, sink } = turns();
    for (let index = 0; index < 50; index += 1) output.audio('t1', index % 2 ? SILENT : FLOOR);
    expect(output.hasQueuedAudio).toBe(true);
    for (let index = 1; index <= 50; index += 1) output.played(0, index);
    expect(sink.enqueued).toHaveLength(50);
    expect(flips).toEqual([]);
    expect(output.audible).toBe(false);
  });

  it('rises on the first audible chunk queued and ends only after the hangover of played silence', () => {
    const { output, flips } = turns();
    output.audio('t1', SILENT);
    expect(flips).toEqual([]);
    output.audio('t1', SPEECH);
    output.audio('t1', SPEECH);
    expect(flips).toEqual([true]);
    const silent = Math.ceil(AUDIBLE_HANGOVER_MS / CHUNK_MS) + 5;
    for (let index = 0; index < silent; index += 1) output.audio('t1', SILENT);
    // Silence queued before the speech does not count towards the hangover.
    output.played(0, 3);
    expect(output.audible).toBe(true);
    const lastNeeded = 3 + Math.ceil(AUDIBLE_HANGOVER_MS / CHUNK_MS);
    output.played(0, lastNeeded - 1);
    expect(output.audible).toBe(true);
    output.played(0, lastNeeded);
    expect(flips).toEqual([true, false]);
    // The queue is still occupied by the trailing silence; marks keep their occupancy semantics.
    expect(output.hasQueuedAudio).toBe(true);
  });

  it('a pause before more queued speech keeps the reply audible', () => {
    const { output, flips } = turns();
    output.audio('t1', SPEECH);
    for (let index = 0; index < 40; index += 1) output.audio('t1', SILENT);
    output.audio('t1', SPEECH);
    output.audio('t1', SILENT);
    output.played(0, 41);
    expect(flips).toEqual([true]);
  });

  it('ends audibility when the queue empties, and speech after the hangover raises it again', () => {
    const { output, flips } = turns();
    output.audio('t1', SPEECH);
    output.played(0, 1);
    expect(flips).toEqual([true, false]);
    output.audio('t1', SPEECH);
    expect(flips).toEqual([true, false, true]);
  });

  it('a clear, a new turn, an overflow, an engine rebuild and disposal each reset audibility', () => {
    const cases: ((output: VoiceOutputTurns) => void)[] = [
      output => output.clear('t1'),
      output => output.audio('t2', SILENT),
      output => output.nativeOverflow(output.currentGeneration),
      output => output.dropQueued(),
      output => output.dispose(),
    ];
    for (const retire of cases) {
      const { output, flips } = turns();
      output.audio('t1', SPEECH);
      retire(output);
      expect(flips).toEqual([true, false]);
      expect(output.audible).toBe(false);
    }
  });

  it('keeps acknowledging marks by queue occupancy, even across silence', () => {
    const { output, acks } = turns();
    output.audio('t1', SILENT);
    output.mark('m1');
    expect(acks).toEqual([]);
    output.played(0, 1);
    expect(acks).toEqual(['m1']);
    output.mark('m2');
    expect(acks).toEqual(['m1', 'm2']);
  });
});

describe('a continuous single-turn call (GPT-Live) after lost reply audio', () => {
  it('an overflow cuts the reply short, then the same turn plays again after a pause in the stream', () => {
    const { output, sink, flips, events } = overflowedCall();
    // The rest of the cut-short reply stays unheard, however long it goes on.
    for (let index = 0; index < 100; index += 1) output.audio('call', SPEECH);
    for (let index = 0; index < RESUME_CHUNKS - 1; index += 1) output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS);
    // Speech before the pause completes restarts the wait.
    output.audio('call', SPEECH);
    for (let index = 0; index < RESUME_CHUNKS - 1; index += 1) output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS);
    // The chunk that completes the pause is the boundary itself and is not queued.
    output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS);
    // Recovery counts once the voice is heard again, not when the pause ends.
    expect(events.recovered).toBe(0);
    // The next reply in the same turn is heard, in the generation after the overflow's flush.
    output.audio('call', SPEECH);
    expect(events.recovered).toBe(1);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS + 1);
    expect(output.currentGeneration).toBe(sink.flushed.at(-1));
    expect(flips.at(-1)).toBe(true);
  });

  it('a native playback overflow recovers the same way', () => {
    const { output, sink, events } = turns();
    output.audio('call', SPEECH);
    output.nativeOverflow(output.currentGeneration);
    expect(events.overflowed).toBe(1);
    output.audio('call', SPEECH);
    expect(sink.enqueued).toHaveLength(1);
    for (let index = 0; index < RESUME_CHUNKS; index += 1) output.audio('call', SILENT);
    output.audio('call', SPEECH);
    expect(sink.enqueued.length).toBeGreaterThan(1);
    expect(events.recovered).toBe(1);
  });

  it('a provider clear for the turn, or the end of its response audio, is a boundary too', () => {
    for (const boundary of [(output: VoiceOutputTurns) => output.clear('call'), (output: VoiceOutputTurns) => output.clear(null), (output: VoiceOutputTurns) => output.ended('call'), (output: VoiceOutputTurns) => output.ended(null)]) {
      const { output, sink, events } = overflowedCall();
      output.audio('call', SPEECH);
      boundary(output);
      output.audio('call', SPEECH);
      expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS + 1);
      expect(events.recovered).toBe(1);
    }
    // A clear or end for another turn says nothing about this one.
    const { output, sink } = overflowedCall();
    output.clear('older');
    output.ended('older');
    output.audio('call', SPEECH);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS);
  });

  it('drops marks for the unheard audio, never acknowledges one from a late completion, and acknowledges marks of audio heard after recovery', () => {
    const { output, acks, sink } = overflowedCall();
    output.mark('lost');
    output.played(0, MAX_QUEUED_PLAYBACK_CHUNKS);
    for (let index = 0; index < RESUME_CHUNKS; index += 1) output.audio('call', SILENT);
    expect(acks).toEqual([]);
    output.audio('call', SPEECH);
    output.mark('heard');
    expect(acks).toEqual([]);
    output.played(output.currentGeneration, sink.enqueued.at(-1)!);
    expect(acks).toEqual(['heard']);
  });

  it('never acknowledges a mark that arrives right after the pause that ends a cut-short reply', () => {
    const { output, acks, sink } = overflowedCall();
    for (let index = 0; index < RESUME_CHUNKS; index += 1) output.audio('call', SILENT);
    output.mark('t1-done');
    // Silence after the boundary plays but still does not stand behind a mark.
    output.audio('call', SILENT);
    output.mark('t1-done-again');
    output.played(output.currentGeneration, sink.enqueued.at(-1)!);
    expect(acks).toEqual([]);
  });

  it('a native overflow of the ready cue alone (after a hold) neither lifts a cut-short reply nor drops its pending recovery', () => {
    const { output, sink, events } = overflowedCall();
    // Hold and resume: queued audio is dropped and the ready cue is the only thing queued.
    output.dropQueued();
    output.cue(SPEECH);
    output.nativeOverflow(output.currentGeneration);
    expect(events.overflowed).toBe(2);
    output.audio('call', SPEECH);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS + 1);
    // A real boundary still ends it, and a recovery pending from it survives another cue-only overflow.
    output.clear('call');
    output.cue(SPEECH);
    output.nativeOverflow(output.currentGeneration);
    output.audio('call', SPEECH);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS + 3);
    expect(events.recovered).toBe(1);
  });

  it('audio discarded for a new turn during a hold ends the cut-short reply without acknowledging marks of either', () => {
    const { output, acks, sink } = overflowedCall();
    output.discarded('call');
    output.mark('m-held-same-turn');
    output.discarded('next');
    output.mark('m-held-next-turn');
    expect(acks).toEqual([]);
    // The new turn plays: the cut-short reply is over.
    output.audio('next', SPEECH);
    expect(sink.enqueued).toHaveLength(MAX_QUEUED_PLAYBACK_CHUNKS + 1);
    // Its own lost start still keeps its marks back until a boundary.
    output.mark('m-next-partial');
    output.played(output.currentGeneration, sink.enqueued.at(-1)!);
    expect(acks).toEqual([]);
  });
});

describe('marks after reply audio was lost (mark-sending providers)', () => {
  const losses: [string, (output: VoiceOutputTurns) => void][] = [
    ['an engine rebuild, watchdog reset or hold', output => { output.audio('t1', SPEECH); output.dropQueued(); }],
    ['audio discarded before playback started', output => output.discarded('t1')],
  ];

  for (const [name, lose] of losses) {
    it(`${name}: the same turn's later audio plays but acknowledges no mark until a boundary`, () => {
      const { output, acks, sink } = turns();
      lose(output);
      output.mark('m-lost');
      // The rest of the response plays, silence and speech alike, but its marks would claim the lost part was heard.
      output.audio('t1', SILENT);
      output.audio('t1', SPEECH);
      output.mark('t1-end');
      output.played(output.currentGeneration, sink.enqueued.at(-1)!);
      expect(sink.enqueued.length).toBeGreaterThanOrEqual(2);
      expect(acks).toEqual([]);
    });

    it(`${name}: the end of the response, then new speech, lets its marks through`, () => {
      const { output, acks, sink } = turns();
      lose(output);
      output.audio('t1', SPEECH);
      output.ended('t1');
      // Nothing new is heard yet, so a mark now still names lost audio.
      output.mark('m-after-end');
      output.audio('t1', SILENT);
      output.mark('m-silent');
      expect(acks).toEqual([]);
      output.audio('t1', SPEECH);
      output.mark('m-heard');
      output.played(output.currentGeneration, sink.enqueued.at(-1)!);
      expect(acks).toEqual(['m-heard']);
    });

    it(`${name}: a provider clear or a new turn lets marks through at once`, () => {
      for (const boundary of [(output: VoiceOutputTurns) => output.clear('t1'), (output: VoiceOutputTurns) => output.audio('t2', SPEECH)]) {
        const { output, acks, sink } = turns();
        lose(output);
        boundary(output);
        output.mark('m-after');
        if (output.hasQueuedAudio) output.played(output.currentGeneration, sink.enqueued.at(-1)!);
        expect(acks).toEqual(['m-after']);
      }
    });
  }

  it('a native overflow while only the ready cue is queued leaves an earlier interruption standing', () => {
    const { output, acks, events } = turns();
    output.discarded('t1');
    output.cue(SPEECH);
    output.nativeOverflow(output.currentGeneration);
    expect(events.overflowed).toBe(1);
    output.mark('m');
    expect(acks).toEqual([]);
  });

  it('a second loss after a boundary needs a fresh boundary', () => {
    const { output, acks, sink } = turns();
    output.audio('t1', SPEECH);
    output.dropQueued();
    output.ended('t1');
    output.audio('t1', SPEECH);
    output.dropQueued();
    output.audio('t1', SPEECH);
    output.mark('m');
    output.played(output.currentGeneration, sink.enqueued.at(-1)!);
    expect(acks).toEqual([]);
  });
});

describe('catching up with a continuous stream', () => {
  it('skips silence beyond a kept pause while playback is behind, so continuous silence never overflows the queue', () => {
    const { output, sink, events } = turns();
    const backlog = Math.ceil(CATCH_UP_BACKLOG_MS / CHUNK_MS) + 10;
    for (let index = 0; index < backlog; index += 1) output.audio('call', SPEECH);
    // Playback has stalled; a minute of the stream's silence follows.
    for (let index = 0; index < 3_000; index += 1) output.audio('call', SILENT);
    expect(events.overflowed).toBe(0);
    const kept = Math.ceil(AUDIBLE_HANGOVER_MS / CHUNK_MS);
    expect(sink.enqueued).toHaveLength(backlog + kept);
    expect(events.skippedMs).toBeCloseTo((3_000 - kept) * CHUNK_MS, 6);
    // Speech is never skipped.
    output.audio('call', SPEECH);
    expect(sink.enqueued).toHaveLength(backlog + kept + 1);
  });

  it('drains normally: the hangover ends audibility, overdue() measures the stall, and silence queues again below the backlog', () => {
    const { output, sink, flips, clock } = turns();
    const speech = Math.ceil(CATCH_UP_BACKLOG_MS / CHUNK_MS) + 10;
    const kept = Math.ceil(AUDIBLE_HANGOVER_MS / CHUNK_MS);
    for (let index = 0; index < speech; index += 1) output.audio('call', SPEECH);
    for (let index = 0; index < 100; index += 1) output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(speech + kept);
    // Nothing has played for a second: overdue beyond the head chunk's own length.
    clock.now = 1_000;
    expect(output.overdue().ms).toBe(1_000 - CHUNK_MS);
    output.played(0, 20);
    expect(output.overdue().ms).toBe(0);
    clock.now = 1_500;
    expect(output.overdue().ms).toBe(500 - CHUNK_MS);
    // Still over the backlog: more silence is skipped.
    output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(speech + kept);
    output.played(0, speech - 5);
    expect(output.audible).toBe(true);
    // Below the backlog, silence queues again.
    output.audio('call', SILENT);
    expect(sink.enqueued).toHaveLength(speech + kept + 1);
    // The kept pause is enough for the hangover to end audibility while silence is still queued.
    output.played(0, speech + kept);
    expect(flips).toEqual([true, false]);
    expect(output.hasQueuedAudio).toBe(true);
  });

  it('keeps every pause while playback keeps up', () => {
    const { output, sink, events } = turns();
    output.audio('call', SPEECH);
    for (let index = 0; index < 200; index += 1) { output.audio('call', SILENT); output.played(0, sink.enqueued.at(-1)!); }
    expect(sink.enqueued).toHaveLength(201);
    expect(events.skippedMs).toBe(0);
  });
});

describe('the ready cue', () => {
  it('queues in the current generation like reply audio, never reads as the reply being heard, and never holds a provider mark', () => {
    const { output, flips, acks, sink } = turns();
    output.cue(SPEECH);
    expect(sink.enqueued).toEqual([1]);
    expect(output.audible).toBe(false);
    expect(flips).toEqual([]);
    output.mark('m1'); // no provider audio is queued, so it never waits for the cue
    expect(acks).toEqual(['m1']);
    output.audio('t1', SPEECH);
    output.mark('m2');
    expect(sink.enqueued).toEqual([1, 2]);
    output.played(output.currentGeneration, 1);
    expect(acks).toEqual(['m1']);
    output.played(output.currentGeneration, 2);
    expect(acks).toEqual(['m1', 'm2']);
  });
});

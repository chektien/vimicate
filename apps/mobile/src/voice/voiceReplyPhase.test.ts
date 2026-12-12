import { describe, expect, it } from 'vitest';
import { CONSULT_RESULT_WAIT_MS, MAX_PENDING_CONSULTS, RECENT_REPLY_MS, REPLY_WAIT_MS, VoiceReplyPhase } from './voiceReplyPhase';

function timers() {
  const pending = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  return { pending, api: { setTimeout: (run: () => void, ms: number) => { next += 1; pending.set(next, { run, ms }); return next; }, clearTimeout: (handle: unknown) => { pending.delete(handle as number); } },
    fire: (ms: number) => { for (const [id, timer] of [...pending]) if (timer.ms === ms) { pending.delete(id); timer.run(); } } };
}

describe('VoiceReplyPhase', () => {
  it('tracks consult runs within a bound and starts the result wait when the last one ends', () => {
    const clock = timers();
    const phase = new VoiceReplyPhase(() => undefined, clock.api);
    for (let index = 0; index <= MAX_PENDING_CONSULTS; index += 1) phase.consultStarted(`r${index}`);
    for (let index = 0; index < MAX_PENDING_CONSULTS; index += 1) phase.consultEnded(`r${index}`);
    expect([...clock.pending.values()].map(timer => timer.ms)).toEqual([CONSULT_RESULT_WAIT_MS]);
    clock.fire(CONSULT_RESULT_WAIT_MS);
    expect(phase.phase).toBe('listening');
  });

  it('a recovered consult end clears thinking without starting a result wait, unless another consult is still open', () => {
    const clock = timers();
    const phase = new VoiceReplyPhase(() => undefined, clock.api);
    phase.consultStarted('r1'); phase.consultStarted('r2');
    phase.consultEnded('r1', true);
    expect(phase.phase).toBe('thinking');
    phase.consultEnded('r2', true);
    expect(clock.pending.size).toBe(0);
    expect(phase.phase).toBe('listening');
  });

  it('a consult start takes over the reply wait, and every wait has exactly one owned timer', () => {
    const clock = timers();
    const phase = new VoiceReplyPhase(() => undefined, clock.api);
    phase.awaitReply(); phase.awaitReply();
    expect([...clock.pending.values()].map(timer => timer.ms)).toEqual([REPLY_WAIT_MS]);
    phase.consultStarted('r1');
    expect(clock.pending.size).toBe(0);
    phase.awaitReply(); // a consult owns the wait
    expect(clock.pending.size).toBe(0);
    phase.consultEnded('r1');
    phase.audibleQueued();
    expect(clock.pending.size).toBe(0);
    expect(phase.phase).toBe('listening');
  });

  it('remembers audible reply audio for 2 s after it stops, and disposal cancels every timer', () => {
    const clock = timers();
    const phase = new VoiceReplyPhase(() => undefined, clock.api);
    phase.setAudible(true); phase.setAudible(false);
    phase.awaitReply();
    expect(phase.phase).toBe('listening');
    clock.fire(RECENT_REPLY_MS);
    phase.awaitReply();
    expect(phase.phase).toBe('thinking');
    phase.consultStarted('r1'); phase.consultEnded('r1'); phase.setAudible(true); phase.setAudible(false);
    phase.dispose();
    expect(clock.pending.size).toBe(0);
  });

  it('notifies only when something changed', () => {
    let changes = 0;
    const phase = new VoiceReplyPhase(() => { changes += 1; }, timers().api);
    phase.consultEnded('unknown');
    phase.audibleQueued();
    expect(changes).toBe(0);
  });
});

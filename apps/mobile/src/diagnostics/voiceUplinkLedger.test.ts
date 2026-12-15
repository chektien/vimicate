import { expect, it } from 'vitest';
import { VoiceInputBudget } from '../voice/voiceInputBudget';
import { VoiceUplinkLedger, voiceUplinkText } from './voiceUplinkLedger';

const clock = () => {
  let now = 0;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
};
const frame = 'A'.repeat(2_560); // 1,920 bytes: one 40 ms frame of 24 kHz PCM16.
const start = Date.UTC(2026, 10, 30, 9, 9, 48);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

it('reports lateness that drains, lasting lateness, budget drops and slow answers', async () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const pending: (() => void)[] = []; const notices: string[] = [];
  const budget = new VoiceInputBudget({ append: () => new Promise(resolve => pending.push(() => resolve(undefined))), notice: notice => notices.push(notice), failed: () => undefined, uplink: ledger.begin() });
  let mic = 0;
  const send = () => { budget.send(frame, mic); mic += 40; };
  // 3 s fit in flight; the next two frames are dropped in one behind episode.
  for (let index = 0; index < 77; index += 1) { send(); time.advance(40); }
  expect(notices).toEqual(['behind']);
  // The relay's answers to the first 75 reach the app together at 3.08 s.
  pending.splice(0).forEach(resolve => resolve()); await flush();
  expect(notices).toEqual(['behind', 'recovered']);
  // Frames reach JavaScript 600 ms late and then all at once: lag that drains back to zero.
  time.advance(600);
  for (let index = 0; index < 16; index += 1) send();
  time.advance(40); send();
  // Then 400 ms pass with no frame and the next one is 400 ms late for good: lasting lateness, cause not attributed.
  time.advance(440); send();
  budget.retire(); time.advance(5_000);
  const call = ledger.snapshot().calls[0]!;
  expect(call).toMatchObject({ frames: 95, sent: 93, dropped: 2, behind: 1, acked: 75, maxLagMs: 600, lateNowMs: 400, arrivalGaps: 2, maxArrivalGapMs: 640, sinceLastFrameMs: 0, restarts: 0, firstFrameMs: null, endedAt: start + 4_160 });
  // Frames issued before 2.08 s waited over 1 s for the answer at 3.08 s.
  expect(call).toMatchObject({ slowAcks: 52, maxAckMs: 3_080, maxInFlightMs: 3_000 });
  const text = voiceUplinkText(ledger.snapshot());
  expect(text).toContain('2026-11-30 17:09:48 SGT 4 s | end=unrecorded | frames=95 sent=93 dropped=2 behind=1 | lag=600 ms late=400 ms gaps=2 maxGap=640 ms first=unknown idle=0 ms | consults start=0 end=0 recovered=0 | listening=0.0 s thinking=0.0 s replying=0.0 s | resets=0 cueResets=0 | acks=75 slow=52 maxAck=3080 ms maxInFlight=3000 ms');
  expect(text).not.toMatch(/AAAA/);
});

it('counts idle from capture start, and shows a rebuild\'s silence as lateness whichever arrives first', () => {
  for (const noticeFirst of [true, false]) {
    const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
    const uplink = ledger.begin();
    time.advance(100); uplink.call.captureStarted(); time.advance(300);
    expect(ledger.snapshot().calls[0]).toMatchObject({ firstFrameMs: null, sinceLastFrameMs: 300 });
    expect(voiceUplinkText(ledger.snapshot())).toContain('first=none idle=300 ms');
    uplink.call.frame(0); time.advance(40); uplink.call.frame(40);
    // The engine rebuilds for 540 ms. Its sample count carries on from 80 ms.
    if (noticeFirst) uplink.call.engineRestarted();
    time.advance(540); uplink.call.frame(80);
    if (!noticeFirst) uplink.call.engineRestarted();
    time.advance(40); uplink.call.frame(120);
    time.advance(2_500);
    expect(ledger.snapshot().calls[0], `notice first ${noticeFirst}`).toMatchObject({ firstFrameMs: 300, restarts: 1, arrivalGaps: 1, maxArrivalGapMs: 540, maxLagMs: 500, lateNowMs: 500, sinceLastFrameMs: 2_500, endedAt: null });
    expect(voiceUplinkText(ledger.snapshot())).toMatch(/\(active\).*late=500 ms.*first=300 ms idle=2500 ms restarts=1 \|/);
    uplink.end(); time.advance(1_000); uplink.call.engineRestarted(); uplink.call.captureStarted();
    expect(ledger.snapshot().calls[0]).toMatchObject({ sinceLastFrameMs: 2_500, lateNowMs: 500, restarts: 1 });
  }
});

it('counts consult signals and credits each phase\'s time, live while active and frozen at the end', () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const uplink = ledger.begin();
  uplink.call.showPhase('listening'); time.advance(2_000);
  uplink.call.consult('start'); uplink.call.showPhase('thinking'); time.advance(11_000);
  uplink.call.showPhase('thinking'); // repeated, no restart
  uplink.call.consult('end'); uplink.call.showPhase('replying'); time.advance(4_000);
  uplink.call.consult('start'); uplink.call.consult('end', true); uplink.call.showPhase('listening'); time.advance(1_500);
  expect(ledger.snapshot().calls[0]).toMatchObject({ consultStarts: 2, consultEnds: 1, consultRecovered: 1, listeningMs: 3_500, thinkingMs: 11_000, replyingMs: 4_000 });
  // A read does not move time between phases.
  time.advance(500);
  expect(ledger.snapshot().calls[0]).toMatchObject({ listeningMs: 4_000, thinkingMs: 11_000 });
  uplink.end(); time.advance(9_000); uplink.call.showPhase('thinking'); uplink.call.consult('start');
  expect(ledger.snapshot().calls[0]).toMatchObject({ consultStarts: 2, listeningMs: 4_000, thinkingMs: 11_000, replyingMs: 4_000 });
  expect(voiceUplinkText(ledger.snapshot())).toContain('| consults start=2 end=1 recovered=1 | listening=4.0 s thinking=11.0 s replying=4.0 s | resets=0 cueResets=0 |');
});

it('keeps the last six relays, newest first', () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  for (let index = 0; index < 7; index += 1) { const call = ledger.begin(); call.call.frame(0); time.advance(1_000); if (index < 6) call.end(); }
  const snapshot = ledger.snapshot();
  expect(snapshot.calls.map(call => call.startedAt - start)).toEqual([6_000, 5_000, 4_000, 3_000, 2_000, 1_000]);
  expect(voiceUplinkText(snapshot).split('\n')[2]).toContain('1 s (active)');
  expect(voiceUplinkText(new VoiceUplinkLedger().snapshot())).toContain('(no Live Voice call in this launch)');
});

it('ends the call when the relay refuses an append, and counts nothing after', async () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const failed: unknown[] = [];
  const budget = new VoiceInputBudget({ append: () => Promise.reject(new Error('gone')), notice: () => undefined, failed: error => failed.push(error), uplink: ledger.begin() });
  budget.send(frame, 0); time.advance(40); await flush();
  budget.send(frame, 40);
  expect(failed).toHaveLength(1);
  expect(ledger.snapshot().calls[0]).toMatchObject({ frames: 1, sent: 1, acked: 0, endedAt: start + 40, sinceLastFrameMs: 40 });
});

it('records how each call ended, its phase then and the time from start, first outcome wins', () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const failed = ledger.begin(); time.advance(41_300);
  failed.call.recordOutcome({ kind: 'failed', category: 'gateway-error' }, 'thinking');
  failed.end(); time.advance(1_000);
  failed.call.recordOutcome({ kind: 'user' }, 'listening');
  const ended = ledger.begin(); time.advance(2_000);
  expect(voiceUplinkText(ledger.snapshot()).split('\n')[2]).toContain('2 s (active) | end=active | frames=0');
  ended.call.recordOutcome({ kind: 'disconnected' }, null); ended.end();
  // A refused append stops the uplink first; the call's failure that follows is still recorded.
  const refused = ledger.begin(); time.advance(500); refused.end(); time.advance(10);
  refused.call.recordOutcome({ kind: 'failed', category: 'append-failed' }, 'replying');
  expect(ledger.snapshot().calls.map(call => [call.outcome, call.outcomePhase])).toEqual([
    [{ kind: 'failed', category: 'append-failed' }, 'replying'], [{ kind: 'disconnected' }, null], [{ kind: 'failed', category: 'gateway-error' }, 'thinking']]);
  const rows = voiceUplinkText(ledger.snapshot()).split('\n');
  expect(rows[1]).toContain('end is how the call ended');
  expect(rows[2]).toContain(' | end=failed:append-failed in=replying after=0.5 s | ');
  expect(rows[3]).toContain(' | end=disconnected in=unknown after=2.0 s | ');
  expect(rows[4]).toContain('2026-11-30 17:09:48 SGT 41 s | end=failed:gateway-error in=thinking after=41.3 s | ');
});

it('measures the call and its outcome on the monotonic clock, unmoved by a wall clock change', () => {
  const time = clock(); let wall = start;
  const ledger = new VoiceUplinkLedger(time.now, () => wall);
  const uplink = ledger.begin();
  time.advance(3_000); wall -= 5_000; // The device clock steps back 5 s mid-call.
  expect(voiceUplinkText(ledger.snapshot()).split('\n')[2]).toContain(' 3 s (active) | end=active |');
  uplink.call.recordOutcome({ kind: 'user' }, 'listening');
  // The outcome's time is taken when it is recorded, not when the uplink later shuts down.
  time.advance(1_500); uplink.end();
  expect(ledger.snapshot().calls[0]).toMatchObject({ outcomeAfterMs: 3_000, elapsedMs: 4_500 });
  expect(voiceUplinkText(ledger.snapshot()).split('\n')[2]).toContain('2026-11-30 17:09:48 SGT 3 s | end=user in=listening after=3.0 s |');
});

it('counts reply overflows, replies heard again and skipped silence only while the call runs, and shows them only when present', () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const plain = ledger.begin();
  const skipping = ledger.begin();
  skipping.call.silenceSkipped(1_250); skipping.call.silenceSkipped(20);
  const overflowing = ledger.begin();
  overflowing.call.replyOverflow(); overflowing.call.replyOverflow(); overflowing.call.replyRecovered();
  overflowing.end(); skipping.end(); plain.end();
  // Nothing counts after the relay ended.
  overflowing.call.replyOverflow(); overflowing.call.replyRecovered(); skipping.call.silenceSkipped(5_000);
  const [last, middle, first] = ledger.snapshot().calls;
  expect(last).toMatchObject({ replyOverflows: 2, replyRecoveries: 1, silenceSkippedMs: 0 });
  expect(middle).toMatchObject({ replyOverflows: 0, replyRecoveries: 0, silenceSkippedMs: 1_270 });
  expect(first).toMatchObject({ replyOverflows: 0, replyRecoveries: 0, silenceSkippedMs: 0 });
  const rows = voiceUplinkText(ledger.snapshot()).split('\n');
  expect(rows[1]).toContain('overflows counts replies cut short');
  expect(rows[2]).toContain(' | overflows=2 recovered=1 skipped=0.0 s');
  expect(rows[3]).toContain(' | overflows=0 recovered=0 skipped=1.3 s');
  expect(rows[4]).not.toContain('overflows=');
});

it('counts ready cues and records the end cue after the uplink ended, shown only on relays that have them', () => {
  const time = clock(); const ledger = new VoiceUplinkLedger(time.now, () => start + time.now());
  const plain = ledger.begin();
  const cued = ledger.begin();
  cued.call.readyCue('queued'); cued.call.readyCue('lost'); cued.call.readyCue('queued'); cued.call.readyCue('played');
  cued.end(); plain.end();
  // The end cue plays after the relay's uplink stopped; only its first result counts.
  cued.call.endCue('played'); cued.call.endCue('timeout');
  const [last, first] = ledger.snapshot().calls;
  expect(last).toMatchObject({ cueQueued: 2, cuePlayed: 1, cueLost: 1, endCue: 'played' });
  expect(first).toMatchObject({ cueQueued: 0, cuePlayed: 0, cueLost: 0, endCue: null });
  const rows = voiceUplinkText(ledger.snapshot()).split('\n');
  expect(rows[1]).toContain('cues ready=P/Q counts ready cues heard');
  expect(rows[2]).toMatch(/ \| cues ready=1\/2 lost=1 end=played$/u);
  expect(rows[3]).not.toContain('cues ');
});

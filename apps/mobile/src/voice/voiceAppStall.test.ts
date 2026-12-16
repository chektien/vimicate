import { describe, expect, it, vi } from 'vitest';
import { gatewayRequestFailure } from '../gateway/gatewayRequestDelivery';
import { VoiceUplinkLedger } from '../diagnostics/voiceUplinkLedger';
import { APP_PULSE_MS, VoiceAppPulse } from './voiceAppPulse';
import { APPEND_LIVENESS_MS, STALL_GRACE_MS, VoiceInputBudget } from './voiceInputBudget';
import type { VoiceTimers } from './voiceRelaySession';

const FRAME = 'A'.repeat(2_560); // One 40 ms frame of 24 kHz PCM16.
const flush = async () => { for (let index = 0; index < 4; index += 1) await Promise.resolve(); };

/** A clock whose timers do not run while the app is away: they run late, in due order, when it is back. */
function appClock() {
  const timers = new Map<number, { run: () => void; due: number }>();
  let next = 0, now = 0;
  const api: VoiceTimers = { now: () => now, setTimeout: (run, ms) => { next += 1; timers.set(next, { run, due: now + ms }); return next; }, clearTimeout: handle => { timers.delete(handle as number); } };
  const due = () => [...timers].filter(([, timer]) => timer.due <= now).sort((a, b) => a[1].due - b[1].due);
  const runFor = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const first = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (!first || first[1].due > end) break;
      now = Math.max(now, first[1].due); timers.delete(first[0]); first[1].run(); await flush();
    }
    now = end;
  };
  /** The app is suspended for `ms`; then every overdue timer runs before anything else. */
  const suspendFor = async (ms: number) => { now += ms; for (const [id, timer] of due()) { timers.delete(id); timer.run(); } await flush(); };
  return { api, runFor, suspendFor, pending: () => timers.size };
}

function uplink() {
  const clock = appClock();
  const ledger = new VoiceUplinkLedger(clock.api.now, () => 0);
  const row = ledger.begin();
  const pulse = new VoiceAppPulse(clock.api, ms => row.call.appStalled(ms));
  const failed = vi.fn();
  const answers: (() => void)[] = [];
  /** Like the app's request: rejects at its own deadline when nothing has answered. */
  const append = () => new Promise((resolve, reject) => {
    const timer = clock.api.setTimeout(() => reject(gatewayRequestFailure('talk.session.appendAudio timed out', true)), APPEND_LIVENESS_MS);
    answers.push(() => { clock.api.clearTimeout(timer); resolve(undefined); });
  });
  const budget = new VoiceInputBudget({ append, notice: () => undefined, failed, uplink: row, stall: { stalled: () => pulse.stalled(), timers: clock.api } });
  pulse.start();
  return { clock, budget, pulse, failed, answers, call: row.call, counts: () => ledger.snapshot().calls[0]! };
}

describe('an append deadline and the app\'s own stalls', () => {
  it('a Gateway that stops answering while the app runs is gone at the deadline', async () => {
    const { clock, budget, failed, counts } = uplink();
    budget.send(FRAME, 0);
    await clock.runFor(APPEND_LIVENESS_MS - 1);
    expect(failed).not.toHaveBeenCalled();
    await clock.runFor(1);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(counts().maxAppStallMs).toBe(0);
  });

  it('a deadline that passed while the app was suspended does not end a relay that still answers', async () => {
    const { clock, budget, pulse, failed, answers, counts } = uplink();
    for (let index = 0; index < 75; index += 1) budget.send(FRAME, index * 40);
    await clock.suspendFor(40_000);
    expect(failed).not.toHaveBeenCalled();
    // The excused frames give their room back, so speech after waking is sent and its answer settles the doubt.
    expect(budget.pendingMs).toBe(0);
    budget.send(FRAME, 40_000);
    await clock.runFor(200);
    answers.at(-1)!(); await flush();
    await clock.runFor(STALL_GRACE_MS * 2);
    expect(failed).not.toHaveBeenCalled();
    expect(counts().maxAppStallMs).toBe(40_000 - APP_PULSE_MS);
    budget.retire(); pulse.stop();
    expect(clock.pending()).toBe(0);
  });

  it('a relay that answers nothing after the app woke is gone once the grace ends', async () => {
    const { clock, budget, failed } = uplink();
    budget.send(FRAME, 0);
    await clock.suspendFor(40_000);
    budget.send(FRAME, 40_000);
    // Five seconds in full, so a longer grace cannot hide a dead relay.
    await clock.runFor(4_999);
    expect(failed).not.toHaveBeenCalled();
    await clock.runFor(1);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('a call that ends during the grace leaves no timer and reports nothing', async () => {
    const { clock, budget, pulse, failed } = uplink();
    budget.send(FRAME, 0);
    await clock.suspendFor(40_000);
    budget.retire(); pulse.stop();
    expect(clock.pending()).toBe(0);
    await clock.runFor(STALL_GRACE_MS * 2);
    expect(failed).not.toHaveBeenCalled();
  });

  it('an excused append no longer counts as unanswered in the drop record', async () => {
    const { clock, budget, call, counts } = uplink();
    budget.send(FRAME, 0);
    await clock.suspendFor(40_000);
    call.recordOutcome({ kind: 'lost', cause: 'gateway-closed' }, 'listening');
    expect(counts()).toMatchObject({ unanswered: 0, oldestUnansweredMs: 0 });
  });

  it('a refused append is final even right after a stall', async () => {
    const { clock, pulse } = uplink();
    const failed = vi.fn();
    const budget = new VoiceInputBudget({ append: () => Promise.reject(Object.assign(new Error('Unknown Talk session'), { reachedGateway: false, gatewayCode: 'UNAVAILABLE' })),
      notice: () => undefined, failed, stall: { stalled: () => pulse.stalled(), timers: clock.api } });
    await clock.suspendFor(40_000);
    budget.send(FRAME, 0); await flush();
    expect(failed).toHaveBeenCalledTimes(1);
  });
});

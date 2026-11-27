import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { eventActivityLabel, STALL_ACTIVE_MS, STALL_IDLE_TICK_MS, STALL_TICK_MS, StallRecorder, stallText } from './stallRecorder';

let blocked = 0;
/** Time the JavaScript thread did not yield: the clock moves, timers do not. */
const block = (ms: number) => { blocked += ms; };
const recorder = () => new StallRecorder(() => performance.now() + blocked, () => Date.UTC(2026, 10, 25, 6) + performance.now() + blocked);
const advance = (ms: number) => vi.advanceTimersByTime(ms);
beforeEach(() => { vi.useFakeTimers({ now: 0 }); blocked = 0; });
afterEach(() => { vi.useRealTimers(); });

it('records a late tick with its time, lateness and the labels before it, and nothing for an ordinary one', () => {
  const stalls = recorder(); stalls.start(); advance(1_000); expect(stalls.snapshot().count).toBe(0);
  stalls.note('key projects'); block(30); stalls.note('res sessions.list', 640_000); block(170); advance(STALL_TICK_MS);
  expect(stalls.snapshot()).toMatchObject({ running: true, count: 1, longest: 200, total: 200 });
  expect(stalls.snapshot().stalls[0]!.activities).toEqual(['250 ms key projects', '220 ms res sessions.list 640000']);
  expect(stallText(stalls.snapshot())).toContain('2026-11-25 14:00:01 SGT late 200 ms | 250 ms key projects, 220 ms res sessions.list 640000');
  block(STALL_TICK_MS); advance(1_000); expect(stalls.snapshot().count).toBe(1); stalls.stop();
});

it.each([150, 151, 170, 199, 400])('sees every block of %s ms whatever tick it lands on', ms => {
  for (let phase = 0; phase < STALL_TICK_MS; phase += 7) {
    const stalls = recorder(); stalls.start(); advance(STALL_TICK_MS * 2 + phase); block(ms + 1); advance(STALL_TICK_MS); expect(stalls.snapshot().count, `phase ${phase}`).toBe(1); stalls.stop();
  }
});

it('stops while suspended, so a suspension is not a stall and no timer is left', () => {
  const stalls = recorder(); stalls.start(); advance(500); stalls.stop(); expect(vi.getTimerCount()).toBe(0);
  stalls.note('res chat.history', 5); block(60_000); advance(5_000); stalls.start(); stalls.start(); expect(vi.getTimerCount()).toBe(1);
  advance(1_000); expect(stalls.snapshot().count).toBe(0);
  // Too long to tell a frozen foreground from a suspension, so it is listed apart.
  block(45_000); advance(STALL_TICK_MS); expect(stalls.snapshot()).toMatchObject({ count: 0, longest: 0, uncertain: 1 });
  expect(stallText(stalls.snapshot())).toMatch(/late 45\d{3} ms \(stall or suspension\)/);
  expect(stallText(stalls.snapshot())).not.toContain('(no stalls in this window)');
  expect(stalls.reset().uncertain).toBe(1); expect(stalls.snapshot().uncertain).toBe(0); stalls.stop();
});

it('ticks once a second when nothing happens and watches closely again from the next activity', () => {
  const stalls = recorder(); stalls.start(); advance(STALL_ACTIVE_MS + STALL_IDLE_TICK_MS);
  const ticks = vi.spyOn(globalThis, 'setTimeout'); advance(10_000); expect(ticks.mock.calls.length).toBeLessThanOrEqual(10);
  stalls.note('key projects'); ticks.mockClear(); advance(1_000); expect(ticks.mock.calls.length).toBeGreaterThanOrEqual(1_000 / STALL_TICK_MS - 1);
  expect(stalls.snapshot().count).toBe(0); expect(vi.getTimerCount()).toBe(1);
  advance(STALL_ACTIVE_MS + STALL_IDLE_TICK_MS * 2); block(STALL_IDLE_TICK_MS + 400); stalls.note('key projects'); expect(stalls.snapshot().count).toBe(1); ticks.mockRestore(); stalls.stop();
});

it('keeps fixed rings however many stalls and labels arrive', () => {
  const stalls = recorder(); stalls.start();
  for (let index = 0; index < 500; index += 1) { for (let label = 0; label < 20; label += 1) stalls.note(`label-${label}`); block(200); advance(STALL_TICK_MS); }
  const { count, stalls: kept } = stalls.snapshot(); expect(count).toBe(500); expect(kept).toHaveLength(48);
  expect(kept.every(stall => stall.activities.length === 8)).toBe(true); expect(kept.at(-1)!.activities[0]).toMatch(/label-12$/); stalls.stop();
});

it('records nothing before it starts and closes its window on reset', () => {
  const stalls = recorder(); stalls.note('key projects'); expect(vi.getTimerCount()).toBe(0);
  stalls.start(); stalls.note('key before'); block(300); advance(STALL_TICK_MS); const closed = stalls.reset(); expect(closed.count).toBe(1);
  expect(stalls.snapshot()).toMatchObject({ startedAt: closed.capturedAt, count: 0, longest: 0, total: 0, stalls: [] });
  expect(stallText(stalls.snapshot())).toContain('(no stalls in this window)');
  block(300); advance(STALL_TICK_MS); expect(stalls.snapshot().stalls[0]!.activities).toEqual([]); stalls.reset(); stalls.stop();
  expect(stallText(stalls.snapshot())).toContain('not recording');
});

it('leaves a tick already overdue at reset to the closed window', () => {
  const stalls = recorder(); stalls.start(); advance(STALL_TICK_MS * 2); block(300); expect(stalls.reset().count).toBe(1); advance(STALL_TICK_MS * 4);
  expect(stalls.snapshot().count).toBe(0); expect(vi.getTimerCount()).toBe(1); block(300); advance(STALL_TICK_MS); expect(stalls.snapshot().count).toBe(1);
  // A tick that is not overdue keeps its due time.
  stalls.reset(); advance(STALL_TICK_MS - 5); stalls.reset(); block(120); advance(STALL_TICK_MS); expect(stalls.snapshot().count).toBe(1);
  stalls.stop(); stalls.reset(); expect(vi.getTimerCount()).toBe(0);
});

it('never repeats an event name it does not know', () => {
  expect(eventActivityLabel('sessions.changed')).toBe('event sessions.changed');
  for (const name of ['agent:main:project:secret', 'constructor', '__proto__', undefined, {}, 7]) expect(eventActivityLabel(name)).toBe('event other');
});

import { sgtTimestamp } from './latestFatalDiagnostic';

/** A tick this late means the JavaScript thread was busy that long past its due time. */
export const STALL_MS = 100;
/** Tick spacing while something happened recently. A block of STALL_MS plus one tick is always seen. */
export const STALL_TICK_MS = 50;
/** Spacing, and how long after the last activity it applies, when nothing happens. */
export const STALL_IDLE_TICK_MS = 1_000;
export const STALL_ACTIVE_MS = 10_000;
const STALL_LIMIT = 48;
const ACTIVITY_LIMIT = 8;
/** Longer than this may be a suspension the app was not told of, so it is listed apart from the totals. */
const SUSPENDED_MS = 30_000;

type Stall = { at: number; late: number; activities: string[] };
export type StallSnapshot = { startedAt: number; capturedAt: number; running: boolean; uncertain: number; count: number; longest: number; total: number; stalls: Stall[] };

/**
 * Process-wide evidence of late timer ticks. It holds a fixed ring of stalls,
 * each with its time, its lateness and the last few activity labels. Labels are
 * fixed words from this app's own code, with a size at most. No text, session
 * key, parameter or id is ever passed in. It ticks only while the app is active.
 */
export class StallRecorder {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private due = 0;
  private lastActivity = -Infinity;
  private idle = false;
  private labels: string[] = new Array(ACTIVITY_LIMIT).fill('');
  private sizes = new Array<number>(ACTIVITY_LIMIT).fill(0);
  private times = new Array<number>(ACTIVITY_LIMIT).fill(0);
  private next = 0;
  private stalls: Stall[] = [];
  private count = 0; private longest = 0; private total = 0; private uncertain = 0;
  private startedAt: number;

  /** `monotonic` measures lateness, so a wall clock step is not a stall. */
  constructor(private readonly monotonic: () => number = () => globalThis.performance?.now?.() ?? Date.now(), private readonly wall: () => number = Date.now) { this.startedAt = wall(); }

  start() {
    if (this.running) return;
    this.running = true; this.lastActivity = this.monotonic(); this.schedule();
  }

  /** The scene is no longer active. Nothing ticks, so a suspension is never a stall. */
  stop() {
    this.running = false;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Label-only. Overwrites one slot, and allocates nothing. */
  note(label: string, size = 0) {
    if (!this.running) return;
    const now = this.monotonic(); const slot = this.next++ % ACTIVITY_LIMIT;
    this.labels[slot] = label; this.sizes[slot] = size; this.times[slot] = now; this.lastActivity = now;
    if (!this.idle) return;
    // Judge the idle tick now if it is already overdue, then watch closely.
    if (now - this.due > STALL_MS) this.judge(now);
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.schedule();
  }

  private schedule() {
    const now = this.monotonic();
    this.idle = now - this.lastActivity > STALL_ACTIVE_MS;
    const delay = this.idle ? STALL_IDLE_TICK_MS : STALL_TICK_MS;
    this.due = now + delay;
    this.timer = setTimeout(() => { this.timer = undefined; if (!this.running) return; this.judge(this.monotonic()); this.schedule(); }, delay);
  }

  private judge(now: number) {
    const late = now - this.due;
    if (late <= STALL_MS) return;
    const activities: string[] = [];
    for (let index = Math.max(0, this.next - ACTIVITY_LIMIT); index < this.next; index += 1) {
      const slot = index % ACTIVITY_LIMIT;
      activities.push(`${Math.max(0, Math.round(now - this.times[slot]!))} ms ${this.labels[slot]}${this.sizes[slot] ? ` ${this.sizes[slot]}` : ''}`);
    }
    if (late <= SUSPENDED_MS) { this.count += 1; this.total += late; this.longest = Math.max(this.longest, late); } else this.uncertain += 1;
    this.stalls.push({ at: this.wall(), late, activities });
    if (this.stalls.length > STALL_LIMIT) this.stalls.shift();
  }

  snapshot(): StallSnapshot {
    return { startedAt: this.startedAt, capturedAt: this.wall(), running: this.running, uncertain: this.uncertain, count: this.count, longest: this.longest, total: this.total, stalls: [...this.stalls] };
  }

  /** Closes the window, returning its final contents. */
  reset() {
    // An overdue tick belongs to the closed window, and is counted there.
    const overdue = this.running && this.monotonic() > this.due;
    if (overdue) this.judge(this.monotonic());
    const closed = this.snapshot();
    this.stalls = []; this.next = 0; this.uncertain = 0; this.count = 0; this.longest = 0; this.total = 0; this.startedAt = closed.capturedAt;
    if (overdue) { if (this.timer !== undefined) clearTimeout(this.timer); this.schedule(); }
    return closed;
  }
}

const recorder = new StallRecorder();
export const startStallRecorder = () => recorder.start();
export const stopStallRecorder = () => recorder.stop();
export const noteStallActivity = (label: string, size?: number) => recorder.note(label, size);
export const stallSnapshot = () => recorder.snapshot();
export const resetStalls = () => recorder.reset();

export function stallText(snapshot: StallSnapshot) {
  const header = `lag from ${sgtTimestamp(snapshot.startedAt)} to ${sgtTimestamp(snapshot.capturedAt)} (this launch only${snapshot.running ? '' : ', not recording'})`;
  const scope = `A timer ticks every ${STALL_TICK_MS} ms while the app is active, and every ${STALL_IDLE_TICK_MS} ms after ${STALL_ACTIVE_MS / 1_000} s without activity. A tick over ${STALL_MS} ms late is listed with its lateness and the last activities, each with its age when the tick ran and a size in characters for a frame. Lateness covers the JavaScript thread only. No message content, session or id is recorded.`;
  const totals = `stalls=${snapshot.count} longest=${Math.round(snapshot.longest)} ms total=${Math.round(snapshot.total)} ms${snapshot.uncertain ? ` over ${SUSPENDED_MS / 1_000} s, stall or suspension=${snapshot.uncertain}` : ''}${snapshot.count + snapshot.uncertain > snapshot.stalls.length ? ` (last ${snapshot.stalls.length} listed)` : ''}`;
  const rows = snapshot.stalls.map(stall => `${sgtTimestamp(stall.at)} late ${Math.round(stall.late)} ms${stall.late > SUSPENDED_MS ? ' (stall or suspension)' : ''} | ${stall.activities.join(', ') || 'no activity'}`);
  return [header, scope, totals, ...(rows.length ? rows : ['(no stalls in this window)'])].join('\n');
}

/** Gateway event names the app handles. Any other name is reported as one word. */
const EVENTS = new Set(['agent', 'chat', 'health', 'presence', 'tick', 'session.approval', 'session.message', 'session.tool', 'sessions.changed', 'question.requested', 'question.resolved', 'exec.approval.requested', 'exec.approval.resolved', 'plugin.approval.requested', 'plugin.approval.resolved']);
const EVENT_LABELS = new Map([...EVENTS].map(name => [name, `event ${name}`]));
export const eventActivityLabel = (name: unknown) => EVENT_LABELS.get(name as string) ?? 'event other';

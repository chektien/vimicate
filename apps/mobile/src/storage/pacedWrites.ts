const WRITE_DELAY_MS = 500;
/** Each write carries a whole saved thread or list, so a value that keeps changing repeats it rarely. */
export const REWRITE_INTERVAL_MS = 120_000;

/** Paced writers with something to save before the app leaves the screen. */
const writers = new Set<{ flush: () => void }>();
export function registerPacedWriter(writer: { flush: () => void }) { writers.add(writer); return () => { writers.delete(writer); }; }
export function flushPacedWriters() { writers.forEach(writer => writer.flush()); }

/**
 * Spaces out repeated writes of the same key and keeps only the newest value.
 * A first change is written after a short delay. Leaving the app flushes the
 * rest, so only a crash can lose the last interval.
 */
export class PacedWrites<T> {
  private readonly waiting = new Map<string, { value: T; due: number }>();
  private readonly writtenAt = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly write: (key: string, value: T) => void, private readonly intervalMs = REWRITE_INTERVAL_MS) {}

  later(key: string, value: T) {
    const waiting = this.waiting.get(key);
    if (waiting) { waiting.value = value; return; }
    const now = Date.now();
    const age = now - (this.writtenAt.get(key) ?? -Infinity);
    // A clock moved back must not hold a write, so an age below zero is due too.
    const delay = age >= 0 ? Math.max(WRITE_DELAY_MS, this.intervalMs - age) : WRITE_DELAY_MS;
    this.waiting.set(key, { value, due: now + delay });
    this.arm(now);
  }

  flush() { this.run(() => true); }

  clear() { this.waiting.clear(); this.stop(); }

  private run(isDue: (due: number) => boolean) {
    this.stop();
    const now = Date.now();
    for (const [key, at] of this.writtenAt) if (at > now || now - at >= this.intervalMs) this.writtenAt.delete(key);
    for (const [key, { value, due }] of [...this.waiting]) {
      if (!isDue(due)) continue;
      this.waiting.delete(key);
      this.writtenAt.set(key, now);
      this.write(key, value);
    }
    this.arm(now);
  }

  private arm(now: number) {
    this.stop();
    if (!this.waiting.size) return;
    const next = Math.min(...[...this.waiting.values()].map(({ due }) => due));
    const delay = Math.min(this.intervalMs, Math.max(0, next - now));
    this.timer = setTimeout(() => {
      const at = Date.now();
      this.run(due => due <= at || due - at >= this.intervalMs);
    }, delay);
  }

  private stop() { if (this.timer) clearTimeout(this.timer); this.timer = null; }
}

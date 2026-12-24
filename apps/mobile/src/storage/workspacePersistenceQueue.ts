export type WorkspacePersistenceTask = () => Promise<void>;
export type WorkspacePersistenceActivityRunner = (
  task: WorkspacePersistenceTask,
) => Promise<void>;

const BARRIER = 'read-barrier:';

type PendingWrite = {
  task: WorkspacePersistenceTask;
  resolve: Array<() => void>;
  reject: Array<(error: unknown) => void>;
};

/**
 * One write owner for the small local workspace cache.
 *
 * Writes with the same key collapse to the newest value before they start.
 * Leaving the screen lets the writes already queued finish and holds later ones
 * until the app is active. One activity lease covers them all from that moment,
 * besides each write's own, so iOS cannot suspend the app between them.
 */
export class WorkspacePersistenceQueue {
  private active: boolean;
  private running = false;
  /** Writes queued before the app left that may still start. */
  private finishing = 0;
  private waiters: Array<() => void> = [];
  private barrierSequence = 0;
  private order: string[] = [];
  private readonly pending = new Map<string, PendingWrite>();

  constructor(
    private readonly runWithActivity: WorkspacePersistenceActivityRunner = (task) => task(),
    initiallyActive = true,
  ) { this.active = initiallyActive; }

  setActive(active: boolean) {
    const leaving = this.active && !active;
    this.active = active;
    if (active) this.finishing = 0;
    else if (leaving) {
      // Nothing on screen needs a read any more, so reads move behind the writes and wait.
      const writes = this.order.filter(key => !key.startsWith(BARRIER));
      this.order = [...writes, ...this.order.filter(key => key.startsWith(BARRIER))];
      this.finishing = writes.length;
      // Without that lease nothing more starts, as before this app left.
      if (writes.length) void this.runWithActivity(() => this.settled()).catch(() => { if (!this.active) { this.finishing = 0; this.release(); } });
    }
    void this.drain();
  }

  /** Resolves once no write runs and none may start. */
  settled() {
    return this.idle() ? Promise.resolve() : new Promise<void>(resolve => { this.waiters.push(resolve); });
  }

  enqueue(key: string, task: WorkspacePersistenceTask) {
    return new Promise<void>((resolve, reject) => {
      const existing = this.pending.get(key);
      if (existing) {
        existing.task = task;
        existing.resolve.push(resolve);
        existing.reject.push(reject);
      } else {
        this.pending.set(key, { task, resolve: [resolve], reject: [reject] });
        this.order.push(key);
      }
      void this.drain();
    });
  }

  /** Resolve only after every write queued before this call has settled. */
  barrier() {
    this.barrierSequence += 1;
    return this.enqueue(`${BARRIER}${this.barrierSequence}`, async () => undefined);
  }

  private async drain() {
    if (this.running || !this.canStart()) return;
    this.running = true;
    try {
      while (this.canStart()) {
        const key = this.order.shift();
        if (this.finishing) this.finishing -= 1;
        if (!key) continue;
        const write = this.pending.get(key);
        if (!write) continue;
        this.pending.delete(key);
        try {
          await this.runWithActivity(write.task);
          write.resolve.forEach((resolve) => resolve());
        } catch (error) {
          write.reject.forEach((reject) => reject(error));
        }
      }
    } finally {
      this.running = false;
      if (this.canStart()) void this.drain();
      else this.release();
    }
  }

  private idle() { return !this.running && !this.canStart(); }
  private release() { if (this.idle()) this.waiters.splice(0).forEach(resolve => resolve()); }
  private canStart() { return this.order.length > 0 && (this.active || this.finishing > 0); }
}

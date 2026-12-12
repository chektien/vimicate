import type { GatewayStatus } from './OpenClawClient';

type Timers = { setTimeout(run: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
const defaultTimers: Timers = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };

/**
 * While the app is away the workspace neither publishes nor reconnects. A
 * Live Voice call is the exception: it keeps running in the background and
 * with the screen locked, so when its socket drops it needs the connection
 * back to rejoin. This owner reconnects for the call alone (no registry or
 * history work, which waits for the foreground), on the workspace ladder's
 * cadence, only while the call still holds the connection, and hands each
 * replacement to the scene grace as soon as it is being opened, so a call
 * that ends mid-handshake releases that socket too. It is bounded by the call:
 * once the call ends or gives up rejoining, the hold goes, every retry stops,
 * and a socket this owner opened that connects after that is closed again.
 */
export class HeldCallReconnect {
  private timer: unknown;
  /** A connect this owner started is under way. */
  private opening = false;

  constructor(private readonly deps: {
    /** The app is away and a call holds the connection. */
    held(): boolean;
    reconnect(): Promise<void>;
    delayMs(): number;
    /** The socket being opened (or opened) is now the one the call holds and the grace releases. */
    adopt(): void;
    /** The held socket connected, for the reconnect ladder. */
    connected(): void;
    /** Closes a socket nobody holds any more. */
    release(): void;
  }, private readonly timers: Timers = defaultTimers) {}

  /** Every client status while the app is away. */
  observe(status: GatewayStatus) {
    if (status === 'connecting') { if (this.opening && this.deps.held()) this.deps.adopt(); return; }
    if (status === 'connected') {
      const opened = this.opening;
      this.cancel();
      if (this.deps.held()) { this.deps.adopt(); this.deps.connected(); } else if (opened) this.deps.release();
      return;
    }
    if (status === 'disconnected' || status === 'error') { this.opening = false; this.schedule(); }
  }

  /** The call may have stopped holding the connection: if so, nothing is retried. */
  callReleased() { if (!this.deps.held()) this.cancel(); }

  /** Coming back to the foreground hands reconnection back to the workspace. */
  cancel() { this.timers.clearTimeout(this.timer); this.timer = undefined; this.opening = false; }

  private schedule() {
    if (this.timer !== undefined || !this.deps.held()) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = undefined;
      if (!this.deps.held()) return;
      // A failed attempt reports `error`, which schedules the next one.
      this.opening = true;
      void this.deps.reconnect().catch(() => undefined);
    }, this.deps.delayMs());
  }
}

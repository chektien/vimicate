import type { VoiceTimers } from './voiceRelaySession';

/** How often a live relay checks that the app itself is running. */
export const APP_PULSE_MS = 1_000;
/** A beat later than this means JavaScript was not running: blocked, or the whole app suspended. */
export const APP_STALL_MS = 2_000;
/** A deadline that expires this soon after a stall may only have been waiting for the app. */
const JUST_WOKE_MS = 2_000;

/**
 * Tells an app that was not running from a Gateway that stopped answering. A timer due during a block or a
 * suspension runs late, so the lateness of a regular beat is how long the app was away. After a suspension the
 * overdue timers and the answers already received run in no promised order, so `stalled` also holds just after it.
 */
export class VoiceAppPulse {
  private timer: unknown;
  private due: number | null = null;
  private wokeAt: number | null = null;

  constructor(private readonly timers: VoiceTimers, private readonly late: (ms: number) => void) {}

  start() { if (this.due === null) this.arm(); }

  /** The app is only now catching up, or just did. */
  stalled() {
    const now = this.now();
    return (this.due !== null && now - this.due > APP_STALL_MS) || (this.wokeAt !== null && now - this.wokeAt <= JUST_WOKE_MS);
  }

  stop() { this.timers.clearTimeout(this.timer); this.timer = undefined; this.due = null; this.wokeAt = null; }

  private arm() {
    this.due = this.now() + APP_PULSE_MS;
    this.timer = this.timers.setTimeout(() => {
      if (this.due === null) return;
      const now = this.now(), late = now - this.due;
      if (late > APP_STALL_MS) this.wokeAt = now;
      if (late > 0) this.late(late);
      this.arm();
    }, APP_PULSE_MS);
  }

  private now() { return this.timers.now?.() ?? globalThis.performance?.now?.() ?? Date.now(); }
}

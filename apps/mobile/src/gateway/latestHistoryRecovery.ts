import type { ThreadEntryHistoryPresentation } from './sessionHistoryView';

export type LatestHistoryRecoveryState = { sessionKey: string; retrying: boolean; owns: () => boolean } | null;

/** One bounded retry schedule for the history owner's selected foreground session. */
export class LatestHistoryRecovery {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private detach: (() => void) | undefined;
  private attempts = 0;
  private disposed = false;
  private inFlight = false;
  private state: LatestHistoryRecoveryState = null;
  private retryAction: (() => void) | undefined;
  private reveal = false;
  private intentOwns: (() => boolean) | undefined;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;

  private publish(state: LatestHistoryRecoveryState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private cancelTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.detach?.();
    this.detach = undefined;
  }

  reset = () => { this.cancelTimer(); this.attempts = 0; this.retryAction = undefined; this.reveal = false; this.inFlight = false; this.intentOwns = undefined; this.publish(null); };
  activate = () => { this.disposed = false; };
  dispose = () => { this.disposed = true; this.reset(); this.listeners.clear(); };
  retryNow = () => {
    if (!this.state?.owns() || !this.retryAction) return;
    const retry = this.retryAction;
    this.cancelTimer();
    this.attempts = 0;
    retry();
  };

  presentation(requested: ThreadEntryHistoryPresentation): ThreadEntryHistoryPresentation {
    return requested === 'reveal-current' || (this.reveal && this.intentOwns?.()) ? 'reveal-current' : 'preserve-review';
  }

  preserveReview() { this.reveal = false; return Boolean(this.inFlight && this.state?.owns()); }

  started(sessionKey: string, owns: () => boolean, retry: () => void, presentation: ThreadEntryHistoryPresentation = 'preserve-review') {
    if (this.disposed) return;
    if (this.intentOwns && !this.intentOwns()) this.reset();
    this.cancelTimer();
    this.retryAction = retry;
    this.intentOwns = owns;
    this.reveal = presentation === 'reveal-current';
    this.inFlight = true;
    // A retry does not make the saved transcript fresh. Keep the notice until
    // a canonical read succeeds, including while its replacement is in flight.
    if (this.state) this.publish({ sessionKey, owns, retrying: true });
  }

  failed(sessionKey: string, owns: () => boolean, signal: AbortSignal, retry: () => void) {
    this.cancelTimer();
    this.inFlight = false;
    if (this.disposed || !owns() || signal.aborted) return;
    const delay = [3_000, 10_000, 30_000][this.attempts];
    this.publish({ sessionKey, owns, retrying: delay !== undefined });
    if (delay === undefined) return;
    const abort = () => this.cancelTimer();
    signal.addEventListener('abort', abort, { once: true });
    this.detach = () => signal.removeEventListener('abort', abort);
    this.timer = setTimeout(() => {
      this.cancelTimer();
      if (!owns() || signal.aborted) return;
      this.attempts += 1;
      retry();
    }, delay);
  }
}

export function latestHistoryRecoveryNotice(state: LatestHistoryRecoveryState) {
  return !state?.owns() ? '' : state.retrying
    ? 'Latest messages unavailable · retrying…'
    : 'Latest messages unavailable · tap to retry';
}

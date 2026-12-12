import type { VoiceTimers } from './voiceRelaySession';

export type CloseOutcome = 'confirmed' | 'draining' | 'unconfirmed';
/** OpenClaw 2026.11.11 `MAX_RELAY_SESSIONS_PER_CONN`: relays one connection may hold, draining ones included. */
export const MAX_RELAYS_PER_CONNECTION = 2;
export type RelayConnection = { revision: number; live: boolean };

/**
 * Live Voice relay transitions on one operator connection: creates whose
 * outcome is not yet known and relays whose close is not yet confirmed.
 * Another create is admitted only on terminal evidence for every one of them.
 *
 * What counts, from the installed OpenClaw 2026.11.7 dist:
 * - A close RPC that succeeds. `talk.session.close` awaits the relay's whole
 *   close, drain included, before it answers (`handlers-CyY86NUR.mjs:7343-7364`,
 *   `closeRelaySession` 4409-4445). A retry that still finds the relay joins that
 *   same completion (4410-4413), so its success counts too.
 * - Not "Unknown Talk session": the relay leaves lookup at the start of its
 *   close, before the provider bridge and transcript drain finish
 *   (`finishRelaySessionClose`, 4446-4475: lookup removed at 4452-4454), so a retry during the drain is told
 *   it is unknown while it still counts against capacity (6179). Such a relay is
 *   draining, like one the Gateway closed itself: never retried again.
 * - Not the `close` / `session.closed` talk event: it is broadcast once the
 *   bridge closes, while the relay is still draining (4457-4462, 3556-3565).
 * - Nothing ends a close the Gateway started itself (relay TTL, provider
 *   close): it drains like any other, two relays are allowed per connection
 *   (3374, 6179), and no talk event follows the drain. Such a relay stays
 *   unresolved, is never retried, and only connection retirement ends it.
 * Draining relays hold capacity but no longer stream, so a create is admitted
 * beside them while the connection still has room for one more
 * (`MAX_RELAYS_PER_CONNECTION`); any other unresolved transition blocks it.
 * - The owning connection retiring: socket close runs the Talk connection
 *   cleanup (`ws-connection-q_UTneGL.mjs:476`), which closes every relay of
 *   that connection, draining ones included (`handlers-CyY86NUR.mjs:4390`,
 *   4476-4485). A replaced connection, or one that is no longer live (socket
 *   error or close), therefore drops this state.
 */
export class VoiceRelayTransitions {
  private revision: number | null = null;
  private creates = new Set<object>();
  /** Relays whose close is unconfirmed, with their close attempts still awaiting an answer. */
  private relays = new Map<string, { pending: number; gatewayClosed?: true }>();
  private waiters = new Set<() => void>();

  /** `changed` runs after every change, so the owner can retract a stale Reconnect suggestion. */
  constructor(private readonly connection: () => RelayConnection, private readonly changed: () => void = () => undefined) {}

  beginCreate() {
    this.sync();
    const token = {};
    this.creates.add(token);
    return token;
  }

  /** The create's outcome is known; any relay it opened is owned or closing by now. */
  settleCreate(token: object) {
    if (this.creates.delete(token)) this.notify();
  }

  /** One close attempt for a relay. Any attempt that confirms resolves the relay; others leave it unconfirmed. */
  trackClose(relaySessionId: string, close: Promise<CloseOutcome>) {
    this.sync();
    const entry = this.relays.get(relaySessionId) ?? { pending: 0 };
    this.relays.set(relaySessionId, entry);
    entry.pending += 1;
    const revision = this.revision;
    void close.then(outcome => {
      // An attempt of a retired connection, or of an already confirmed relay, no longer counts.
      if (revision !== this.revision || this.relays.get(relaySessionId) !== entry) return;
      entry.pending -= 1;
      if (outcome === 'confirmed') this.relays.delete(relaySessionId);
      else if (outcome === 'draining') entry.gatewayClosed = true;
      this.notify();
    });
  }

  /** The Gateway closed this relay itself; it drains with no completion signal, so only retirement ends it. */
  recordGatewayClose(relaySessionId: string) {
    this.sync();
    const entry = this.relays.get(relaySessionId) ?? { pending: 0 };
    entry.gatewayClosed = true;
    this.relays.set(relaySessionId, entry);
    this.notify();
  }

  /** Relays whose app-sent close is not confirmed; a start may retry them once. Gateway-closed relays are never retried. */
  unconfirmedRelays() {
    this.sync();
    return [...this.relays].filter(([, entry]) => !entry.gatewayClosed).map(([relaySessionId]) => relaySessionId);
  }

  /** True while a relay the Gateway closed itself is unresolved; only retirement ends it. */
  gatewayClosedPending() {
    this.sync();
    return [...this.relays.values()].some(entry => entry.gatewayClosed === true);
  }

  /**
   * True when another create may be sent: no create is unresolved, every
   * remaining relay is draining (a close attempt still awaiting its answer
   * changes nothing for one), and the connection has room for one more relay
   * beside them.
   */
  admitsCreate() {
    this.sync();
    const entries = [...this.relays.values()];
    return this.creates.size === 0 && entries.every(entry => entry.gatewayClosed === true) && entries.length < MAX_RELAYS_PER_CONNECTION;
  }

  /**
   * True when no create can be admitted until the connection retires: nothing is in flight and the
   * relays filling it are all draining with no completion signal, so no retry or wait can free one.
   */
  blockedUntilRetired() {
    this.sync();
    const entries = [...this.relays.values()];
    return this.creates.size === 0 && entries.length >= MAX_RELAYS_PER_CONNECTION && entries.every(entry => entry.gatewayClosed === true);
  }

  /** Notices a retired or replaced connection, which drops this state. */
  refresh() { this.sync(); }

  /** True when nothing is unresolved at all. */
  settled() {
    this.sync();
    return this.creates.size === 0 && this.relays.size === 0;
  }

  /**
   * Waits up to `ms` until no create or close attempt is awaiting an answer,
   * or until a create is already admissible, whichever comes first.
   */
  idle(ms: number, timers: VoiceTimers): Promise<boolean> {
    return this.until(() => !this.busy() || this.admitsCreate(), ms, timers);
  }

  /** Waits up to `ms` until `done()` or an admissible create; `done` is rechecked on every change and on `recheck`. */
  untilOrAdmissible(done: () => boolean, ms: number, timers: VoiceTimers): Promise<boolean> {
    return this.until(() => done() || this.admitsCreate(), ms, timers);
  }

  /** Re-evaluates every waiter, for a condition that changed outside this guard. */
  recheck() { [...this.waiters].forEach(waiter => waiter()); }

  private until(ready: () => boolean, ms: number, timers: VoiceTimers): Promise<boolean> {
    if (ready()) return Promise.resolve(true);
    return new Promise(resolve => {
      const finish = (value: boolean) => { timers.clearTimeout(timer); this.waiters.delete(check); resolve(value); };
      const check = () => { if (ready()) finish(true); };
      const timer = timers.setTimeout(() => finish(ready()), ms);
      this.waiters.add(check);
    });
  }

  private busy() {
    this.sync();
    return this.creates.size > 0 || [...this.relays.values()].some(entry => entry.pending > 0);
  }

  /** A replaced or no-longer-live connection took its relays with it. */
  private sync() {
    const { revision, live } = this.connection();
    const current = live ? revision : null;
    if (current === this.revision && (live || this.creates.size + this.relays.size === 0)) return;
    this.revision = current;
    this.creates.clear();
    this.relays.clear();
    this.notify();
  }

  private notify() {
    [...this.waiters].forEach(waiter => waiter());
    this.changed();
  }
}

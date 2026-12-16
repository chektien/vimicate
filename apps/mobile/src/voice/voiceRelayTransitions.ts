import type { VoiceTimers } from './voiceRelaySession';

export type CloseOutcome = 'confirmed' | 'draining' | 'unconfirmed';
export type RelayConnection = { revision: number; live: boolean };

/**
 * Live Voice relay transitions on one operator connection: creates whose
 * outcome is not yet known and relays whose close is not yet confirmed.
 * Another create is admitted only on terminal evidence for every one of them.
 *
 * What counts, from the OpenClaw 2026.11.7 dist (line numbers), unchanged in 2026.12.11:
 * - A close RPC that succeeds. `talk.session.close` awaits the relay's whole
 *   close, drain included, before it answers (`handlers-CyY86NUR.mjs:7343-7364`,
 *   `closeRelaySession` 4409-4445). A retry that still finds the relay joins that
 *   same completion (4410-4413), so its success counts too.
 * - Not "Unknown Talk session": the relay leaves lookup at the start of its
 *   close, before the provider bridge and transcript drain finish
 *   (`finishRelaySessionClose`, 4446-4475: lookup removed at 4452-4454), so a retry during the drain is told
 *   it is unknown while it still counts against capacity (6179). Such a relay is
 *   draining: never retried again.
 * - Not the `close` / `session.closed` talk event of a relay the app is closing: it
 *   is broadcast once the bridge closes, while the relay is still draining
 *   (4457-4462, 3556-3565).
 * - The owning connection retiring: socket close runs the Talk connection
 *   cleanup (`ws-connection-q_UTneGL.mjs:476`), which closes every relay of
 *   that connection, draining ones included (`handlers-CyY86NUR.mjs:4390`,
 *   4476-4485). A replaced connection, or one that is no longer live (socket
 *   error or close), therefore drops this state.
 *
 * A draining relay (told "Unknown Talk session", or closed by the Gateway itself:
 * relay TTL, provider close) streams nothing more and cannot become a second live
 * call, so it is not tracked and never blocks a create. It still holds one of the two
 * relays a connection may have until its transcript is stored, and no event says when
 * that is. Only the Gateway knows, so the create is sent and the Gateway decides. Its
 * capacity refusal (`talkCapacityRefused`) opens nothing. The refusal is kept as
 * `full`, which never blocks a create either: it only says that a reconnect would make
 * room, until a create is accepted, a close is confirmed or the connection retires.
 */
export class VoiceRelayTransitions {
  private revision: number | null = null;
  private creates = new Set<object>();
  /** Relays whose close is unconfirmed, with their close attempts still awaiting an answer. */
  private relays = new Map<string, { pending: number }>();
  /** The Gateway refused the latest create for want of room. */
  private full = false;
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

  /** The Gateway opened a relay for the create, so it has room. */
  acceptCreate(token: object) {
    if (this.creates.has(token)) this.full = false;
    this.settleCreate(token);
  }

  /** The Gateway refused the create for want of room; nothing was opened. */
  refuseCreate(token: object) {
    if (this.creates.has(token)) this.full = true;
    this.settleCreate(token);
  }

  /** One close attempt for a relay. Any attempt that confirms it, or finds it draining, resolves the relay; others leave it unconfirmed. */
  trackClose(relaySessionId: string, close: Promise<CloseOutcome>) {
    this.sync();
    const entry = this.relays.get(relaySessionId) ?? { pending: 0 };
    this.relays.set(relaySessionId, entry);
    entry.pending += 1;
    const revision = this.revision;
    void close.then(outcome => {
      // An attempt of a retired connection no longer counts.
      if (revision !== this.revision) return;
      // A finished close frees room even for a relay already known to be draining.
      if (outcome === 'confirmed') this.full = false;
      if (this.relays.get(relaySessionId) === entry) {
        entry.pending -= 1;
        if (outcome !== 'unconfirmed') this.relays.delete(relaySessionId);
      }
      this.notify();
    });
  }

  /** Relays whose close is not confirmed; a start may retry them once. */
  unconfirmedRelays() {
    this.sync();
    return [...this.relays.keys()];
  }

  /** True when another create may be sent: no create and no close is unresolved. Room is the Gateway's to judge. */
  admitsCreate() {
    this.sync();
    return this.creates.size === 0 && this.relays.size === 0;
  }

  /** True when a new relay needs the connection retired first: something is unresolved, or the Gateway last had no room. */
  needsReconnect() { return !this.admitsCreate() || this.full; }

  /** Notices a retired or replaced connection, which drops this state. */
  refresh() { this.sync(); }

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
    if (current === this.revision && (live || (this.creates.size + this.relays.size === 0 && !this.full))) return;
    this.revision = current;
    this.creates.clear();
    this.relays.clear();
    this.full = false;
    this.notify();
  }

  private notify() {
    [...this.waiters].forEach(waiter => waiter());
    this.changed();
  }
}

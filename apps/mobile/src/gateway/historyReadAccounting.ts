import { isHistoryReadMethod, noteHistoryReadConnection, recordHistoryRead, type HistoryReadEvent, type HistoryReadMethod, type HistoryReadOrigin } from '../diagnostics/historyReadLedger';
import { noteStallActivity } from '../diagnostics/stallRecorder';

export type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';
type Read = { method: HistoryReadMethod; origin: HistoryReadOrigin };
type Recorder = (method: HistoryReadMethod, origin: HistoryReadOrigin, event: HistoryReadEvent, chars?: number) => void;
/** Bounded memory of timed-out ids, so a reply that arrives late still counts its size. */
const LATE_LIMIT = 32;

/** Transport-side custody of in-flight history-family request ids for one
 * client. It keeps only the id, method and origin, never parameters or replies,
 * and sizes a reply by the length the socket's text already carries. Counting
 * exact bytes walked every character of every history frame in JavaScript.
 * Every reply is also labelled for the stall recorder, by method and size.
 * `origin` attributes reads only and never reaches the wire. A frame the
 * socket refused to write is not a sent read and is not counted. */
export class HistoryReadAccounting {
  private inFlight = new Map<string, Read>();
  private late = new Map<string, Read>();
  private methods = new Map<string, string>();
  constructor(private readonly record: Recorder = recordHistoryRead, private readonly connection = noteHistoryReadConnection, private readonly activity = noteStallActivity) {}

  /** The request frame is now on the socket. */
  sent(id: string, method: string, origin: HistoryReadOrigin) {
    this.methods.set(id, method);
    if (!isHistoryReadMethod(method)) return;
    this.inFlight.set(id, { method, origin });
    this.record(method, origin, 'sent');
  }

  responded(id: string, frame: string, ok: unknown) {
    const method = take(this.methods, id);
    this.activity(method ? `res ${method}` : 'res late', frame.length);
    const read = take(this.inFlight, id);
    if (read) { this.record(read.method, read.origin, ok === true ? 'ok' : 'error', frame.length); return; }
    const late = take(this.late, id);
    if (late) this.record(late.method, late.origin, 'late', frame.length);
  }

  timedOut(id: string) {
    this.methods.delete(id);
    const read = take(this.inFlight, id); if (!read) return;
    this.record(read.method, read.origin, 'timeout');
    this.late.set(id, read);
    if (this.late.size > LATE_LIMIT) this.late.delete(this.late.keys().next().value!);
  }

  /** Disconnect or connection failure rejected every pending request. A
   * replaced socket's replies are discarded, so late ids are forgotten too. */
  dropAll() {
    for (const read of this.inFlight.values()) this.record(read.method, read.origin, 'dropped');
    this.inFlight.clear(); this.late.clear(); this.methods.clear();
  }

  connected() { this.connection(); }
}

function take<T>(map: Map<string, T>, id: string) {
  const value = map.get(id); if (value !== undefined) map.delete(id);
  return value;
}

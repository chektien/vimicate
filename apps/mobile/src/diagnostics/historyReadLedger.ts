import { sgtTimestamp } from './latestFatalDiagnostic';

/** Owners that originate Gateway history-family reads, in report order. A
 * coalesced caller joins an owner's request and adds nothing. `other` is the
 * transport default, so a nonzero `other` row names an unattributed caller. */
export const HISTORY_READ_ORIGINS = [
  'latest', 'runCompletion', 'finalRecovery', 'queue', 'discovery', 'discoveryDelta', 'narration', 'olderPaging', 'newerPaging', 'manual', 'other',
] as const;
export type HistoryReadOrigin = (typeof HISTORY_READ_ORIGINS)[number];
export const HISTORY_READ_METHODS = ['chat.history', 'vimicate.narration.page', 'vimicate.history.proof'] as const;
export type HistoryReadMethod = (typeof HISTORY_READ_METHODS)[number];
/** `sent` is a frame written to the socket. Every sent frame later settles as
 * exactly one of ok, error, timeout or dropped. `late` is a reply that arrived
 * after its timeout already settled it. */
export type HistoryReadEvent = 'sent' | 'ok' | 'error' | 'timeout' | 'dropped' | 'late';

type Counts = Record<Exclude<HistoryReadEvent, 'late'>, number> & { late: number; chars: number; maxChars: number; lateChars: number };
export type HistoryReadRow = Counts & { origin: HistoryReadOrigin; method: HistoryReadMethod };
export type HistoryReadSnapshot = { startedAt: number; capturedAt: number; connections: number; rows: HistoryReadRow[]; total: Counts };

const zero = (): Counts => ({ sent: 0, ok: 0, error: 0, timeout: 0, dropped: 0, late: 0, chars: 0, maxChars: 0, lateChars: 0 });

export function isHistoryReadMethod(method: string): method is HistoryReadMethod {
  return (HISTORY_READ_METHODS as readonly string[]).includes(method);
}

/** Process-wide aggregate counts. Fixed cardinality (origins × methods), no
 * session keys, request ids, parameters or payload text are retained. */
export class HistoryReadLedger {
  private rows = HISTORY_READ_ORIGINS.flatMap(() => HISTORY_READ_METHODS.map(zero));
  private startedAt: number;
  private connections = 0;
  constructor(private readonly now: () => number = Date.now) { this.startedAt = now(); }

  record(method: HistoryReadMethod, origin: HistoryReadOrigin, event: HistoryReadEvent, chars = 0) {
    const originIndex = HISTORY_READ_ORIGINS.indexOf(origin);
    const row = this.rows[(originIndex < 0 ? HISTORY_READ_ORIGINS.length - 1 : originIndex) * HISTORY_READ_METHODS.length + HISTORY_READ_METHODS.indexOf(method)];
    if (!row) return;
    row[event] += 1;
    if (event === 'late') row.lateChars += chars;
    else if (event === 'ok' || event === 'error') { row.chars += chars; row.maxChars = Math.max(row.maxChars, chars); }
  }

  noteConnection() { this.connections += 1; }

  snapshot(): HistoryReadSnapshot {
    const total = zero();
    const rows = this.rows.flatMap((counts, index) => {
      if (!Object.values(counts).some(Boolean)) return [];
      for (const key of Object.keys(total) as (keyof Counts)[]) total[key] = key === 'maxChars' ? Math.max(total.maxChars, counts.maxChars) : total[key] + counts[key];
      const origin = HISTORY_READ_ORIGINS[Math.floor(index / HISTORY_READ_METHODS.length)]!;
      return [{ origin, method: HISTORY_READ_METHODS[index % HISTORY_READ_METHODS.length]!, ...counts }];
    });
    return { startedAt: this.startedAt, capturedAt: this.now(), connections: this.connections, rows, total };
  }

  /** Closes the window atomically, returning its final counts. */
  reset() {
    const closed = this.snapshot();
    this.rows = HISTORY_READ_ORIGINS.flatMap(() => HISTORY_READ_METHODS.map(zero));
    this.startedAt = closed.capturedAt;
    this.connections = 0;
    return closed;
  }
}

const ledger = new HistoryReadLedger();
export function recordHistoryRead(method: HistoryReadMethod, origin: HistoryReadOrigin, event: HistoryReadEvent, chars = 0) { ledger.record(method, origin, event, chars); }
export function noteHistoryReadConnection() { ledger.noteConnection(); }
export function historyReadSnapshot() { return ledger.snapshot(); }
export function resetHistoryReads() { return ledger.reset(); }

function counts(row: Counts) {
  return `sent=${row.sent} ok=${row.ok} error=${row.error} timeout=${row.timeout} dropped=${row.dropped} chars=${row.chars} max=${row.maxChars} late=${row.late} lateChars=${row.lateChars}`;
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600); const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function historyReadText(snapshot: HistoryReadSnapshot) {
  const header = `history reads from ${sgtTimestamp(snapshot.startedAt)} to ${sgtTimestamp(snapshot.capturedAt)} (${duration(snapshot.capturedAt - snapshot.startedAt)}, ${snapshot.connections} Gateway connections, this launch only)`;
  const scope = 'sent counts JavaScript handoffs to an open socket, not confirmed Gateway receipt. Sends and outcomes count when each occurs, so replies can cross a reset. chars is the decoded length of response frames excluding lateChars. It is approximate: it equals the bytes for ASCII text and undercounts other text, by at most two thirds. Late tracking covers the last 32 timed-out IDs per client until connection loss. No message content is recorded by these counters.';
  const rows = snapshot.rows.map(row => `${row.origin} ${row.method} ${counts(row)}`);
  return [header, scope, ...(rows.length ? [...rows, `total ${counts(snapshot.total)}`] : ['(no history reads in this window)'])].join('\n');
}

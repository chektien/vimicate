import { describe, expect, it } from 'vitest';
import { HISTORY_READ_METHODS, HISTORY_READ_ORIGINS, HistoryReadLedger, historyReadText, type HistoryReadOrigin } from './historyReadLedger';

describe('history read ledger', () => {
  it('keeps fixed cardinality and no identifiers however many reads it records', () => {
    const ledger = new HistoryReadLedger(() => 0);
    for (let index = 0; index < 5_000; index += 1) {
      const origin = HISTORY_READ_ORIGINS[Math.floor(index / HISTORY_READ_METHODS.length) % HISTORY_READ_ORIGINS.length]!;
      const method = HISTORY_READ_METHODS[index % HISTORY_READ_METHODS.length]!;
      ledger.record(method, origin, 'sent');
      ledger.record(method, origin, 'ok', 10);
    }
    const snapshot = ledger.snapshot();
    expect(snapshot.rows).toHaveLength(HISTORY_READ_ORIGINS.length * HISTORY_READ_METHODS.length);
    expect(snapshot.total).toMatchObject({ sent: 5_000, ok: 5_000, chars: 50_000, maxChars: 10 });
    expect(Object.keys(snapshot.rows[0]!).sort()).toEqual(['chars', 'dropped', 'error', 'late', 'lateChars', 'maxChars', 'method', 'ok', 'origin', 'sent', 'timeout']);
  });

  it('files an unknown runtime origin under other rather than dropping it', () => {
    const ledger = new HistoryReadLedger(() => 0);
    ledger.record('chat.history', 'invented' as HistoryReadOrigin, 'sent');
    expect(ledger.snapshot().rows).toEqual([expect.objectContaining({ origin: 'other', method: 'chat.history', sent: 1 })]);
  });

  it('closes a window atomically on reset and starts the next one at the capture time', () => {
    let now = Date.UTC(2026, 10, 18, 6, 0, 0);
    const ledger = new HistoryReadLedger(() => now);
    ledger.noteConnection(); ledger.record('chat.history', 'latest', 'sent'); ledger.record('chat.history', 'latest', 'ok', 512);
    now += 90_000;
    const closed = ledger.reset();
    expect(closed).toMatchObject({ startedAt: Date.UTC(2026, 10, 18, 6, 0, 0), capturedAt: now, connections: 1, total: expect.objectContaining({ sent: 1, ok: 1, chars: 512 }) });
    now += 5_000;
    expect(ledger.snapshot()).toMatchObject({ startedAt: closed.capturedAt, capturedAt: now, connections: 0, rows: [] });
  });

  // Exact report contract read on device after a busy session.
  it('reports exact counts and sizes by origin and method in a fixed order', () => {
    let now = Date.UTC(2026, 10, 18, 6, 0, 0);
    const ledger = new HistoryReadLedger(() => now);
    ledger.noteConnection(); ledger.noteConnection();
    ledger.record('vimicate.narration.page', 'narration', 'sent'); ledger.record('vimicate.narration.page', 'narration', 'ok', 300);
    ledger.record('chat.history', 'queue', 'sent'); ledger.record('chat.history', 'queue', 'error', 90);
    ledger.record('chat.history', 'latest', 'sent'); ledger.record('chat.history', 'latest', 'timeout'); ledger.record('chat.history', 'latest', 'late', 4_000);
    ledger.record('chat.history', 'latest', 'sent'); ledger.record('chat.history', 'latest', 'ok', 2_000);
    ledger.record('chat.history', 'finalRecovery', 'sent'); ledger.record('chat.history', 'finalRecovery', 'dropped');
    now += 3_723_000;
    expect(historyReadText(ledger.snapshot())).toBe([
      'history reads from 2026-11-18 14:00:00 SGT to 2026-11-18 15:02:03 SGT (1h 02m 03s, 2 Gateway connections, this launch only)',
      'sent counts JavaScript handoffs to an open socket, not confirmed Gateway receipt. Sends and outcomes count when each occurs, so replies can cross a reset. chars is the decoded length of response frames excluding lateChars. It is approximate: it equals the bytes for ASCII text and undercounts other text, by at most two thirds. Late tracking covers the last 32 timed-out IDs per client until connection loss. No message content is recorded by these counters.',
      'latest chat.history sent=2 ok=1 error=0 timeout=1 dropped=0 chars=2000 max=2000 late=1 lateChars=4000',
      'finalRecovery chat.history sent=1 ok=0 error=0 timeout=0 dropped=1 chars=0 max=0 late=0 lateChars=0',
      'queue chat.history sent=1 ok=0 error=1 timeout=0 dropped=0 chars=90 max=90 late=0 lateChars=0',
      'narration vimicate.narration.page sent=1 ok=1 error=0 timeout=0 dropped=0 chars=300 max=300 late=0 lateChars=0',
      'total sent=5 ok=2 error=1 timeout=1 dropped=1 chars=2390 max=2000 late=1 lateChars=4000',
    ].join('\n'));
    expect(historyReadText(new HistoryReadLedger(() => now).snapshot()).split('\n')[2]).toBe('(no history reads in this window)');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { transcriptChronology, transcriptTimestamp } from './transcriptChronology';

describe('transcript chronology', () => {
  it('keeps undated rows transparent and emits dividers only when the dated day changes', () => {
    const now = new Date(2026, 7, 25, 8, 30);
    const chronology = transcriptChronology([
      { id: 'a', role: 'assistant', text: 'a', timestamp: String(new Date(2026, 7, 24, 20, 4).getTime()) },
      { id: 'b', role: 'tool', text: 'b' },
      { id: 'c', role: 'assistant', text: 'c', timestamp: String(new Date(2026, 7, 24, 22, 9).getTime()) },
      { id: 'd', role: 'user', text: 'd', timestamp: String(new Date(2026, 7, 25, 8, 13).getTime()) },
    ], now);
    expect(chronology.map((value) => value.dividerLabel)).toEqual(['Yesterday', undefined, undefined, 'Today']);
    expect(chronology[3]).toMatchObject({ timeLabel: '08:13', focusedTimeLabel: 'Aug 25, 08:13' });
  });

  it('accepts ISO, unix-second, and unix-millisecond gateway timestamps', () => {
    expect(transcriptTimestamp('2026-08-25T00:13:00Z')).not.toBeNull();
    expect(transcriptTimestamp('1787616780')?.getTime()).toBe(1_787_616_780_000);
    expect(transcriptTimestamp('1787616780000')?.getTime()).toBe(1_787_616_780_000);
  });

  describe('date labels', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    const at = (...value: [number, number, number, number, number]) => String(new Date(...value).getTime());
    const rows = (timestamps: string[]) => timestamps.map((timestamp, index) => ({ id: String(index), role: 'assistant' as const, text: 'x', timestamp }));

    // Formatting a date builds a native formatter. A publication formatted one per
    // message, for labels that differ only by day.
    it('formats each day once across rows and publications', () => {
      const format = vi.spyOn(Date.prototype, 'toLocaleDateString');
      const messages = rows(Array.from({ length: 300 }, (_, index) => at(2031, 4, 1 + index % 3, index % 24, index % 60)));
      const first = transcriptChronology(messages, new Date(2031, 4, 3, 12));
      const formatted = format.mock.calls.length;
      expect(transcriptChronology(messages, new Date(2031, 4, 3, 12))).toEqual(first);
      expect(formatted).toBeLessThanOrEqual(6); expect(format.mock.calls.length).toBe(formatted);
    });

    it('matches the platform formatter for every label it reuses', () => {
      const now = new Date(2032, 1, 29, 12); const day = { month: 'short', day: 'numeric' } as const;
      const dates = [new Date(2032, 1, 29, 1), new Date(2032, 1, 28, 1), new Date(2032, 0, 1, 1), new Date(2031, 11, 31, 1), new Date(2031, 1, 28, 1), new Date(2030, 1, 28, 1)];
      const labels = transcriptChronology(rows(dates.map(date => String(date.getTime()))), now);
      expect(labels.map(label => label.focusedTimeLabel)).toEqual(dates.map(date => `${date.toLocaleDateString(undefined, day)}, 01:00`));
      expect(labels.map(label => label.dividerLabel)).toEqual(['Today', 'Yesterday', dates[2]!.toLocaleDateString(undefined, { weekday: 'short', ...day }),
        ...dates.slice(3).map(date => `${date.toLocaleDateString(undefined, day)}, ${date.getFullYear()}`)]);
    });

    it('keeps a bounded number of days', () => {
      const format = vi.spyOn(Date.prototype, 'toLocaleDateString'); const now = new Date(2060, 0, 1);
      const days = (from: number, to: number) => rows(Array.from({ length: to - from }, (_, index) => at(2040, 0, 1 + from + index, 1, 0)));
      transcriptChronology(days(0, 1), now); transcriptChronology(days(1, 1_200), now);
      const before = format.mock.calls.length; transcriptChronology(days(0, 1), now); expect(format.mock.calls.length).toBeGreaterThan(before);
    });
  });
});

import { describe, expect, it } from 'vitest';
import { usageFollowUpDelay } from './providerUsageFreshness';

const now = Date.UTC(2026, 10, 20, 11, 0);
const base = { requestedAt: now, requiredAt: 0, now };

describe('provider usage follow-up delay', () => {
  it('accepts a summary inside the Gateway cache lifetime', () => {
    expect(usageFollowUpDelay({ ...base, updatedAt: now - 59_999 })).toBeNull();
  });
  it('revalidates once the expired summary has certainly lapsed, at least 5 s on', () => {
    // updatedAt marks the refresh start; the Gateway keeps it 60 s after completion.
    expect(usageFollowUpDelay({ ...base, updatedAt: now - 60_000 })).toBe(10_000);
    expect(usageFollowUpDelay({ ...base, updatedAt: now - 68_000 })).toBe(5_000);
  });
  it('waits for a cached pre-turn summary to lapse, within bounds', () => {
    expect(usageFollowUpDelay({ ...base, updatedAt: now - 30_000, requiredAt: now - 1_000 })).toBe(40_000);
    expect(usageFollowUpDelay({ ...base, updatedAt: now - 1_000, requiredAt: now })).toBe(69_000);
    expect(usageFollowUpDelay({ ...base, updatedAt: now + 50_000, requiredAt: now + 60_000 })).toBe(70_000);
  });
  it.each([undefined, null, 'soon', 0, Number.NaN])('cannot judge a summary without a time %#', (updatedAt) => {
    expect(usageFollowUpDelay({ ...base, updatedAt, requiredAt: now })).toBeNull();
  });
});

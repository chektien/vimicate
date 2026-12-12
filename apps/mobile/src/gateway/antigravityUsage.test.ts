import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { antigravityFollowUpDelay, antigravityGroupForModel, antigravityProviderRows } from './antigravityUsage';
import { providerQuotaForProject } from './providerQuota';
import { readUsage } from './providerUsagePolicy';

const now = Date.UTC(2026, 11, 10, 12, 0);
/** The plugin's answer for a synthetic `agy usage` reading. */
const reading = (gemini5h = 92, observedAt = now - 10_000) => ({ schemaVersion: 1, observedAt, groups: [
  { id: 'gemini', name: 'Gemini Models', windows: [
    { label: '5h', percentLeft: gemini5h, resetAt: now + (2 * 60 + 47) * 60_000 }, { label: 'Week', percentLeft: 97.6, resetAt: now + 7 * 24 * 3_600_000 }] },
  { id: '3p', name: 'Claude and GPT models', windows: [{ label: '5h', percentLeft: 100 }, { label: 'Week', percentLeft: 100 }] },
] });
const neon = { modelProvider: 'acp-antigravity', model: 'gemini-4-neon' } as never;
const unknownMethod = () => Object.assign(new Error('unknown method: vimicate.antigravity.usage'), { gatewayCode: 'INVALID_REQUEST' });

function gateway(antigravity: () => unknown) {
  return vi.fn(async (method: string) => {
    if (method === 'models.authStatus') return { ts: now, providers: [] };
    if (method === 'usage.status') return { updatedAt: now, providers: [{ provider: 'openai', windows: [{ label: '168h', usedPercent: 10 }] }] };
    if (method === 'vimicate.antigravity.usage') return antigravity();
    throw new Error(`unexpected ${method}`);
  });
}
const quotaFor = (payload: Record<string, unknown>, project = neon, connection: 'connected' | 'disconnected' = 'connected') =>
  providerQuotaForProject({ phase: 'ready', snapshot: { payload, receivedAt: now } }, project, now, connection);

describe('Antigravity quota in the status line', () => {
  // readUsage estimates the Gateway clock offset from the device clock, so pin it to the fixture's time.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
  afterEach(() => { vi.useRealTimers(); });
  it('shows the Gemini group on a Neon, Carbon or Hydrogen thread', async () => {
    const read = await readUsage(gateway(() => reading()), 'wss://home.example', [], now, [], () => true, 'main');
    for (const model of ['gemini-4-neon', 'gemini-4-carbon', 'acp-antigravity/gemini-4-hydrogen']) {
      expect(quotaFor(read.payload, { modelProvider: 'acp-antigravity', model } as never)).toEqual({ provider: 'acp-antigravity', text: '5h 92% 2h47m · Week 98% 7d', tone: 'normal' });
    }
    // Other providers keep their own rows.
    expect(quotaFor(read.payload, { modelProvider: 'openai', model: 'gpt-6.2-astra' } as never)?.text).toBe('7d 90%');
  });
  it('shows the Claude and GPT group for those models and nothing for an unknown model', async () => {
    const read = await readUsage(gateway(() => reading()), 'wss://home.example', [], now, [], () => true, 'main');
    expect(quotaFor(read.payload, { modelProvider: 'acp-antigravity', model: 'claude-opus-5-5' } as never)?.text).toBe('5h 100% · Week 100%');
    expect(quotaFor(read.payload, { modelProvider: 'acp-antigravity', model: 'orchestrator' } as never)?.text).toBe('quota unavailable');
  });
  it('warns at 15% or less and keeps the offline and staleness behaviour', async () => {
    const low = await readUsage(gateway(() => reading(15)), 'wss://home.example', [], now, [], () => true, 'main');
    expect(quotaFor(low.payload)).toMatchObject({ tone: 'warning', text: expect.stringContaining('5h 15%') });
    expect(quotaFor(low.payload, neon, 'disconnected')).toEqual({ provider: 'acp-antigravity', text: 'quota offline', tone: 'unavailable' });
    const old = await readUsage(gateway(() => reading(50, now - 3 * 60_000)), 'wss://home.example', [], now, [], () => true, 'main');
    expect(quotaFor(old.payload)?.text).toMatch(/^last known 3m · 5h 50%/);
  });
  it('says the quota is unavailable when agy fails, through an error row and never with figures', async () => {
    for (const answer of [() => ({ schemaVersion: 1, error: 'agy usage timed out' }), () => { throw new Error('vimicate.antigravity.usage timed out'); }, () => ({ nonsense: true })]) {
      const read = await readUsage(gateway(answer), 'wss://home.example', [], now, [], () => true, 'main');
      const rows = (read.payload.providers as Record<string, unknown>[]).filter(row => row.provider === 'acp-antigravity');
      // One error row, not merely an absent row (which would read the same in the status line).
      expect(rows).toEqual([{ provider: 'acp-antigravity', error: expect.any(String) }]);
      expect(quotaFor(read.payload)).toEqual({ provider: 'acp-antigravity', text: 'quota unavailable', tone: 'unavailable' });
      expect(read.antigravityObservedAt).toBeNull();
    }
  });
  it('judges the Antigravity reading by its own time, not by the usage.status summary', async () => {
    for (const updatedAt of [now - 9 * 60_000, now - 11 * 60_000, now + 5 * 60_000]) {
      const request = vi.fn(async (method: string) => method === 'models.authStatus' ? { ts: now, providers: [] }
        : method === 'usage.status' ? { updatedAt, providers: [] } : reading());
      const read = await readUsage(request, 'wss://home.example', [], now, [], () => true, 'main');
      expect(quotaFor(read.payload)?.text).toBe('5h 92% 2h47m · Week 98% 7d');
    }
  });
  it('drops a window whose percentage is out of range', () => {
    const answer = reading();
    answer.groups[0]!.windows[0]!.percentLeft = 140;
    expect(antigravityProviderRows(answer).rows[0]!.windows).toEqual([{ label: 'Week', percentLeft: 97.6, resetAt: now + 7 * 24 * 3_600_000 }]);
  });
  it('adds nothing on a Gateway whose plugin lacks the method', async () => {
    const read = await readUsage(gateway(() => { throw unknownMethod(); }), 'wss://home.example', [], now, [], () => true, 'main');
    expect((read.payload.providers as unknown[]).length).toBe(1);
    expect(read.antigravityObservedAt).toBeNull();
  });
  it('moves the reading time onto the device clock and maps models to groups', () => {
    const rows = antigravityProviderRows(reading(92, now), 2_000);
    expect(rows.observedAt).toBe(now - 2_000);
    expect(rows.rows.map(row => row.antigravityGroup)).toEqual(['gemini', '3p']);
    expect(antigravityGroupForModel('gemini-4-neon')).toBe('gemini');
    expect(antigravityGroupForModel('acp-antigravity/claude-sonnet-5-5')).toBe('3p');
    expect(antigravityGroupForModel('gpt-6')).toBe('3p');
    expect(antigravityGroupForModel('geminiish')).toBeNull();
    expect(antigravityGroupForModel(undefined)).toBeNull();
  });
  it('asks again after a turn only when the host reading predates it', () => {
    expect(antigravityFollowUpDelay({ observedAt: now - 1_000, requiredAt: now - 5_000, now })).toBeNull();
    expect(antigravityFollowUpDelay({ observedAt: null, requiredAt: now, now })).toBeNull();
    // Read 10 s ago, before the turn ended: ask once the host's 30 s reuse has lapsed.
    expect(antigravityFollowUpDelay({ observedAt: now - 10_000, requiredAt: now - 1_000, now })).toBe(23_000);
    expect(antigravityFollowUpDelay({ observedAt: now - 60_000, requiredAt: now, now })).toBe(5_000);
  });
});

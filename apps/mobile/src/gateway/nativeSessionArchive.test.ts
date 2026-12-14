import { describe, expect, it, vi } from 'vitest';
import { ARCHIVE_CHECK_CONCURRENCY, ARCHIVE_CHECK_RETRY_MS, ARCHIVE_CHECKS_PER_PASS, NativeSessionArchive } from './nativeSessionArchive';

const archived = { session: { key: 'x', archived: true, archivedAt: 1 } };
const present = { session: { key: 'x', archived: false } };
const live = (...keys: string[]) => new Set(keys);

describe('native session archive discovery', () => {
  it('checks only registry keys missing from the census, once, and reports newly archived keys', async () => {
    const archive = new NativeSessionArchive();
    const describeSession = vi.fn(async (key: string) => key === 'gone' ? archived : key === 'fresh' ? { session: null } : present);
    expect(archive.observe(live('listed'), ['listed', 'gone', 'fresh'])).toEqual(['gone', 'fresh']);
    // A pending key is not requested twice by an overlapping census.
    expect(archive.observe(live('listed'), ['listed', 'gone', 'fresh'])).toEqual([]);
    expect(await archive.check(['gone', 'fresh'], describeSession)).toBe(true);
    expect(describeSession.mock.calls.map(([key]) => key)).toEqual(['gone', 'fresh']);
    expect([...archive.archivedKeys()]).toEqual(['gone']);
    expect(archive.isArchived('gone')).toBe(true);
    expect(archive.isArchived('fresh')).toBe(false);
    expect(archive.observe(live('listed'), ['listed', 'gone', 'fresh'])).toEqual([]);
  });

  it('forgets a key as soon as the census lists it again, so restoring a session reveals it', async () => {
    const archive = new NativeSessionArchive();
    archive.observe(live(), ['gone']); await archive.check(['gone'], async () => archived);
    expect(archive.observe(live('gone'), ['gone'])).toEqual([]);
    expect(archive.isArchived('gone')).toBe(false);
    expect(archive.archivedKeys().size).toBe(0);
  });

  it('rechecks a key that newly goes missing, and present keys after a catalog change', async () => {
    const archive = new NativeSessionArchive();
    archive.observe(live(), ['fresh']); await archive.check(['fresh'], async () => present);
    expect(archive.observe(live(), ['fresh'])).toEqual([]);
    expect(archive.observe(live(), ['fresh'], 'catalog')).toEqual(['fresh']);
    await archive.check(['fresh'], async () => present);
    // Listed, then missing again: the old answer no longer describes it.
    archive.observe(live('fresh'), ['fresh']);
    expect(archive.observe(live(), ['fresh'])).toEqual(['fresh']);
    await archive.check(['fresh'], async () => archived);
    // Archived answers survive a catalog change. Only listing them again clears them.
    expect(archive.observe(live(), ['fresh'], 'catalog')).toEqual([]);
    expect(archive.isArchived('fresh')).toBe(true);
  });

  it('bounds each pass and its concurrency', async () => {
    const archive = new NativeSessionArchive();
    const keys = Array.from({ length: ARCHIVE_CHECKS_PER_PASS + 5 }, (_, index) => `k${index}`);
    const first = archive.observe(live(), keys);
    expect(first).toHaveLength(ARCHIVE_CHECKS_PER_PASS);
    let inFlight = 0; let peak = 0;
    await archive.check(first, async () => { inFlight++; peak = Math.max(peak, inFlight); await Promise.resolve(); await Promise.resolve(); inFlight--; return present; });
    expect(peak).toBe(ARCHIVE_CHECK_CONCURRENCY);
    expect(archive.observe(live(), keys)).toEqual(keys.slice(ARCHIVE_CHECKS_PER_PASS));
  });

  it('treats failures and malformed answers as unknown and retries them only after the interval', async () => {
    const archive = new NativeSessionArchive();
    archive.observe(live(), ['a', 'b'], 'routine', 1000);
    expect(await archive.check(['a', 'b'], async key => { if (key === 'a') throw new Error('timeout'); return { session: { archived: 'yes' } }; }, () => true, 1000)).toBe(false);
    expect(archive.archivedKeys().size).toBe(0);
    expect(archive.observe(live(), ['a', 'b'], 'routine', 1000 + ARCHIVE_CHECK_RETRY_MS - 1)).toEqual([]);
    expect(archive.observe(live(), ['a', 'b'], 'routine', 1000 + ARCHIVE_CHECK_RETRY_MS)).toEqual(['a', 'b']);
  });

  it('drops answers that arrive after clear or after the key was listed', async () => {
    const archive = new NativeSessionArchive();
    archive.observe(live(), ['a', 'b']);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const pending = archive.check(['a', 'b'], async () => { await gate; return archived; });
    archive.observe(live('b'), ['a', 'b']);
    archive.clear();
    release();
    expect(await pending).toBe(false);
    expect(archive.archivedKeys().size).toBe(0);
  });

  it('sends no queued check after clear, even with more keys than the concurrency', async () => {
    const archive = new NativeSessionArchive();
    const keys = Array.from({ length: ARCHIVE_CHECK_CONCURRENCY + 3 }, (_, index) => `k${index}`);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const describeSession = vi.fn(async () => { await gate; return archived; });
    const pending = archive.check(archive.observe(live(), keys), describeSession);
    expect(describeSession).toHaveBeenCalledTimes(ARCHIVE_CHECK_CONCURRENCY);
    archive.clear(); release();
    expect(await pending).toBe(false);
    expect(describeSession).toHaveBeenCalledTimes(ARCHIVE_CHECK_CONCURRENCY);
    expect(archive.archivedKeys().size).toBe(0);
  });

  it('stops when its owner retires and asks about unanswered keys again on the next census', async () => {
    const archive = new NativeSessionArchive(); let owned = true;
    const keys = Array.from({ length: ARCHIVE_CHECK_CONCURRENCY + 3 }, (_, index) => `k${index}`);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const describeSession = vi.fn(async () => { await gate; return archived; });
    const pending = archive.check(archive.observe(live(), keys), describeSession, () => owned);
    owned = false; release();
    expect(await pending).toBe(false);
    expect(describeSession).toHaveBeenCalledTimes(ARCHIVE_CHECK_CONCURRENCY);
    expect(archive.archivedKeys().size).toBe(0);
    expect(archive.observe(live(), keys)).toEqual(keys);
  });

  it('never lets an older answer overwrite the check of a key that went missing again', async () => {
    const archive = new NativeSessionArchive();
    let releaseOld!: () => void; const oldGate = new Promise<void>(resolve => { releaseOld = resolve; });
    const old = archive.check(archive.observe(live(), ['k']), async () => { await oldGate; return archived; });
    archive.observe(live('k'), ['k']);
    expect(archive.observe(live(), ['k'])).toEqual(['k']);
    let releaseNew!: () => void; const newGate = new Promise<void>(resolve => { releaseNew = resolve; });
    const fresh = archive.check(['k'], async () => { await newGate; return present; });
    releaseOld();
    expect(await old).toBe(false);
    expect(archive.isArchived('k')).toBe(false);
    releaseNew();
    expect(await fresh).toBe(false);
    expect(archive.isArchived('k')).toBe(false);
  });

  it('rechecks archived keys on an explicit refresh, keeping them hidden until OpenClaw answers', async () => {
    const archive = new NativeSessionArchive();
    await archive.check(archive.observe(live(), ['k', 'other']), async () => archived);
    expect(archive.observe(live(), ['k', 'other'], 'catalog')).toEqual([]);
    expect(archive.observe(live(), ['k', 'other'], 'explicit')).toEqual(['k', 'other']);
    expect(archive.isArchived('k')).toBe(true);
    // Restored but still unlisted: the answer reveals it. A failed answer keeps today's display.
    expect(await archive.check(['k', 'other'], async key => { if (key === 'other') throw new Error('timeout'); return present; })).toBe(true);
    expect(archive.isArchived('k')).toBe(false);
    expect(archive.isArchived('other')).toBe(true);
  });

  it('keeps an archived key hidden when its recheck is abandoned, and asks again next time', async () => {
    const archive = new NativeSessionArchive();
    await archive.check(archive.observe(live(), ['k']), async () => archived);
    expect(archive.observe(live(), ['k'], 'explicit')).toEqual(['k']);
    const describeSession = vi.fn(async () => present);
    expect(await archive.check(['k'], describeSession, () => false)).toBe(false);
    expect(describeSession).not.toHaveBeenCalled();
    expect(archive.isArchived('k')).toBe(true);
    expect(archive.observe(live(), ['k'])).toEqual(['k']);
  });

  it('keeps facts only for registry keys that are still missing', async () => {
    const archive = new NativeSessionArchive();
    archive.observe(live(), ['a']); await archive.check(['a'], async () => archived);
    archive.observe(live(), []);
    expect(archive.isArchived('a')).toBe(false);
  });
});

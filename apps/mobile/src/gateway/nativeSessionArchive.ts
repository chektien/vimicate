import { z } from 'zod';

// One pass checks at most this many keys, this many at a time. A failed or
// malformed answer is unknown and the key keeps today's display until a retry.
export const ARCHIVE_CHECKS_PER_PASS = 16;
export const ARCHIVE_CHECK_CONCURRENCY = 4;
export const ARCHIVE_CHECK_RETRY_MS = 60_000;

const describeSchema = z.looseObject({ session: z.looseObject({ archived: z.boolean().optional() }).nullable() });
/** `archived` is what the sidebar shows now. A recheck keeps it until OpenClaw answers. */
type Fact = { state: 'pending' | 'archived' | 'stale' | 'present' | 'unknown'; archived: boolean; at: number };
type Describe = (sessionKey: string) => Promise<unknown>;
/** Routine census, a catalog change, or a refresh the user asked for. */
export type ArchiveRefresh = 'routine' | 'catalog' | 'explicit';

/**
 * Which registry threads OpenClaw has archived. `sessions.list` omits archived
 * sessions, so only registry keys a census did not list are asked about, one
 * exact `sessions.describe` each, instead of fetching the whole archived list.
 * Facts exist only for keys missing from consecutive censuses, so the cache is
 * bounded by the registry, listing a key forgets it, and a key that newly goes
 * missing is asked about again. A catalog change rechecks keys last seen present,
 * and an explicit refresh also rechecks archived and failed ones. Each check
 * commits only to the exact pending fact it was started for. Nothing here writes
 * the registry.
 */
export class NativeSessionArchive {
  private facts = new Map<string, Fact>();
  private epoch = 0;

  /** Drops every fact and stops checks in flight before their next request. */
  clear() { this.epoch++; this.facts.clear(); }

  isArchived(sessionKey: string) { return this.facts.get(sessionKey)?.archived === true; }

  archivedKeys(): ReadonlySet<string> {
    return new Set([...this.facts].flatMap(([key, fact]) => fact.archived ? [key] : []));
  }

  /** Accepts one census. Returns the keys to check now, already marked pending. */
  observe(listed: ReadonlySet<string>, registryKeys: readonly string[], refresh: ArchiveRefresh = 'routine', now = Date.now()) {
    const missing = new Set(registryKeys.filter(key => !listed.has(key)));
    for (const [key, fact] of this.facts) {
      if (!missing.has(key) || (refresh !== 'routine' && fact.state === 'present')) this.facts.delete(key);
      else if (refresh === 'explicit' && (fact.state === 'archived' || fact.state === 'unknown')) this.facts.set(key, { ...fact, state: 'stale' });
    }
    const due = [...missing].filter(key => {
      const fact = this.facts.get(key);
      return !fact || fact.state === 'stale' || (fact.state === 'unknown' && now - fact.at >= ARCHIVE_CHECK_RETRY_MS);
    }).slice(0, ARCHIVE_CHECKS_PER_PASS);
    for (const key of due) this.facts.set(key, { state: 'pending', archived: this.isArchived(key), at: now });
    return due;
  }

  /**
   * Asks OpenClaw about the given pending keys while `owns` holds. True when
   * what the sidebar should show changed. Keys left unanswered when the owner
   * retires keep their display and are asked about again on the next census.
   */
  async check(keys: readonly string[], describe: Describe, owns: () => boolean = () => true, now = Date.now()) {
    const epoch = this.epoch; const live = () => epoch === this.epoch && owns();
    const expected = new Map(keys.flatMap(key => { const fact = this.facts.get(key); return fact?.state === 'pending' ? [[key, fact] as const] : []; }));
    const queue = [...expected.keys()]; let changed = false;
    const worker = async () => {
      while (live() && queue.length) {
        const key = queue.shift()!; const asked = expected.get(key)!;
        const answer = await describeFact(describe, key, now, asked.archived);
        if (!live()) break;
        if (this.facts.get(key) !== asked) continue;
        this.facts.set(key, answer);
        if (answer.archived !== asked.archived) changed = true;
      }
    };
    await Promise.all(Array.from({ length: Math.min(ARCHIVE_CHECK_CONCURRENCY, queue.length) }, worker));
    if (live()) return changed;
    if (epoch !== this.epoch) return false;
    for (const [key, asked] of expected) {
      if (this.facts.get(key) !== asked) continue;
      if (asked.archived) this.facts.set(key, { ...asked, state: 'stale' }); else this.facts.delete(key);
    }
    return false;
  }
}

async function describeFact(describe: Describe, key: string, at: number, archivedBefore: boolean): Promise<Fact> {
  try {
    const parsed = describeSchema.safeParse(await describe(key));
    if (!parsed.success) return { state: 'unknown', archived: archivedBefore, at };
    // A key OpenClaw does not know (`session: null`) is not archived there.
    const archived = parsed.data.session?.archived === true;
    return { state: archived ? 'archived' : 'present', archived, at };
  } catch { return { state: 'unknown', archived: archivedBefore, at }; }
}

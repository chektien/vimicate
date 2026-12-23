import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SharedNarrationHydration } from './sharedNarrationHydration';
import { loadSharedNarration } from './sharedNarration';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

const state = { sessionKey: 'example', sessionId: 'gen' };
type Row = { runId: string; itemId: string; text: string; firstSequence: number; lastSequence: number; firstTimestampMs: number; lastTimestampMs: number; revision: number };
const row = (n: number, text = 'progress ' + n): Row => ({ runId: 'run', itemId: String(n), text, firstSequence: n + 1, lastSequence: n + 1, firstTimestampMs: 1000 + n, lastTimestampMs: 1000 + n, revision: 1 });

/** The host contract: a fresh read starts at 0 and opens a view, and a view's token may read any cursor. */
function host(records: Row[]) {
  const views = new Map<string, Row[]>(); const reads: { cursor: number; count: number }[] = [];
  const store = { records };
  const request = vi.fn(async (params: Record<string, unknown>) => {
    const cursor = params.cursor as number; let token = params.snapshotToken as string | undefined;
    if (!token) {
      if (cursor !== 0) throw new Error('vimicate shared narration: snapshot changed');
      token = String(views.size).padStart(43, 'A'); views.set(token, store.records.map(item => ({ ...item })));
    }
    const view = views.get(token); if (!view) throw new Error('vimicate shared narration: snapshot changed');
    const page = view.slice(cursor, cursor + (params.limit as number)); const next = cursor + page.length;
    reads.push({ cursor, count: page.length });
    return { contract: 'shared-narration-v1', stableSessionKey: 'example', sessionId: 'gen', snapshotToken: token, cursor,
      totalRecords: view.length, records: page, hasMore: next < view.length, ...(next < view.length ? { nextCursor: next } : {}) };
  });
  return { store, reads, transport: { sharedNarrationRequest: request } };
}
const hydration = () => { const owner = new SharedNarrationHydration(); owner.configure(state); return owner; };
const read = (owner: SharedNarrationHydration, transport: ReturnType<typeof host>['transport'], shown: WorkspaceMessage[] = []) => owner.hydrate(transport, state, () => true, () => undefined, shown);
const complete = (owner: SharedNarrationHydration, transport: ReturnType<typeof host>['transport']) => owner.hydrate(transport, state, () => true, () => undefined);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('refreshes a long snapshot from its tail and still equals a complete read', async () => {
  const gateway = host(Array.from({ length: 2000 }, (_, n) => row(n))); const owner = hydration();
  const first = await read(owner, gateway.transport); expect(gateway.reads).toHaveLength(16);
  gateway.reads.length = 0;
  gateway.store.records = [...gateway.store.records.slice(0, -1), row(1999, 'progress 1999 and more'), row(2000), row(2001)];
  const second = await read(owner, gateway.transport);
  expect(gateway.reads).toEqual([{ cursor: 0, count: 1 }, { cursor: 1874, count: 128 }]);
  expect(second).toEqual(await loadSharedNarration(gateway.transport, state));
  expect(second![10]).toBe(first![10]);
});

it('follows a full store as it drops its oldest records', async () => {
  const gateway = host(Array.from({ length: 2048 }, (_, n) => row(n))); const owner = hydration();
  await read(owner, gateway.transport); gateway.reads.length = 0;
  gateway.store.records = Array.from({ length: 2048 }, (_, n) => row(n + 3));
  const next = await read(owner, gateway.transport);
  expect(gateway.reads).toHaveLength(2);
  expect(next).toEqual(await loadSharedNarration(gateway.transport, state));
});

it.each([
  ['more new records than one page', () => Array.from({ length: 900 }, (_, n) => row(n))],
  ['a record removed from the middle', () => Array.from({ length: 600 }, (_, n) => row(n)).filter((_, n) => n !== 200)],
  ['a record inserted in the middle', () => { const all = Array.from({ length: 600 }, (_, n) => row(n)); all.splice(200, 0, { ...row(200), itemId: 'late' }); return all; }],
  ['another store', () => Array.from({ length: 600 }, (_, n) => ({ ...row(n), runId: 'other' }))],
  ['a shorter store', () => Array.from({ length: 5 }, (_, n) => row(n))],
])('reads everything again after %s', async (_name, change) => {
  const gateway = host(Array.from({ length: 600 }, (_, n) => row(n))); const owner = hydration();
  await read(owner, gateway.transport);
  gateway.store.records = change();
  expect(await read(owner, gateway.transport)).toEqual(await loadSharedNarration(gateway.transport, state));
});

it('confirms the whole snapshot again after five minutes and reads a short one in full', async () => {
  const gateway = host(Array.from({ length: 600 }, (_, n) => row(n))); const owner = hydration();
  await read(owner, gateway.transport); gateway.reads.length = 0;
  vi.advanceTimersByTime(5 * 60_000 + 1);
  await read(owner, gateway.transport); expect(gateway.reads).toHaveLength(5);
  const short = host(Array.from({ length: 100 }, (_, n) => row(n))); const small = hydration();
  await read(small, short.transport); await read(small, short.transport);
  expect(short.reads).toEqual([{ cursor: 0, count: 100 }, { cursor: 0, count: 100 }]);
});

const long = () => Array.from({ length: 600 }, (_, n) => row(n));
const revise = (records: Row[], n: number) => records.map((item, index) => index === n ? { ...item, text: item.text + ' and more', lastSequence: 900, lastTimestampMs: 5000, revision: 2 } : item);

it('reads everything again when the first record was revised', async () => {
  const gateway = host(long()); const owner = hydration(); await read(owner, gateway.transport);
  gateway.store.records = revise(gateway.store.records, 0);
  expect((await read(owner, gateway.transport))![0]!.text).toBe('progress 0 and more');
});

it('reads everything again when a shown row carries newer text for a record before the last page', async () => {
  const gateway = host(long()); const owner = hydration(); const held = (await read(owner, gateway.transport))!;
  gateway.store.records = revise(gateway.store.records, 300);
  const shown = [{ ...held[300]!, source: 'live' as const, text: 'progress 300 and more\n' }];
  expect((await read(owner, gateway.transport, shown))![300]!.text).toBe('progress 300 and more');
  gateway.reads.length = 0; await read(owner, gateway.transport, shown);
  expect(gateway.reads).toHaveLength(2);
});

it('keeps complete reads for history loads, a joined history load and the first refresh after a pause', async () => {
  const gateway = host(long()); const owner = hydration(); await read(owner, gateway.transport);
  gateway.store.records = revise(gateway.store.records, 300);
  expect((await complete(owner, gateway.transport))![300]!.text).toBe('progress 300 and more');
  gateway.store.records = revise(gateway.store.records, 301);
  const [live, joined] = await Promise.all([read(owner, gateway.transport), complete(owner, gateway.transport)]);
  expect(live![301]!.text).toBe('progress 301 and more'); expect(joined).toBe(live);
  gateway.store.records = revise(gateway.store.records, 302);
  owner.retire();
  expect((await read(owner, gateway.transport))![302]!.text).toBe('progress 302 and more');
});

it('gives a history load that arrives mid-refresh a complete trailing read', async () => {
  const gateway = host(long()); const owner = hydration(); await read(owner, gateway.transport);
  gateway.store.records = revise(gateway.store.records, 300);
  const first = read(owner, gateway.transport); await Promise.resolve(); await Promise.resolve();
  const live = read(owner, gateway.transport); const history = complete(owner, gateway.transport);
  await first;
  expect((await history)![300]!.text).toBe('progress 300 and more'); expect(await live).toBe(await history);
});

it('refuses a short last page that claims more records', async () => {
  const gateway = host(long()); const owner = hydration(); await read(owner, gateway.transport);
  gateway.store.records = long().slice(0, 500);
  const request = gateway.transport.sharedNarrationRequest.getMockImplementation()!;
  gateway.transport.sharedNarrationRequest.mockImplementation(async params => {
    const page = await request(params);
    return params.cursor === 372 ? { ...page, records: page.records.slice(50), hasMore: true, nextCursor: 450 } : page;
  });
  gateway.reads.length = 0;
  expect(await read(owner, gateway.transport)).toEqual(await loadSharedNarration(host(long().slice(0, 500)).transport, state));
  expect(gateway.reads.map(page => page.cursor)).toEqual([0, 372, 0, 128, 256, 384]);
});

it('accepts an emptied store without continuing its view', async () => {
  const gateway = host(long()); const owner = hydration(); await read(owner, gateway.transport);
  gateway.store.records = []; gateway.reads.length = 0;
  expect(await read(owner, gateway.transport)).toEqual([]);
  expect(gateway.reads).toEqual([{ cursor: 0, count: 0 }]);
});

it('recognises a held record in a shown native row that keeps its own id', async () => {
  const gateway = host(long()); const owner = hydration(); const held = (await read(owner, gateway.transport))!;
  gateway.store.records = revise(gateway.store.records, 300);
  const shown = [{ ...held[300]!, id: 'native-300', text: 'progress 300 and more' }];
  expect((await read(owner, gateway.transport, shown))![300]!.text).toBe('progress 300 and more');
});

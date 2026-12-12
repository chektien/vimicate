import { expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';

// Delta catch-up for offscreen question discovery (perf plan step 2). A stored
// cursor may replace a full read with an empty delta, never skip the request.
// Parameter refusals and the Live Voice pause are in asyncQuestionDeltaRefusal.test.ts.
const project = (key: string, updatedAt = 1): WorkspaceProject => ({
  id: key,
  sessionKey: key,
  sessionId: `generation-${key}`,
  name: key,
  path: '',
  branch: '',
  starred: false,
  threadCount: 0,
  state: 'idle',
  updatedAt,
});
const question = (item: string) => ({
  role: 'assistant',
  content: `${item}?`,
  openclawAsyncDelivery: { itemId: item, questions: [{ title: `${item}?`, options: ['Yes', 'Later'] }] },
  __openclaw: { id: item, runId: item },
});
const page = (p: WorkspaceProject, cursor?: string, items: string[] = []) => ({
  sessionKey: p.sessionKey,
  sessionId: p.sessionId,
  messages: items.map(question),
  ...(cursor ? { deltaCursor: cursor } : {}),
});
const empty = (cursor: string, sessionId?: string) => ({
  kind: 'delta',
  messages: [],
  deltaCursor: cursor,
  sessionInfo: sessionId ? { sessionId } : {},
});
/** A structured question already held by the question store, in session `other`. */
const stored = (i: number): WorkspaceMessage => ({
  id: `o${i}`,
  role: 'assistant',
  text: '',
  source: 'history',
  sessionKey: 'other',
  runId: `o${i}`,
  asyncQuestion: { itemId: `o${i}`, questions: [{ title: 'Other?', options: ['Yes'] }] },
} as WorkspaceMessage);
const fillStore = (owner: AsyncQuestionOwner) => owner.observe(Array.from({ length: 128 }, (_, i) => stored(i)));
const drain = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
let connection = 0;
const authority = (extra: Record<string, unknown> = {}) => ({
  revision: `scene:${++connection}`,
  connection: 'socket-1',
  owns: () => true,
  ...extra,
});
const pending = (owner: AsyncQuestionOwner) => [...owner.pendingCounts(() => true)];
const pendingFor = (owner: AsyncQuestionOwner, key: string) => pending(owner).find(([session]) => session === key);

function harness(reply: (key: string, offset: number) => unknown, probeReply: (key: string, cursor: string) => unknown) {
  const owner = new AsyncQuestionOwner();
  const hooks = { afterPublish: () => {} };
  const publish = vi.fn((rows: WorkspaceMessage[]) => {
    owner.observe(rows);
    hooks.afterPublish();
  });
  const read = vi.fn(async (key: string, offset: number, _previews?: number) => reply(key, offset));
  const probe = vi.fn(async (key: string, cursor: string) => probeReply(key, cursor));
  return { owner, hooks, publish, read, probe, discovery: new AsyncQuestionDiscovery(read, publish, probe) };
}

it('replaces an unchanged session read with an empty delta under fresh authority, without publishing, and advances the cursor', async () => {
  const a = project('a');
  const t = harness(() => page(a, 'c1', ['q']), () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read).toHaveBeenCalledOnce();
  expect(t.publish).toHaveBeenCalledOnce();
  expect(t.probe).not.toHaveBeenCalled();
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  expect(t.read).toHaveBeenCalledOnce();
  expect(t.publish).toHaveBeenCalledOnce();
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls.at(-1)).toEqual(['a', 'c2']);
  expect(pending(t.owner)).toEqual([['a', 1]]);
});

it('reads and publishes in the same attempt when the delta has rows behind an unchanged activity clock', async () => {
  const a = project('a');
  let items = ['old'];
  const t = harness(() => page(a, 'c1', items), () => ({ kind: 'delta', messages: [{ role: 'assistant', content: 'new' }], deltaCursor: 'c9' }));
  t.discovery.reconcile([a], authority());
  await drain();
  items = ['old', 'asked-while-suspended'];
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(t.publish).toHaveBeenCalledTimes(2);
  expect(pending(t.owner)).toEqual([['a', 2]]);
});

it('follows a reset, a malformed reply or another session generation with a full read and publication', async () => {
  const replies = [{ kind: 'reset' }, null, { kind: 'delta', messages: [] }, empty('c2', 'replacement'), { ...empty('c2'), sessionKey: 'b' }];
  for (const reply of replies) {
    const a = project('a');
    const t = harness(() => page(a, 'c1', ['q']), () => reply);
    t.discovery.reconcile([a], authority());
    await drain();
    t.discovery.reconcile([a], authority());
    await drain();
    expect(t.probe).toHaveBeenCalledOnce();
    expect(t.read).toHaveBeenCalledTimes(2);
    expect(t.publish).toHaveBeenCalledTimes(2);
  }
});

it('keeps full reads with today’s read count when the Gateway returns no cursor, as for Claude CLI sessions', async () => {
  const a = project('a');
  const b = project('b');
  const t = harness(key => (key === 'a' ? page(a) : page(b, 'cb')), () => empty('cb'));
  for (let i = 0; i < 3; i++) {
    t.discovery.reconcile([a, b], authority());
    await drain();
  }
  expect(t.read.mock.calls.filter(([key]) => key === 'a')).toHaveLength(3);
  expect(t.probe.mock.calls.map(([key]) => key)).toEqual(['b', 'b']);
  expect(t.read).toHaveBeenCalledTimes(4);
  const fresh = harness(() => page(a, 'c1'), () => empty('c2'));
  fresh.discovery.reconcile([a], authority());
  await drain();
  expect(fresh.probe).not.toHaveBeenCalled();
  expect(fresh.read).toHaveBeenCalledOnce();
});

it('lets a moved activity clock skip the delta but never the read', async () => {
  const a = project('a');
  const t = harness(() => page(a, 'c1'), () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  t.discovery.reconcile([project('a', 2)], authority());
  await drain();
  expect(t.probe).not.toHaveBeenCalled();
  expect(t.read).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([project('a', 2)], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(2);
});

it('stores no cursor after a failed or retired read and retries the session under the next authority (26 Nov)', async () => {
  const a = project('a');
  let fail = true;
  const t = harness(() => {
    if (fail) throw new Error('offline');
    return page(a, 'c1', ['q']);
  }, () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  t.discovery.reconcile([a], authority({ revision: `scene:${connection}` }));
  await drain();
  expect(t.read).toHaveBeenCalledOnce();
  fail = false;
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).not.toHaveBeenCalled();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(pending(t.owner)).toEqual([['a', 1]]);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  expect(t.read).toHaveBeenCalledTimes(2);
  let finish!: (value: unknown) => void;
  let cursor = 'killed';
  const held = harness(() => new Promise(resolve => {
    finish = resolve;
  }), () => empty('c2'));
  held.discovery.reconcile([a], authority());
  await drain();
  held.discovery.retire();
  finish(page(a, cursor));
  await drain();
  cursor = 'c1';
  held.discovery.reconcile([a], authority());
  await drain();
  finish(page(a, cursor));
  await drain();
  expect(held.probe).not.toHaveBeenCalled();
  expect(held.read).toHaveBeenCalledTimes(2);
  held.discovery.reconcile([a], authority());
  await drain();
  expect(held.probe.mock.calls).toEqual([['a', 'c1']]);
});

it('leaves the cursor untouched when the delta or its follow-up read fails, so the next authority probes again', async () => {
  const a = project('a');
  let mode: 'ok' | 'probe-fails' | 'read-fails' = 'ok';
  let reads = 0;
  const t = harness(() => {
    reads++;
    if (mode === 'read-fails' && reads > 1) throw new Error('timeout');
    return page(a, 'c1', ['q']);
  }, () => {
    if (mode === 'probe-fails') throw new Error('timeout');
    return { kind: 'reset' };
  });
  t.discovery.reconcile([a], authority());
  await drain();
  mode = 'probe-fails';
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  expect(t.read).toHaveBeenCalledOnce();
  mode = 'read-fails';
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls.at(-1)).toEqual(['a', 'c1']);
  expect(t.read).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(3);
  expect(t.probe.mock.calls.at(-1)).toEqual(['a', 'c1']);
});

it('drops a cursor when its session changes generation or leaves the census, and on reset()', async () => {
  const a = project('a');
  const replacement = { ...a, sessionId: 'replacement' };
  let current = a;
  // Each read answers for the generation now in the census, so a cursor really is stored for it.
  const t = harness(() => page(current, 'c1'), () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  t.discovery.reconcile([a], authority());
  await drain();
  // Positive control: the stored cursor is probed.
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  expect(t.read).toHaveBeenCalledTimes(1);
  current = replacement;
  t.discovery.reconcile([replacement], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(1);
  expect(t.read).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([replacement], authority());
  await drain();
  // Positive control: the replacement generation's own read stored a cursor that is probed.
  expect(t.probe).toHaveBeenCalledTimes(2);
  expect(t.probe.mock.calls.at(-1)).toEqual(['a', 'c1']);
  expect(t.read).toHaveBeenCalledTimes(2);
  current = a;
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(2);
  expect(t.read).toHaveBeenCalledTimes(3);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(3);
  t.discovery.reconcile([], authority());
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(3);
  expect(t.read).toHaveBeenCalledTimes(4);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(4);
  t.discovery.reset();
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(4);
  expect(t.read).toHaveBeenCalledTimes(5);
});

it('never probes a multi-page catch-up session and asks every discovery page for short tool-result previews', async () => {
  const a = project('a');
  const pages = [
    { ...page(a, 'c1'), offset: 0, totalMessages: 100, hasMore: true, nextOffset: 80 },
    { ...page(a, undefined, ['q']), offset: 80, totalMessages: 100, hasMore: false },
  ];
  const t = harness((_key, offset) => (offset === 0 ? page(a, 'c1') : pages[1]), () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  t.read.mockImplementation(async (_key: string, offset: number) => pages[offset / 80]);
  t.discovery.reconcile([a], authority({ catchupSessions: new Set(['a']) }));
  await drain();
  expect(t.probe).not.toHaveBeenCalled();
  expect(t.read.mock.calls).toEqual([['a', 0, 256], ['a', 0, 256], ['a', 80, 256]]);
});

it('forces full reads after the question store clears or evicts a fact, and rediscovers an evicted pending question', async () => {
  const a = project('a');
  const t = harness(() => page(a, 'c1', ['mine']), () => empty('c2'));
  const ctx = () => authority({ ownerGeneration: () => t.owner.factGeneration });
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(pending(t.owner)).toEqual([['a', 1]]);
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledOnce();
  fillStore(t.owner);
  expect(pendingFor(t.owner, 'a')).toBeUndefined();
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(pendingFor(t.owner, 'a')).toEqual(['a', 1]);
  t.owner.clear();
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(3);
});

it('reads in the same attempt when a fact is evicted and synced by another call while the probe is in flight', async () => {
  const a = project('a');
  let finish!: (value: unknown) => void;
  const t = harness(() => page(a, 'c1', ['mine']), () => new Promise(resolve => {
    finish = resolve;
  }));
  const scene = authority({ ownerGeneration: () => t.owner.factGeneration });
  t.discovery.reconcile([a], scene);
  await drain();
  const resumed = authority({ ownerGeneration: () => t.owner.factGeneration });
  t.discovery.reconcile([a], resumed);
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  // While the probe is in flight, an eviction drops a's question and another
  // reconcile under the same authority syncs the cursors to the new generation.
  fillStore(t.owner);
  expect(pendingFor(t.owner, 'a')).toBeUndefined();
  t.discovery.reconcile([a], { ...resumed });
  finish(empty('c2'));
  await drain();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(pendingFor(t.owner, 'a')).toEqual(['a', 1]);
});

it('stores no cursor from a full read whose publication evicted a fact that another call then synced', async () => {
  const a = project('a');
  for (const evicts of [false, true]) {
    const t = harness(() => page(a, 'c1', ['mine']), () => empty('c2'));
    const ctx = () => authority({ ownerGeneration: () => t.owner.factGeneration });
    const scene = ctx();
    t.hooks.afterPublish = () => {
      t.hooks.afterPublish = () => {};
      if (evicts) fillStore(t.owner);
      t.discovery.reconcile([a], { ...scene });
    };
    t.discovery.reconcile([a], scene);
    await drain();
    expect(pendingFor(t.owner, 'a')).toEqual(evicts ? undefined : ['a', 1]);
    t.discovery.reconcile([a], ctx());
    await drain();
    if (!evicts) {
      // Positive control: a reconcile during publication alone keeps the cursor.
      expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
      expect(t.read).toHaveBeenCalledOnce();
      continue;
    }
    expect(t.probe).not.toHaveBeenCalled();
    expect(t.read).toHaveBeenCalledTimes(2);
    expect(pendingFor(t.owner, 'a')).toEqual(['a', 1]);
  }
});

it('stores no cursor from a read whose question the full store dropped, so the next sweep reads it again', async () => {
  const a = project('a');
  const t = harness(() => page(a, 'c1', ['mine']), () => empty('c2'));
  fillStore(t.owner);
  for (let i = 0; i < 128; i++) {
    expect(t.owner.admit(stored(i), `delivery-${i}`)).not.toBeNull();
  }
  const ctx = () => authority({ ownerGeneration: () => t.owner.factGeneration });
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(t.read).toHaveBeenCalledOnce();
  expect(pendingFor(t.owner, 'a')).toBeUndefined();
  t.discovery.reconcile([a], ctx());
  await drain();
  expect(t.probe).not.toHaveBeenCalled();
  expect(t.read).toHaveBeenCalledTimes(2);
});

it('sends every census session a request in one pump cycle, two at a time and without timers (25 Nov)', async () => {
  vi.useFakeTimers();
  try {
    const projects = ['a', 'b', 'c'].map(key => project(key));
    const t = harness(key => page(projects.find(p => p.sessionKey === key)!, `c-${key}`), () => empty('next'));
    t.discovery.reconcile(projects, authority());
    await drain();
    let inFlight = 0;
    let peak = 0;
    t.probe.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight);
      await Promise.resolve();
      inFlight--;
      return empty('next');
    });
    t.discovery.reconcile(projects, authority());
    await drain();
    expect(t.probe.mock.calls.map(([key]) => key)).toEqual(['a', 'b', 'c']);
    expect(peak).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('bumps the fact generation on clear, on eviction at the fact limit and when a full store drops a question', () => {
  const owner = new AsyncQuestionOwner();
  const row = (i: number) => ({ ...stored(i), id: `q${i}`, sessionKey: 's', runId: `q${i}`, asyncQuestion: { itemId: `q${i}`, questions: [{ title: 'Q?', options: ['Yes'] }] } } as WorkspaceMessage);
  owner.observe(Array.from({ length: 128 }, (_, i) => row(i)));
  expect(owner.factGeneration).toBe(0);
  owner.observe([row(128)]);
  expect(owner.factGeneration).toBe(1);
  owner.clear();
  expect(owner.factGeneration).toBe(2);
  owner.observe(Array.from({ length: 128 }, (_, i) => row(i)));
  for (let i = 0; i < 128; i++) owner.admit(row(i), `delivery-${i}`);
  expect(owner.factGeneration).toBe(2);
  owner.observe([row(200)]);
  expect(owner.factGeneration).toBe(3);
  expect(pending(owner)).toEqual([]);
});

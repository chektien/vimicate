import { expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';

// Delta catch-up under parameter refusals and the Live Voice pause (perf plan
// step 2). A refusal is decided on the Gateway code alone and only latches for
// the connection once the plain retry succeeded.
const project = (key: string): WorkspaceProject => ({
  id: key,
  sessionKey: key,
  sessionId: `generation-${key}`,
  name: key,
  path: '',
  branch: '',
  starred: false,
  threadCount: 0,
  state: 'idle',
  updatedAt: 1,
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
const empty = (cursor: string) => ({ kind: 'delta', messages: [], deltaCursor: cursor, sessionInfo: {} });
const failure = (message: string, gatewayCode?: string) => Object.assign(new Error(message), {
  ...(gatewayCode ? { gatewayCode } : {}),
  reachedGateway: true,
});
const refused = (parameter: string) => failure(`invalid chat.history params: at root: unexpected property '${parameter}'`, 'INVALID_REQUEST');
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

function harness(reply: (key: string, offset: number, previews?: number) => unknown, probeReply: (key: string, cursor: string) => unknown) {
  const owner = new AsyncQuestionOwner();
  const publish = vi.fn((rows: WorkspaceMessage[]) => owner.observe(rows));
  const read = vi.fn(async (key: string, offset: number, previews?: number) => reply(key, offset, previews));
  const probe = vi.fn(async (key: string, cursor: string) => probeReply(key, cursor));
  return { owner, publish, read, probe, discovery: new AsyncQuestionDiscovery(read, publish, probe) };
}

it('falls back to a full read in the same attempt when an older Gateway refuses the cursor, and stops probing on that connection', async () => {
  const a = project('a');
  let rejectCursor = true;
  const t = harness(() => page(a, 'c1', ['q']), () => {
    if (rejectCursor) throw refused('cursor');
    return empty('c2');
  });
  t.discovery.reconcile([a], authority());
  await drain();
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(t.publish).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(3);
  rejectCursor = false;
  t.discovery.reconcile([a], authority({ connection: 'socket-2' }));
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(2);
  expect(t.read).toHaveBeenCalledTimes(3);
});

it('retries the same page without previews when an older Gateway refuses toolResultMaxChars, for that connection only', async () => {
  const a = project('a');
  const t = harness((_key, _offset, previews) => {
    if (previews) throw refused('toolResultMaxChars');
    return page(a, undefined, ['q']);
  }, () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls).toEqual([['a', 0, 256], ['a', 0]]);
  expect(pending(t.owner)).toEqual([['a', 1]]);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls.at(-1)).toEqual(['a', 0]);
  t.discovery.reconcile([a], authority({ connection: 'socket-2' }));
  await drain();
  expect(t.read.mock.calls.slice(-2)).toEqual([['a', 0, 256], ['a', 0]]);
});

it('falls back on any INVALID_REQUEST wording for the preview limit and for the cursor', async () => {
  const a = project('a');
  const t = harness((_key, _offset, previews) => {
    if (previews) throw failure('request rejected: toolResultMaxChars not allowed', 'INVALID_REQUEST');
    return page(a, 'c1', ['q']);
  }, () => {
    throw failure('Bad request', 'INVALID_REQUEST');
  });
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls).toEqual([['a', 0, 256], ['a', 0]]);
  expect(pending(t.owner)).toEqual([['a', 1]]);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1']]);
  expect(t.read.mock.calls.at(-1)).toEqual(['a', 0]);
  expect(t.publish).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(4);
  expect(t.read.mock.calls.at(-1)).toEqual(['a', 0]);
});

it('does not latch a refusal whose plain retry also fails, and leaves other failures untouched', async () => {
  const a = project('a');
  let plain: Error | null = failure('offline');
  const t = harness((_key, _offset, previews) => {
    if (previews) throw refused('toolResultMaxChars');
    if (plain) throw plain;
    return page(a, undefined, ['q']);
  }, () => empty('c2'));
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls).toEqual([['a', 0, 256], ['a', 0]]);
  plain = failure('rejected again', 'INVALID_REQUEST');
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls.slice(2)).toEqual([['a', 0, 256], ['a', 0]]);
  t.read.mockImplementation(async () => {
    throw failure('Gateway unavailable', 'UNAVAILABLE');
  });
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.read.mock.calls.slice(4)).toEqual([['a', 0, 256]]);
  expect(pending(t.owner)).toEqual([]);
});

it('keeps probing when a refused cursor is followed by a failed read, and when the probe fails without a refusal code', async () => {
  const a = project('a');
  let readFails = false;
  let probeFailure = refused('cursor');
  const t = harness(() => {
    if (readFails) throw failure('offline');
    return page(a, 'c1', ['q']);
  }, () => {
    throw probeFailure;
  });
  t.discovery.reconcile([a], authority());
  await drain();
  readFails = true;
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledOnce();
  expect(t.read).toHaveBeenCalledTimes(2);
  readFails = false;
  probeFailure = failure('timeout');
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(2);
  expect(t.read).toHaveBeenCalledTimes(2);
  t.discovery.reconcile([a], authority());
  await drain();
  expect(t.probe).toHaveBeenCalledTimes(3);
});

it('holds the plain retry of a refused preview read while a Live Voice pause is active and owes the session', async () => {
  const a = project('a');
  let paused = false;
  let reject!: (error: unknown) => void;
  const t = harness(() => page(a, undefined, ['q']), () => empty('c2'));
  t.read.mockImplementationOnce(() => new Promise((_resolve, rejectRead) => {
    reject = rejectRead;
  }));
  const ctx = authority({ paused: () => paused });
  t.discovery.reconcile([a], ctx);
  await drain();
  expect(t.read.mock.calls).toEqual([['a', 0, 256]]);
  paused = true;
  reject(refused('toolResultMaxChars'));
  await drain();
  expect(t.read).toHaveBeenCalledOnce();
  expect(t.publish).not.toHaveBeenCalled();
  paused = false;
  t.discovery.reconcile([a], ctx);
  await drain();
  // Nothing latched: the owed read asks for previews again.
  expect(t.read.mock.calls).toEqual([['a', 0, 256], ['a', 0, 256]]);
  expect(pending(t.owner)).toEqual([['a', 1]]);
});

it('stores no cursor from a delta that settles during a Live Voice pause and probes again once it clears', async () => {
  const a = project('a');
  let paused = false;
  let finish!: (value: unknown) => void;
  const t = harness(() => page(a, 'c1'), () => new Promise(resolve => {
    finish = resolve;
  }));
  const ctx = { ...authority(), paused: () => paused };
  t.discovery.reconcile([a], ctx);
  await drain();
  const resumed = { ...authority(), paused: () => paused };
  t.discovery.reconcile([a], resumed);
  await drain();
  paused = true;
  finish(empty('c2'));
  await drain();
  paused = false;
  t.discovery.reconcile([a], resumed);
  await drain();
  expect(t.probe.mock.calls).toEqual([['a', 'c1'], ['a', 'c1']]);
  expect(t.read).toHaveBeenCalledOnce();
});

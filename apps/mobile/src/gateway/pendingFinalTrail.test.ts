import { expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { hasRenderedAssistantFinalForRun } from './runCompletionMessage';
import { MAX_TRAIL_PAGES, PendingFinalTrails, pendingFinalTrailFrom, readPendingFinalTrail, withRecoveredFinal, type PendingFinalTrail } from './pendingFinalTrail';

type Raw = { role: string; content: string; runId?: string; idempotencyKey?: string; timestamp: number; __openclaw: { id: string } };
const raw = (id: string, role: string, runId?: string, idempotencyKey?: string, timestamp = 1_000 + Number(id.replace(/\D/g, '') || 0)): Raw =>
  ({ role, content: `${role} ${id}`, ...(runId ? { runId } : {}), ...(idempotencyKey ? { idempotencyKey } : {}), timestamp, __openclaw: { id } });
const row = (id: string, role: WorkspaceMessage['role'], extra: Partial<WorkspaceMessage> = {}): WorkspaceMessage =>
  ({ id, role, text: id, source: 'history', sessionKey: 'notes', ...extra }) as WorkspaceMessage;
const found = (id: string) => ({ found: expect.objectContaining({ id }) });

function client(pages: Array<Record<string, unknown> | Error>) {
  const anchoredHistory = vi.fn(async () => { const page = pages.shift() ?? { messages: [] }; if (page instanceof Error) throw page; return page; });
  return { anchoredHistory, decorateMessages: (value: WorkspaceMessage[]) => value };
}
const reads = (source: ReturnType<typeof client>) => source.anchoredHistory.mock.calls.map(call => (call as unknown[])[1]);

it('learns a run\'s place from its saved prompt, else its own newest row, never from rows without a saved Gateway id', () => {
  const rows = [row('live-run-r1', 'run', { runId: 'r1', source: 'live' }), row('history-abc', 'assistant', { runId: 'r1' }), row('m1', 'user', { idempotencyKey: 'r1:user' }), row('m2', 'tool', { runId: 'r1' })];
  expect(pendingFinalTrailFrom(rows, 'notes', 'r1')).toEqual({ frontier: 'm1', prompt: true });
  expect(pendingFinalTrailFrom(rows.filter(r => r.id !== 'm1'), 'notes', 'r1')).toEqual({ frontier: 'm2', prompt: false });
  expect(pendingFinalTrailFrom([row('m3', 'user', { runId: 'r1', sessionKey: 'other' })], 'notes', 'r1')).toBeUndefined();
  // An anchor that already failed is not used again.
  expect(pendingFinalTrailFrom(rows, 'notes', 'r1', new Set(['m1']))).toEqual({ frontier: 'm2', prompt: false });
});

it('never takes a queued input\'s pending-input row as the saved prompt (fails on round 1)', () => {
  const queued = row('pending-input:q1', 'user', { runId: 'r1', inputQueueState: 'queued', inputPendingId: 'pending-input:q1' });
  expect(pendingFinalTrailFrom([queued], 'notes', 'r1')).toBeUndefined();
  expect(pendingFinalTrailFrom([row('pending-input:q2', 'user', { idempotencyKey: 'r1:user' })], 'notes', 'r1')).toBeUndefined();
});

it('reports a reset, foreign or missing anchor as unavailable, keeps the trail on a failed read and stops when cancelled', async () => {
  const trail = (): PendingFinalTrail => ({ frontier: 'm1', closed: false });
  const sessionKey = 'notes';
  await expect(readPendingFinalTrail(client([{ windowReset: true, messages: [] }]), sessionKey, 'r1', trail(), () => true)).resolves.toBe('unavailable');
  await expect(readPendingFinalTrail(client([{ sessionKey: 'other', messages: [raw('m1', 'user', 'r1')] }]), sessionKey, 'r1', trail(), () => true)).resolves.toBe('unavailable');
  await expect(readPendingFinalTrail(client([{ messages: [raw('m0', 'user'), raw('m2', 'assistant')] }]), sessionKey, 'r1', trail(), () => true)).resolves.toBe('unavailable');
  const kept = trail();
  await expect(readPendingFinalTrail(client([new Error('offline')]), sessionKey, 'r1', kept, () => true)).rejects.toThrow('offline');
  expect(kept).toEqual(trail());
  await expect(readPendingFinalTrail(client([{ messages: [raw('m1', 'user', 'r1')] }]), sessionKey, 'r1', trail(), () => false)).resolves.toBe('cancelled');
});

it('continues through empty pages and keeps the Gateway cursor for the next check (fails on round 1)', async () => {
  const pages = Array.from({ length: MAX_TRAIL_PAGES }, (_, page) => ({ messages: page === 0 ? [raw('m1', 'user', 'r1')] : [], newerCursor: `c${page}` }));
  const first = client(pages); const trail: PendingFinalTrail = { frontier: 'm1', closed: false };
  await expect(readPendingFinalTrail(first, 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
  expect(reads(first)).toEqual([{ messageId: 'm1', limit: 80 }, ...Array.from({ length: MAX_TRAIL_PAGES - 1 }, (_, page) => ({ cursor: `c${page}`, limit: 80 }))]);
  expect(trail).toMatchObject({ frontier: 'm1', cursor: `c${MAX_TRAIL_PAGES - 1}`, closed: false });
  // The next check continues from the cursor, reaches the final and forgets the cursor at the end of the trail.
  const next = client([{ messages: [] , newerCursor: 'c9' }, { messages: [raw('m7', 'assistant', 'r1')] }]);
  await expect(readPendingFinalTrail(next, 'notes', 'r1', trail, () => true)).resolves.toEqual(found('m7'));
  expect(reads(next)).toEqual([{ cursor: `c${MAX_TRAIL_PAGES - 1}`, limit: 80 }, { cursor: 'c9', limit: 80 }]);
});

it('settles a page as it arrives, so a failed continuation cannot lose a final already read (fails on round 1)', async () => {
  const source = client([{ messages: [raw('m1', 'user', 'r1'), raw('m2', 'assistant', 'r1')], newerCursor: 'c0' }, new Error('offline')]);
  await expect(readPendingFinalTrail(source, 'notes', 'r1', { frontier: 'm1', closed: false }, () => true)).resolves.toEqual(found('m2'));
});

it('keeps the progress of pages read before a failed continuation, and anchors again at the frontier after it', async () => {
  const trail: PendingFinalTrail = { frontier: 'm1', closed: false };
  await expect(readPendingFinalTrail(client([{ messages: [raw('m1', 'user', 'r1'), raw('m2', 'toolResult')], newerCursor: 'c0' }, new Error('bad cursor')]),
    'notes', 'r1', trail, () => true)).rejects.toThrow('bad cursor');
  expect(trail.frontier).toBe('m2');
  expect(trail.cursor).toBeUndefined();
});

it('remembers that another turn opened, so a later reply without a run never settles the run', async () => {
  const trail: PendingFinalTrail = { frontier: 'm1', closed: false };
  await expect(readPendingFinalTrail(client([{ messages: [raw('m1', 'user', undefined, 'r1:user'), raw('m2', 'user')] }]), 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
  expect(trail).toMatchObject({ frontier: 'm2', closed: true });
  // The next check starts at m2, so the opener is no longer in its rows.
  await expect(readPendingFinalTrail(client([{ messages: [raw('m2', 'user'), raw('m3', 'assistant')] }]), 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
  await expect(readPendingFinalTrail(client([{ messages: [raw('m3', 'assistant'), raw('m4', 'assistant', 'r1')] }]), 'notes', 'r1', trail, () => true)).resolves.toEqual(found('m4'));
});

it('settles a reply without a run in the still-open turn, from the prompt it already holds', async () => {
  const trail: PendingFinalTrail = { frontier: 'm1', closed: false };
  await expect(readPendingFinalTrail(client([{ messages: [raw('m1', 'user', undefined, 'r1:user'), raw('m2', 'toolResult')] }]), 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
  await expect(readPendingFinalTrail(client([{ messages: [raw('m2', 'toolResult'), raw('m3', 'assistant')] }]), 'notes', 'r1', trail, () => true)).resolves.toEqual(found('m3'));
});

it('projects a resumed page together with the saved prompt, as the full read does, so a late reply older than the prompt never settles (fails on round 1)', async () => {
  const prompt = raw('m1', 'user', undefined, 'r1:user', 2_000);
  const late = raw('m9', 'assistant', undefined, undefined, 1_500);
  // The full read orders the reply before the prompt and rejects it.
  expect(hasRenderedAssistantFinalForRun(messagesFromPayload({ sessionKey: 'notes', messages: [prompt, raw('m2', 'toolResult', undefined, undefined, 2_100), late] }), 'r1')).toBe(false);
  const trail: PendingFinalTrail = { frontier: 'm1', closed: false };
  await expect(readPendingFinalTrail(client([{ messages: [prompt, raw('m2', 'toolResult', undefined, undefined, 2_100)] }]), 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
  await expect(readPendingFinalTrail(client([{ messages: [raw('m2', 'toolResult', undefined, undefined, 2_100), late] }]), 'notes', 'r1', trail, () => true)).resolves.toBe('absent');
});

it('lets a run whose anchor failed be placed again by its real prompt (fails on round 1)', async () => {
  const trails = new PendingFinalTrails('notes');
  const entry = { sessionKey: 'notes', runId: 'r1', registeredAtMs: 1, promptMessageId: 'stale' };
  const gone = client([{ messages: [raw('m0', 'user')] }]);
  const lost = await trails.read(gone, [entry], () => true);
  expect([lost?.found.size, lost?.newest]).toEqual([0, true]);
  expect(reads(gone)).toEqual([{ messageId: 'stale', limit: 80 }]);
  // The failed anchor is not placed again, but the real prompt is.
  expect(trails.learn([row('stale', 'user', { runId: 'r1' })], [entry])).toEqual([]);
  expect(trails.learn([row('m1', 'user', { runId: 'r1' })], [entry])).toEqual([{ runId: 'r1', promptMessageId: 'm1' }]);
  const real = client([{ messages: [raw('m1', 'user', 'r1'), raw('m2', 'assistant', 'r1')] }]);
  const result = await trails.read(real, [entry], () => true);
  expect(result?.found.get('r1')?.id).toBe('m2');
  expect(reads(real)).toEqual([{ messageId: 'm1', limit: 80 }]);
});

it('places a recovered final by its position among rows already shown, once', () => {
  const current = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m1', 'user', 'r1'), raw('m5', 'toolResult'), raw('m6', 'user', 'r2')] });
  const [final] = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m3', 'assistant', 'r1')] });
  const merged = withRecoveredFinal(current, final!, 'notes', 'r1');
  expect(merged.filter(r => r.source === 'history').map(r => r.id)).toEqual(['m1', 'm3', 'm5', 'm6']);
  expect(withRecoveredFinal(merged, final!, 'notes', 'r1').filter(r => r.id === 'm3')).toHaveLength(1);
});

it('places a recovered final after its own prompt when an earlier compaction marker is still shown (fails on round 2)', () => {
  const marker = { role: 'system', content: 'Pre-compaction memory flush. Summary follows.', timestamp: 1_000, __openclaw: { id: 'm0b' } };
  const current = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m0', 'user', 'r0'), raw('m0a', 'assistant', 'r0'), marker, raw('m1', 'user', 'r1'), raw('m5', 'toolResult', 'r1')] });
  expect(current.find(r => r.id === 'm0b')?.role).toBe('boundary');
  const [final] = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m3', 'assistant', 'r1')] });
  const merged = withRecoveredFinal(current, final!, 'notes', 'r1');
  expect(merged.filter(r => r.source === 'history' && !r.id.startsWith('history-run-')).map(r => r.id)).toEqual(['m0', 'm0a', 'm0b', 'm1', 'm3', 'm5']);
});

it('replaces a half-streamed live copy of the recovered reply instead of showing it beside the final (fails on round 2)', () => {
  const current = [
    ...messagesFromPayload({ sessionKey: 'notes', messages: [raw('m1', 'user', 'r1')] }),
    row('live-r1', 'assistant', { source: 'live', runId: 'r1', state: 'streaming', text: 'assistant' }),
    row('live-r1-done', 'assistant', { source: 'live', runId: 'r1', state: 'complete', text: 'assist' }),
    row('live-r0', 'assistant', { source: 'live', runId: 'r0', state: 'streaming', text: 'another run' }),
  ];
  const [final] = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m3', 'assistant', 'r1')] });
  const merged = withRecoveredFinal(current, final!, 'notes', 'r1');
  expect(merged.filter(r => r.role === 'assistant').map(r => r.id)).toEqual(['m3', 'live-r0']);
});

it('projects anchored pages with the project folder, so a recovered final\'s relative image paths resolve (fails on round 2)', async () => {
  const reply = { role: 'assistant', runId: 'r1', content: 'Done.\nMEDIA:shots/b.png', timestamp: 1_003, __openclaw: { id: 'm3' } };
  const page = () => ({ messages: [raw('m1', 'user', 'r1'), reply] });
  const direct = await readPendingFinalTrail(client([page()]), 'notes', 'r1', { frontier: 'm1', closed: false }, () => true, '/Users/fixture/repo');
  const trails = new PendingFinalTrails('notes', () => '/Users/fixture/repo');
  const viaTrails = await trails.read(client([page()]), [{ sessionKey: 'notes', runId: 'r1', registeredAtMs: 1, promptMessageId: 'm1' }], () => true);
  for (const final of [typeof direct === 'object' ? direct.found : undefined, viaTrails?.found.get('r1')]) {
    expect(final?.attachments?.map(item => decodeURIComponent(item.uri ?? ''))).toEqual(['/__openclaw__/assistant-media?source=/Users/fixture/repo/shots/b.png']);
  }
});

it('settles on the run\'s final message when a page holds an earlier message of the same run (fails on round 2)', async () => {
  const read = (messages: Raw[]) => readPendingFinalTrail(client([{ messages }]), 'notes', 'r1', { frontier: 'm1', closed: false }, () => true);
  await expect(read([raw('m1', 'user', 'r1'), raw('m2', 'assistant', 'r1'), raw('m3', 'toolResult', 'r1'), raw('m4', 'assistant', 'r1')])).resolves.toEqual(found('m4'));
  await expect(read([raw('m1', 'user', undefined, 'r1:user'), raw('m2', 'assistant'), raw('m3', 'toolResult'), raw('m4', 'assistant')])).resolves.toEqual(found('m4'));
  // A reply without a run after another turn opened is not this run's.
  await expect(read([raw('m1', 'user', undefined, 'r1:user'), raw('m2', 'assistant'), raw('m3', 'user'), raw('m4', 'assistant')])).resolves.toEqual(found('m2'));
  // A message of the run itself still counts after that.
  await expect(read([raw('m1', 'user', 'r1'), raw('m2', 'assistant', 'r1'), raw('m3', 'user'), raw('m4', 'assistant', 'r1')])).resolves.toEqual(found('m4'));
});

it('closes the run\'s turn at a follow-up prompt even before the run\'s own final, so the next turn\'s reply without a run never replaces it (fails on round 3)', async () => {
  const marker = { role: 'system', content: 'Pre-compaction memory flush. Summary follows.', timestamp: 1_002, __openclaw: { id: 'm2' } };
  const burst = Array.from({ length: 6 }, (_, i) => raw(`m${5 + i}`, i % 2 ? 'assistant' : 'toolResult'));
  for (const closer of [raw('m2', 'user', 'r2'), raw('m2', 'user'), marker]) {
    const rows = [raw('m1', 'user', 'r1'), closer, raw('m3', 'assistant', 'r1'), raw('m4', 'assistant'), ...burst];
    await expect(readPendingFinalTrail(client([{ messages: rows }]), 'notes', 'r1', { frontier: 'm1', closed: false }, () => true)).resolves.toEqual(found('m3'));
    // A resumed page that holds the follow-up is projected with the saved prompt, and the follow-up still closes the turn.
    const pages = client([{ messages: [raw('m1', 'user', 'r1')], newerCursor: 'c0' }, { messages: rows.slice(1) }]);
    await expect(readPendingFinalTrail(pages, 'notes', 'r1', { frontier: 'm1', closed: false }, () => true)).resolves.toEqual(found('m3'));
  }
  // Through the trails the run's own final is found, which the newest window does not hold, so recovery adds it.
  const current = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m2', 'user', 'r2'), raw('m4', 'assistant'), ...burst] });
  const trails = new PendingFinalTrails('notes');
  const pages = client([{ messages: [raw('m1', 'user', 'r1')], newerCursor: 'c0' }, { messages: [raw('m2', 'user', 'r2'), raw('m3', 'assistant', 'r1'), raw('m4', 'assistant'), ...burst] }]);
  const final = (await trails.read(pages, [{ sessionKey: 'notes', runId: 'r1', registeredAtMs: 1, promptMessageId: 'm1' }], () => true))?.found.get('r1');
  expect(final?.id).toBe('m3');
  expect(current.some(r => r.id === final?.id)).toBe(false);
});

it('takes a later reply without a run after a key-only prompt only when it was written after the prompt was taken (fails on round 3)', async () => {
  const read = (messages: unknown[]) => readPendingFinalTrail(client([{ messages }]), 'notes', 'r1', { frontier: 'm1', closed: false }, () => true);
  const prompt = raw('m1', 'user', undefined, 'r1:user', 5_000);
  const unstamped = { role: 'assistant', content: 'no time', __openclaw: { id: 'm3' } };
  await expect(read([prompt, raw('m2', 'assistant', 'r1', undefined, 6_000), raw('m3', 'assistant', undefined, undefined, 1_000)])).resolves.toEqual(found('m2'));
  await expect(read([prompt, raw('m2', 'assistant', 'r1', undefined, 6_000), unstamped])).resolves.toEqual(found('m2'));
  await expect(read([prompt, raw('m2', 'assistant', 'r1', undefined, 6_000), raw('m3', 'assistant', undefined, undefined, 7_000)])).resolves.toEqual(found('m3'));
});

it('counts an image-only reply as the final and keeps a complete image-only live row beside a text final (fails on round 3)', async () => {
  const image = { role: 'assistant', content: 'MEDIA:shots/b.png', timestamp: 1_003, __openclaw: { id: 'm3' } };
  const result = await readPendingFinalTrail(client([{ messages: [raw('m1', 'user', undefined, 'r1:user'), raw('m2', 'toolResult'), image] }]), 'notes', 'r1', { frontier: 'm1', closed: false }, () => true, '/Users/fixture/repo');
  const final = typeof result === 'object' ? result.found : undefined;
  expect(final).toMatchObject({ id: 'm3', text: '' });
  expect(final?.attachments).toHaveLength(1);
  const live = row('live-img', 'assistant', { source: 'live', runId: 'r1', state: 'complete', text: '', attachments: final!.attachments! });
  const current = [...messagesFromPayload({ sessionKey: 'notes', messages: [raw('m1', 'user', 'r1')] }), live];
  const [text] = messagesFromPayload({ sessionKey: 'notes', messages: [raw('m4', 'assistant', 'r1')] });
  expect(withRecoveredFinal(current, text!, 'notes', 'r1').filter(r => r.role === 'assistant').map(r => r.id)).toEqual(['m4', 'live-img']);
});

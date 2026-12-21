import { expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { coalesceTranscriptIdentities } from './transcriptIdentityWall';
import { loadSharedNarration, mergeSharedNarration } from './sharedNarration';

const state = { sessionKey: 'example', sessionId: 'gen' };
const scope = { sessionKey: 'example', transcriptSessionId: 'gen', source: 'history' as const };
const item = (n: number): WorkspaceMessage => ({
  ...scope, role: 'narration', id: 'live-item-run-' + n, runId: 'run', narrationItemId: String(n),
  timestamp: String(1790000000000 + n), text: 'progress ' + n,
});

it('does not serialize narration alias keys for every unambiguous row on each stream tick', () => {
  const rows = Array.from({ length: 300 }, (_, i) => item(i));
  rows.push({ ...scope, id: 'prompt', role: 'user', text: 'follow up', inputAcceptedAtMs: 1790000000310 });
  const spy = vi.spyOn(JSON, 'stringify');
  try {
    const result = coalesceTranscriptIdentities(rows);
    const count = spy.mock.calls.length;
    expect(result).toBe(rows);
    expect(count).toBeLessThan(10);
  } finally { spy.mockRestore(); }
});

it('still joins a live alias with a different native id and preserves equal prose from another run', () => {
  const first = item(1);
  const live: WorkspaceMessage = { id: first.id, sessionKey: state.sessionKey, role: 'narration', source: 'live', runId: 'run', text: first.text };
  const saved = { ...first, id: 'native' };
  const other = { ...first, runId: 'other', id: 'other-id' };
  expect(coalesceTranscriptIdentities([live, saved, other]).map(row => row.runId)).toEqual(['run', 'other']);
  expect(coalesceTranscriptIdentities([first, { ...saved, text: first.text + ' more' }]).map(row => row.text)).toEqual([first.text + ' more']);
});

it('does not scan every native assistant for each unrelated progress item', () => {
  let reads = 0;
  const rows = Array.from({ length: 80 }, (_, i): WorkspaceMessage => ({
    ...scope, id: 'native-' + i, role: 'assistant', get text() { reads++; return 'native ' + i; },
    displayPosition: { source: 'sqlite', rawSeq: i + 1 }, timestamp: '1790000000000',
  }));
  const progress = Array.from({ length: 512 }, (_, i) => item(i));
  const merged = mergeSharedNarration(rows, progress);
  expect(merged.length).toBe(592);
  expect(reads).toBeLessThan(rows.length * 20);
});

function read(text: string) {
  return loadSharedNarration({ sharedNarrationRequest: async () => ({
    contract: 'shared-narration-v1', stableSessionKey: state.sessionKey, sessionId: state.sessionId,
    snapshotToken: 'A'.repeat(43), cursor: 0, hasMore: false, totalRecords: 1,
    records: [{ runId: 'run', itemId: '1', text, firstSequence: 1, lastSequence: 1, firstTimestampMs: 1, lastTimestampMs: 1, revision: 1 }],
  }) }, state);
}

it('validates ordinary progress without per-character JS iteration and keeps the exact UTF-8 limit', async () => {
  const spy = vi.spyOn(String.prototype, 'codePointAt');
  try {
    await read('中'.repeat(512));
    expect(spy.mock.calls.length).toBe(0);
  } finally { spy.mockRestore(); }
  await expect(read('😀'.repeat(16384))).resolves.toHaveLength(1);
  await expect(read('😀'.repeat(16384) + 'a')).rejects.toThrow(/text is invalid/);
  await expect(read('中'.repeat(21846))).rejects.toThrow(/text is invalid/);
  await expect(read('   ')).rejects.toThrow(/text is invalid/);
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../storage/workspaceStore', () => ({ saveTranscriptCache: async () => {}, loadTranscriptCache: async () => [],
  saveHistoryReviewCache: async () => {}, loadHistoryReviewCache: async () => null }));
import { useGatewayHistory } from './useGatewayHistory';
import { retainEqualRows } from './retainEqualRows';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';

const row = (id: string, extra: Partial<WorkspaceMessage> = {}): WorkspaceMessage => ({ id, role: 'narration', text: `text ${id}`, timestamp: '1800000000000', source: 'history', ...extra });

it('keeps the published object for an equal row and the whole list when nothing changed', () => {
  const previous = [row('a'), row('b')];
  expect(retainEqualRows(previous, [row('a'), row('b')])).toBe(previous);
  const next = retainEqualRows(previous, [row('a'), row('b', { text: 'changed' }), row('c')]);
  expect(next[0]).toBe(previous[0]); expect(next.map(value => value.text)).toEqual(['text a', 'changed', 'text c']);
  expect(retainEqualRows(previous, [row('b'), row('a')])).toEqual([previous[1], previous[0]]);
});

it.each<[string, Partial<WorkspaceMessage>]>([['an added fact', { runId: 'r' }], ['an added empty fact', { state: undefined } as never], ['a removed text', { text: '' }],
  ['rebuilt nested facts', { tool: { name: 'read', summary: 'Read' } }]])('takes the new row for %s', (_name, change) => {
  const previous = [row('a', 'tool' in change ? { tool: { name: 'read', summary: 'Read' } } : {})]; const next = row('a', change);
  expect(retainEqualRows(previous, [next])[0]).toBe(next);
});

const sessionKey = 'agent:main:direct:synthetic'; const sessionId = '00000000-0000-4000-b000-000000000126';
const project: WorkspaceProject = { id: sessionKey, sessionKey, sessionId, name: 'Synthetic', path: '', branch: 'main', starred: false, threadCount: 1, state: 'running' };
beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(() => vi.unstubAllGlobals());

it('keeps every unchanged narration row through a re-read that changed one', async () => {
  const records = Array.from({ length: 40 }, (_, index) => ({ runId: 'r', itemId: `pre-${index}`, text: `Narration ${index}`, firstSequence: index + 1, lastSequence: index + 1, firstTimestampMs: 1800000000000 + index, lastTimestampMs: 1800000000000 + index, revision: 1 }));
  const client = { status: 'connected', sharedNarrationRequest: async () => ({ contract: 'shared-narration-v1', stableSessionKey: sessionKey, sessionId, snapshotToken: 'A'.repeat(43), cursor: 0, totalRecords: records.length, hasMore: false, records: structuredClone(records) }) } as unknown as OpenClawClient;
  let owner!: ReturnType<typeof useGatewayHistory>; const selected = { current: sessionKey };
  function Probe() { owner = useGatewayHistory(client, selected, () => {}, sessionKey); return null; }
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Probe />));
  await act(async () => { owner.resetHistory(project, { capabilities: { sharedNarration: 'shared-narration-v1' } }); });
  await act(async () => owner.refreshSharedNarration(sessionKey));
  const before = owner.messages.filter(value => value.role === 'narration'); expect(before).toHaveLength(40);
  records[39]!.text = 'Narration 39 revised'; records[39]!.revision = 2;
  await act(async () => owner.refreshSharedNarration(sessionKey));
  const after = owner.messages.filter(value => value.role === 'narration');
  expect(after.at(-1)!.text).toBe('Narration 39 revised'); expect(after.filter((value, index) => value === before[index])).toHaveLength(39);
  const published = owner.messages; await act(async () => owner.refreshSharedNarration(sessionKey)); expect(owner.messages).toBe(published);
  await act(async () => root.unmount());
});

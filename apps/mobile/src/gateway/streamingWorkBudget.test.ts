import { expect, it, vi } from 'vitest';
import { sharedNarrationDisplayOrder } from '../workspace/historyDisplayOrder';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { mergeSharedNarration } from './sharedNarration';
import { latestPresentationWindow, transcriptPresentationRowCost } from './historyWindow';

const base = { sessionKey: 'example', transcriptSessionId: 'gen', source: 'history' as const };
const start = 1_790_000_000_000;
const native = (i: number): WorkspaceMessage => ({
  ...base, id: 'native-' + i, role: i === 0 ? 'user' : 'assistant', text: 'native ' + i,
  timestamp: String(start + i * 16), displayPosition: { source: 'sqlite', rawSeq: i + 1 },
});

it('places a long snapshot without revisiting every earlier progress timestamp for each insertion', () => {
  let reads = 0;
  const narration = Array.from({ length: 1280 }, (_, i): WorkspaceMessage => ({
    ...base, id: 'live-item-run-' + i, runId: 'run', narrationItemId: String(i),
    role: 'narration', text: 'progress ' + i, get timestamp() { reads++; return String(start + i); },
  }));
  const rows = Array.from({ length: 80 }, (_, i) => native(i));
  const merged = mergeSharedNarration(rows, narration);
  expect(merged.map(row => row.id)).toEqual(rows.flatMap((row, i) =>
    [row.id, ...narration.slice(i * 16, (i + 1) * 16).map(item => item.id)]));
  expect(reads).toBeLessThan(narration.length * 40);
});

it('reuses presentation costs of unchanged text across live updates without losing the latest prompt', () => {
  let splits = 0;
  const text = 'original text\nsecond line';
  const rows = Array.from({ length: 180 }, (_, i) => ({ ...native(i), text }));
  const original = String.prototype.split;
  const spy = vi.spyOn(String.prototype, 'split').mockImplementation(function (this: string, ...args: Parameters<typeof original>) {
    if (String(this) === text) splits++;
    return original.apply(this, args);
  });
  try {
    latestPresentationWindow(rows);
    splits = 0;
    const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', source: 'local', text: 'next', sessionKey: 'example' };
    const after = latestPresentationWindow([...rows, prompt]);
    expect(after.at(-1)).toBe(prompt);
    expect(splits).toBe(0);
  } finally { spy.mockRestore(); }
});

it('invalidates changed text and roles and charges attachments even on a cache hit', () => {
  const row = native(1);
  expect(transcriptPresentationRowCost(row)).toBe(1);
  row.text = 'first\nsecond';
  expect(transcriptPresentationRowCost(row)).toBe(2);
  row.role = 'tool';
  expect(transcriptPresentationRowCost(row)).toBe(1);
  row.attachments = [{ id: 'a', filename: 'one.png', mimeType: 'image/png' }];
  expect(transcriptPresentationRowCost(row)).toBe(7);
});

it('keeps native order with clock skew, ties, an optimistic follow-up and trailing live details', () => {
  const row = (id: string, offset: number): WorkspaceMessage => ({
    ...base, role: 'narration', id, text: id, timestamp: String(start + offset),
  });
  const steer: WorkspaceMessage = { role: 'user', id: 'steer', text: 'more', source: 'local',
    sessionKey: 'example', timestamp: String(start + 60) };
  const detail: WorkspaceMessage = { role: 'tool', id: 'detail', text: 'tool', source: 'live', sessionKey: 'example' };
  const rows = [native(0), native(3), native(1), steer, detail, row('late', 70),
    row('early', 20), row('tie', 48), row('later tie', 48)];
  expect(sharedNarrationDisplayOrder(rows).map(item => item.id)).toEqual([
    'native-0', 'early', 'native-3', 'native-1', 'tie', 'later tie', 'steer', 'late', 'detail',
  ]);
});

it('keeps the work bounded on both sides of an accepted prompt with live details', () => {
  let reads = 0;
  const prior = native(0);
  const prompt = { ...native(32), role: 'user' as const, inputAcceptedAtMs: start + 512 };
  const detail: WorkspaceMessage = { ...base, id: 'detail', role: 'tool', source: 'live', text: 'started' };
  const narration = Array.from({ length: 1024 }, (_, index): WorkspaceMessage => {
    const i = (index * 73) % 1024;
    return { ...base, id: String(i), role: 'narration', text: 'item', get timestamp() { reads++; return String(start + i); } };
  });
  const merged = sharedNarrationDisplayOrder([prior, prompt, detail, ...narration]);
  const ids = Array.from({ length: 1024 }, (_, i) => String(i));
  expect(merged.map(row => row.id)).toEqual([prior.id, ...ids.slice(0, 512), prompt.id, detail.id, ...ids.slice(512)]);
  expect(reads).toBeLessThan(narration.length * 40);
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// A send or a j/k moves the cursor, which renumbers every mounted row. Only the
// number and the spoken label depend on it, so only those may render again.
const probe = vi.hoisted(() => ({ rendered: [] as string[] }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const host = (name: string) => ({ children, accessibilityLabel, accessibilityState, testID, onPress }: Record<string, any>) => {
    probe.rendered.push(name); return createElement('div', { 'data-host': name, 'aria-label': accessibilityLabel, 'data-testid': testID, 'data-selected': String(Boolean(accessibilityState?.selected)), onClick: onPress }, children);
  };
  return { View: host('View'), Text: host('Text'), Pressable: host('Pressable'), Image: host('Image'), StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('./GatewayImage', () => ({ GatewayImage: () => null }));
vi.mock('./TranscriptArtifactFileCard', () => ({ TranscriptArtifactFileCard: () => null }));
vi.mock('./gatewayArtifactFileShare', () => ({ shareableArtifactFile: () => false }));
vi.mock('./TranscriptQueuedPrompt', () => ({ TranscriptQueuedPrompt: () => null }));
vi.mock('./TranscriptLinkOpener', () => ({ useTranscriptLinkOpener: () => ({ getAccessibilityHint: () => undefined, openLink: () => undefined }) }));
vi.mock('../questions/TranscriptAsyncQuestion', () => ({ TranscriptAsyncQuestion: () => null }));
vi.mock('../questions/TranscriptQuestion', () => ({ TranscriptQuestion: () => null }));
vi.mock('../questions/QuestionReadingFocus', () => ({ QuestionReadingFocus: ({ focused, children }: { focused: boolean; children: (focused: boolean) => React.ReactNode }) => children(focused) }));
import { TranscriptSourceRow } from './TranscriptSourceRow';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';

const messages: WorkspaceMessage[] = [
  { id: 'a', role: 'assistant', text: 'First **answer**\nsecond line', timestamp: '1787616780000' },
  { id: 'b', role: 'user', text: 'Prompt' }, { id: 'c', role: 'assistant', text: 'Last' },
  { id: 'd', role: 'approval', text: 'Run it', approval: { id: 'x', kind: 'exec', allowedDecisions: ['deny'], expiresAtMs: 100_000 } } as WorkspaceMessage,
];
const rows = buildVisibleTranscriptRenderRows(messages, new Set());
const navigation = createTranscriptVimState(createTranscriptBuffer(messages));
let root: Root; let container: HTMLElement;
const row = (index: number, cursorIndex: number, focused = false) => <TranscriptSourceRow row={rows[index]!} navigation={{ ...navigation, cursor: { row: rows[cursorIndex]!.sourceRow, column: 0 } }} focused={focused}
  fontScale={1} gutterWidth={40} sourceNavigationIndex={index} cursorNavigationIndex={cursorIndex} onPress={() => {}} onToggleFold={() => {}} onApprovalDecision={() => {}} onOpenMedia={() => {}} onRecoverMessage={() => {}} />;
const render = (element: React.ReactElement) => act(async () => root.render(element));
const spoken = () => container.querySelector('[aria-label*=", gutter "]')!;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); probe.rendered.length = 0; container = document.createElement('div'); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([false, true])('renders only the number and its spoken label when the cursor moves elsewhere (focused %s)', async focused => {
  await render(row(0, 2, focused)); expect(spoken().getAttribute('aria-label')).toContain('gutter 2,');
  probe.rendered.length = 0; await render(row(0, 3, focused));
  expect(probe.rendered.sort()).toEqual(['Text', 'View']);
  expect(spoken().getAttribute('aria-label')).toContain('gutter 3,'); expect([...container.querySelectorAll('[data-host=Text]')].some(text => text.textContent === '3')).toBe(true);
});

it('renders nothing when the cursor moves without changing this row\'s number', async () => {
  await render(row(1, 0)); probe.rendered.length = 0; await render(row(1, 2)); expect(probe.rendered).toEqual([]);
});

it('still renders the row the cursor leaves or reaches', async () => {
  await render(row(0, 0, true)); expect(spoken().getAttribute('data-selected')).toBe('true');
  await render(row(0, 2, true)); expect(spoken().getAttribute('data-selected')).toBe('false'); expect(spoken().getAttribute('aria-label')).toContain('gutter 2,');
  await render(row(0, 0, true)); expect(spoken().getAttribute('data-selected')).toBe('true'); expect(spoken().getAttribute('aria-label')).toContain('gutter 0,');
});

it('keeps an open approval\'s countdown current on cursor moves', async () => {
  const index = rows.findIndex(value => value.message.id === 'd' && value.lastInMessage);
  vi.useFakeTimers({ now: 10_000, toFake: ['Date'] }); await render(row(index, 0)); expect(container.textContent).toContain('expires 90s');
  vi.setSystemTime(40_000); await render(row(index, 1)); expect(container.textContent).toContain('expires 60s');
});

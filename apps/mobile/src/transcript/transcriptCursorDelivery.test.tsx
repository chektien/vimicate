// @vitest-environment jsdom
import React, { act, startTransition, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// FlashList 2 is React.memo and measures every mounted row after each of its own
// renders. A cursor step or a focus change must reach the rows without one.
type ListProps = { data: { key: string }[]; extraData: unknown; renderItem: (input: { item: unknown; index: number; extraData: unknown }) => React.ReactNode };
const probe = vi.hoisted(() => ({ lists: 0, props: null as ListProps | null, rows: [] as string[], outside: false }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const host = (name: string) => ({ children, accessibilityLabel, accessibilityState, testID, onPress }: Record<string, any>) => {
    if (accessibilityLabel?.includes(', gutter ')) probe.rows.push(accessibilityLabel);
    return createElement('div', { 'data-host': name, 'aria-label': accessibilityLabel, 'data-testid': testID, 'data-selected': accessibilityState ? String(Boolean(accessibilityState.selected)) : undefined, onClick: onPress }, children);
  };
  const subscription = { remove: () => undefined };
  return { View: host('View'), Text: host('Text'), Pressable: host('Pressable'), Image: host('Image'), AppState: { addEventListener: () => subscription }, Keyboard: { addListener: () => subscription }, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('@shopify/flash-list', async () => {
  const { createElement, forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo } = await import('react');
  const list = { getLayout: () => undefined, getAbsoluteLastScrollOffset: () => 0, getWindowSize: () => ({ width: 900, height: 500 }), getChildContainerDimensions: () => ({ height: 900 }),
    getFirstItemOffset: () => 0, scrollToIndex: async () => undefined, scrollToOffset: async () => undefined, scrollToEnd: async () => undefined };
  const Cell = memo(function Cell({ item, index, extraData, renderItem }: { item: unknown; index: number; extraData: unknown; renderItem: ListProps['renderItem'] }) {
    return useMemo(() => renderItem({ item, index, extraData }), [item, index, extraData, renderItem]) as React.ReactElement;
  });
  return { FlashList: memo(forwardRef((props: ListProps, ref) => {
    useImperativeHandle(ref, () => list, []);
    useLayoutEffect(() => { probe.lists += 1; probe.props = props; });
    return createElement('div', null, props.data.map((item, index) => createElement(Cell, { key: item.key, item, index, extraData: props.extraData, renderItem: props.renderItem })));
  })) };
});
vi.mock('./GatewayImage', () => ({ GatewayImage: () => null }));
vi.mock('./TranscriptArtifactFileCard', () => ({ TranscriptArtifactFileCard: () => null }));
vi.mock('./gatewayArtifactFileShare', () => ({ shareableArtifactFile: () => false }));
vi.mock('./TranscriptQueuedPrompt', () => ({ TranscriptQueuedPrompt: () => null }));
vi.mock('./TranscriptLinkOpener', () => ({ useTranscriptLinkOpener: () => ({ getAccessibilityHint: () => undefined, openLink: () => undefined }) }));
vi.mock('../questions/TranscriptAsyncQuestion', () => ({ TranscriptAsyncQuestion: () => null }));
vi.mock('../questions/TranscriptQuestion', () => ({ TranscriptQuestion: () => null }));
vi.mock('../questions/QuestionReadingFocus', () => ({ QuestionReadingFocus: ({ focused, children }: { focused: boolean; children: (focused: boolean) => React.ReactNode }) => children(focused) }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordViewportDiagnostic: () => undefined }));
import { TranscriptPane } from './TranscriptPane';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';

const stamp = '1787616780000';
const answers: WorkspaceMessage[] = [{ id: 'a', role: 'assistant', text: 'First', timestamp: stamp }, { id: 'b', role: 'assistant', text: 'Second', timestamp: stamp },
  { id: 'c', role: 'assistant', text: 'Third', timestamp: stamp }];
const withPrompt: WorkspaceMessage[] = [answers[0]!, { id: 'p', role: 'user', text: 'Prompt', timestamp: stamp }, answers[2]!];
const noop = () => undefined;
const never = new Promise<never>(() => {});
function Never({ suspend }: { suspend: boolean }) { if (suspend) throw never; return null; }
type SceneProps = { messages?: WorkspaceMessage[]; cursor?: number; focused?: boolean; suspend?: boolean };
const buffers = new Map<WorkspaceMessage[], ReturnType<typeof createTranscriptBuffer>>();
function Scene({ messages = answers, cursor = 0, focused = false, suspend = false }: SceneProps) {
  const buffer = buffers.get(messages) ?? buffers.set(messages, createTranscriptBuffer(messages)).get(messages)!;
  const base = React.useMemo(() => createTranscriptVimState(buffer), [buffer]);
  const navigation = React.useMemo(() => ({ ...base, cursor: { row: cursor, column: 0 }, followTail: false }), [base, cursor]);
  return <Suspense fallback={null}><TranscriptPane datasetKey="a" messages={messages} buffer={buffer} navigation={navigation} focused={focused} fontScale={1}
    onFocus={noop} onSelect={noop} onNavigationProjection={noop} onViewportReview={noop} onApprovalDecision={noop} onRecoverMessage={noop} onOpenMedia={noop}
    canLoadOlder={false} loadingOlder={false} onLoadOlder={noop} onRetryHistory={noop} /><Never suspend={suspend} /></Suspense>;
}
let root: Root; let container: HTMLElement;
const render = (props: SceneProps) => act(async () => root.render(<Scene {...props} />));
const gutters = () => [...container.querySelectorAll('[aria-label*=", gutter "]')].map(row => /gutter (\d+)/.exec(row.getAttribute('aria-label')!)![1]);
const selected = () => [...container.querySelectorAll('[aria-label*=", gutter "]')].map(row => row.getAttribute('data-selected') === 'true');
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); probe.lists = 0; probe.rows = []; container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('moves the cursor and the focus through mounted rows without rendering the list', async () => {
  await render({ cursor: 0 }); await render({ cursor: 0, focused: true });
  expect(selected()).toEqual([true, false, false]); expect(gutters()).toEqual(['0', '1', '2']);
  const lists = probe.lists;
  await render({ cursor: 2, focused: true }); expect(gutters()).toEqual(['2', '1', '0']); expect(selected()).toEqual([false, false, true]);
  await render({ cursor: 1, focused: true }); expect(gutters()).toEqual(['1', '0', '1']); expect(selected()).toEqual([false, true, false]);
  await render({ cursor: 1 }); expect(selected()).toEqual([false, false, false]);
  expect(probe.lists).toBe(lists);
});

it('renders each row once for a cursor step, in the commit that moves it', async () => {
  await render({ cursor: 0, focused: true }); probe.rows = [];
  await render({ cursor: 2, focused: true });
  expect(probe.rows).toHaveLength(2); expect(probe.rows.every(label => !label.includes('gutter 0, First'))).toBe(true);
});

it('mounts new rows with the cursor of their own commit, never the one before', async () => {
  await render({ cursor: 2, focused: true }); probe.rows = [];
  await render({ messages: [...answers, { id: 'd', role: 'assistant', text: 'Fourth', timestamp: stamp }], cursor: 3, focused: true });
  expect(gutters()).toEqual(['3', '2', '1', '0']); expect(selected()).toEqual([false, false, false, true]);
  expect(probe.rows.filter(label => label.endsWith('Fourth'))).toEqual(['assistant, line 4, gutter 0, Fourth']);
});

it('gives a cell made by an older list render the current cursor', async () => {
  await render({ cursor: 0, focused: true }); const props = probe.props!;
  await render({ cursor: 2, focused: true });
  const cell = document.createElement('div'); const recycled = createRoot(cell);
  // Outside the pane, so its context is missing, as BUG-194 reported for recycled cells.
  await act(async () => recycled.render(props.renderItem({ item: props.data[0], index: 0, extraData: props.extraData })));
  const label = () => cell.querySelector('[aria-label*=", gutter "]')!.getAttribute('aria-label');
  expect(label()).toContain('gutter 2,');
  await render({ cursor: 1, focused: true }); expect(label()).toContain('gutter 1,');
  await render({ cursor: 0 }); expect(label()).toContain('gutter 0,');
  await act(async () => recycled.unmount());
});

it('shows no cursor from a list render that never commits', async () => {
  await render({ cursor: 0, focused: true });
  await act(async () => startTransition(() => root.render(<Scene cursor={2} focused suspend />)));
  expect(gutters()).toEqual(['0', '1', '2']); expect(selected()).toEqual([true, false, false]);
  await render({ cursor: 1, focused: true }); expect(gutters()).toEqual(['1', '0', '1']);
});

it('lets the list measure when the cursor gives a prompt its timestamp or takes it away', async () => {
  await render({ messages: withPrompt, cursor: 0, focused: true });
  const time = () => container.querySelector('[data-testid="transcript-timestamp-p"]');
  expect(time()).toBeNull(); const lists = probe.lists;
  await render({ messages: withPrompt, cursor: 2, focused: true }); expect(probe.lists).toBe(lists);
  await render({ messages: withPrompt, cursor: 1, focused: true }); expect(time()).not.toBeNull(); expect(probe.lists).toBe(lists + 1);
  await render({ messages: withPrompt, cursor: 1 }); expect(time()).toBeNull(); expect(probe.lists).toBe(lists + 2);
  await render({ messages: withPrompt, cursor: 2 }); expect(probe.lists).toBe(lists + 2);
});

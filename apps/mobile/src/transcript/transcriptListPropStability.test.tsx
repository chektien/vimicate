// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';

// FlashList 2 is React.memo, and after every render of its own it measures each
// mounted row natively. A prop that only changes identity therefore costs a
// measurement of the whole mounted window, so this pins identity, not output.
type ListProps = { ListHeaderComponent: React.ReactElement; ListFooterComponent: React.ReactElement | null };
const probe = vi.hoisted(() => ({ commits: [] as Record<string, unknown>[] }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children }: { children?: React.ReactNode }) => createElement('div', null, children);
  const Pressable = ({ children, onPress, accessibilityLabel }: { children?: React.ReactNode; onPress?: () => void; accessibilityLabel?: string }) => createElement('button', { onClick: (event: { stopPropagation(): void }) => { event.stopPropagation(); onPress?.(); }, 'aria-label': accessibilityLabel }, children);
  const subscription = { remove: () => undefined };
  return { View: Host, Text: Host, Pressable, AppState: { addEventListener: () => subscription }, Keyboard: { addListener: () => subscription }, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('@shopify/flash-list', async () => {
  const { createElement, forwardRef, memo, useImperativeHandle, useLayoutEffect } = await import('react');
  // The real viewport runs. Only the native list behind its ref is absent.
  const list = { getLayout: () => undefined, getAbsoluteLastScrollOffset: () => 0, getWindowSize: () => ({ width: 900, height: 500 }), getChildContainerDimensions: () => ({ height: 900 }),
    getFirstItemOffset: () => 0, scrollToIndex: async () => undefined, scrollToOffset: async () => undefined, scrollToEnd: async () => undefined };
  return { FlashList: memo(forwardRef((props: ListProps, ref) => {
    useImperativeHandle(ref, () => list, []);
    useLayoutEffect(() => { probe.commits.push({ ...props }); });
    return createElement('div', null, props.ListHeaderComponent, props.ListFooterComponent);
  })) };
});
vi.mock('./TranscriptSourceRow', () => ({ TranscriptSourceRow: () => null }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordViewportDiagnostic: () => undefined }));
import { TranscriptPane } from './TranscriptPane';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';

const messages: WorkspaceMessage[] = [{ id: 'a', role: 'user', text: 'Question' }, { id: 'b', role: 'assistant', text: 'Answer' }];
const buffer = createTranscriptBuffer(messages);
const navigation = createTranscriptVimState(buffer);
const calls: string[] = [];
/** The shell passes new closures on every render, as it does for a keystroke or status change. */
function pane(revision: number, review = false, problem = '') {
  const record = (name: string) => () => { calls.push(`${name}:${revision}`); };
  return <TranscriptPane datasetKey="a" messages={messages} buffer={buffer} navigation={navigation} focused={false} fontScale={1}
    onFocus={record('focus')} onSelect={record('select')} onNavigationProjection={record('projection')} onViewportReview={record('review')}
    onApprovalDecision={record('approval')} onRecoverMessage={record('recover')} onOpenMedia={record('media')}
    canLoadOlder loadingOlder={false} historyProblem={problem} onLoadOlder={record('older')} onRetryHistory={record('retry')}
    hasNewerHistory={review} onJumpToLatest={record('latest')} onLoadNewer={record('newer')} />;
}
let root: Root;
let container: HTMLElement;
const render = (element: React.ReactElement) => act(async () => root.render(element));
const press = (label: string) => act(async () => { container.querySelector<HTMLElement>(`[aria-label^="${label}"]`)!.click(); });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React);
  probe.commits = []; calls.length = 0;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it.each([['latest', false], ['review', true]] as const)('does not render the %s list for a shell render that changes no list input', async (_mode, review) => {
  await render(pane(1, review));
  const mounted = probe.commits.length; const before = probe.commits.at(-1)!;
  await render(pane(2, review));
  await render(pane(3, review));
  const after = probe.commits.at(-1)!;
  expect(Object.keys(after).filter(key => after[key] !== before[key])).toEqual([]);
  expect(probe.commits.length).toBe(mounted);
});

it('still renders the list when its own inputs change', async () => {
  await render(pane(1));
  const mounted = probe.commits.length;
  await render(pane(2, false, 'Gateway unavailable'));
  expect(probe.commits.length).toBeGreaterThan(mounted);
});

it('runs the newest shell actions from list chrome that did not render again', async () => {
  await render(pane(1)); await render(pane(2));
  await press('Load older transcript history');
  expect(calls).toEqual(['older:2']);
});

it('runs the newest retry, jump and forward actions from review chrome', async () => {
  await render(pane(1, true, 'Gateway unavailable')); await render(pane(2, true, 'Gateway unavailable'));
  await press('Retry transcript history');
  for (const button of [...container.querySelectorAll('button')].slice(1)) await act(async () => button.click());
  expect(calls).toContain('retry:2');
  expect(calls).toContain('latest:2');
  expect(calls).toContain('newer:2');
  expect(calls.filter(call => call.endsWith(':1'))).toEqual([]);
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: React.ReactNode; style?: unknown }) => <div data-style={JSON.stringify(style)}>{children}</div>,
  Text: ({ children, style }: { children?: React.ReactNode; style?: unknown }) => <span data-style={JSON.stringify(style)}>{children}</span>,
  Pressable: ({ children, onPress, style, accessibilityLabel }: { children?: React.ReactNode; onPress?: () => void; style?: unknown; accessibilityLabel?: string }) =>
    <button data-style={JSON.stringify(style)} aria-label={accessibilityLabel} onClick={onPress}>{children}</button>,
  ScrollView: ({ children, contentContainerStyle, style, ...props }: { children?: React.ReactNode; contentContainerStyle?: unknown; style?: unknown; [key: string]: unknown }) =>
    <section data-scroll={JSON.stringify(props)} data-style={JSON.stringify(style)}><div data-scroll-content="true" data-style={JSON.stringify(contentContainerStyle)}>{children}</div></section>,
  StyleSheet: { create: (styles: unknown) => styles },
}));

import { StatusLine } from './StatusLine';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it.each([true, false])('scrolls a complete status row horizontally while preserving its spacer at compact=%s', async (compact) => {
  const refresh = vi.fn();
  await act(async () => root.render(<StatusLine compact={compact} mode="insert" path="last known" branch="main"
    detail="last known 9m" quota={{ text: '5h 21% 2h52m · Week 86% 2d21h', tone: 'normal', provider: 'claude' }}
    usage="589k" position="1:1" onRefreshQuota={refresh} />));
  const rail = container.querySelector('section')!;
  const scroll = JSON.parse(rail.dataset.scroll!);
  const contentNode = rail.querySelector('[data-scroll-content]')!;
  const content = JSON.parse((contentNode as HTMLElement).dataset.style!);
  expect(scroll.horizontal).toBe(true);
  expect(scroll.directionalLockEnabled).toBe(true);
  expect(scroll.focusable).toBe(false);
  expect(scroll.keyboardDismissMode).toBe('none');
  expect(scroll.showsHorizontalScrollIndicator).toBe(false);
  expect(scroll.keyboardShouldPersistTaps).toBe('always');
  expect(content.flexGrow).toBe(1);
  expect(content.flexDirection).toBe('row');
  const spacer = [...contentNode.querySelectorAll('div')].find(node => JSON.parse(node.dataset.style!).flex === 1);
  expect(spacer).toBeDefined();
  const quota = contentNode.querySelector('button') as HTMLButtonElement;
  const usage = [...contentNode.querySelectorAll('span')].find(node => node.textContent === '589k')!;
  expect(quota.getAttribute('aria-label')).toContain('Provider quota 5h 21%');
  expect(quota.textContent).toContain('Week 86%');
  expect(quota.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const node of [rail, contentNode, ...contentNode.querySelectorAll('[data-style]')]) {
    const style = Object.assign({}, ...[JSON.parse((node as HTMLElement).dataset.style!)].flat().filter(Boolean));
    expect(style.maxWidth).toBeUndefined();
    expect(style.flexShrink ?? 0).toBeLessThanOrEqual(0);
  }
  await act(async () => quota.click());
  expect(refresh).toHaveBeenCalledOnce();
});

const rows = [{ label: 'studiomac', value: 'load 48 / 39 / 22 (14 cores)   memory: high pressure' }, { label: 'Gateway', value: 'longest freeze 3.1 s (5 min)   history p90 2.4 s' }];

it.each([true, false])('shows host overload beside quota only when unhealthy, in its tone, with a tap-to-open detail, at compact=%s', async (compact) => {
  const base = { compact, mode: 'normal', path: '~', branch: '', detail: 'ok', position: '1:1', quota: { text: '5h 80%', tone: 'normal' as const, provider: 'claude' } };
  const warningView = { segment: { text: 'load 48 ▲', tone: 'warning' as const, label: 'Warning: studiomac load 48, rising' }, rows };
  await act(async () => root.render(<StatusLine {...base} hostHealth={null} />));
  expect(container.querySelector('[aria-label^="Warning"], [aria-label^="Critical"]')).toBeNull();
  await act(async () => root.render(<StatusLine {...base} hostHealth={warningView} />));
  const warning = container.querySelector('[aria-label="Warning: studiomac load 48, rising"]') as HTMLButtonElement;
  expect(warning.textContent).toBe('load 48 ▲');
  expect(warning.querySelector('span')!.dataset.style).toContain('#febe2f');
  const buttons = [...container.querySelectorAll('section button')];
  expect(buttons.indexOf(warning)).toBe(buttons.findIndex((button) => button.textContent === '5h 80%') - 1);
  expect(container.textContent).not.toContain('longest freeze');
  await act(async () => warning.click());
  expect(container.textContent).toContain('longest freeze 3.1 s (5 min)');
  await act(async () => (container.querySelector('[aria-label="Warning: studiomac load 48, rising"]') as HTMLButtonElement).click());
  expect(container.textContent).not.toContain('longest freeze');
  await act(async () => (container.querySelector('[aria-label="Warning: studiomac load 48, rising"]') as HTMLButtonElement).click());
  // Clearing closes the detail, so the next warning starts closed.
  await act(async () => root.render(<StatusLine {...base} hostHealth={null} />));
  await act(async () => root.render(<StatusLine {...base} hostHealth={{ segment: { text: 'gw slow', tone: 'critical', label: 'Critical: Gateway history reads are slow' }, rows }} />));
  expect(container.textContent).not.toContain('longest freeze');
  expect((container.querySelector('[aria-label^="Critical"]') as HTMLElement).querySelector('span')!.dataset.style).toContain('#fb4934');
});

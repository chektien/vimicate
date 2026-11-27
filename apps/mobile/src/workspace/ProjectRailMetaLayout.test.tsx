// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ProjectRail } from './ProjectRail';
import type { WorkspaceProject } from './workspaceTypes';

// Native no-wrap is proven by the Release Simulator geometry recorded in
// docs/evidence/PROJECT_RAIL_AND_OTA_REVIEW_2026-11-15.md. This pins the
// owning style contract that produced it.
const systemFontScale = vi.hoisted(() => ({ value: 1 }));
const pixelScale = vi.hoisted(() => ({ value: 2 }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  type Props = { children?: React.ReactNode; accessibilityLabel?: string; style?: unknown; numberOfLines?: number; allowFontScaling?: boolean; maxFontSizeMultiplier?: number };
  // Text-scaling props are kept, because the fixed pill box assumes Dynamic Type scales its text.
  const element = (tag: string) => ({ children, accessibilityLabel, style, numberOfLines, allowFontScaling, maxFontSizeMultiplier }: Props) => createElement(tag, { 'aria-label': accessibilityLabel, 'data-style': JSON.stringify(style), 'data-lines': numberOfLines, 'data-font-scaling': allowFontScaling === undefined ? undefined : String(allowFontScaling), 'data-max-multiplier': maxFontSizeMultiplier }, children);
  return { Animated: { Value: class { constructor(public value: number) {} }, Text: element('span'), View: element('div') }, StyleSheet: { create: (styles: unknown) => styles }, Text: element('span'), View: element('div'), Pressable: element('button'), useWindowDimensions: () => ({ width: 1024, height: 1366, scale: pixelScale.value, fontScale: systemFontScale.value }),
    FlatList: ({ data, renderItem, ListHeaderComponent }: { data: WorkspaceProject[]; renderItem: (input: { item: WorkspaceProject; index: number }) => React.ReactNode; ListHeaderComponent: React.ReactNode }) => createElement('div', {}, ListHeaderComponent, data.map((item, index) => createElement('div', { key: item.id }, renderItem({ item, index })))) };
});

const base = { path: '', branch: '', starred: false, threadCount: 0, state: 'idle' as const };
const projects: WorkspaceProject[] = [
  { ...base, id: 'root', sessionKey: 'root', name: 'notes', group: 'home', threadCount: 2, updatedAt: Date.now() },
  { ...base, id: 'copy', sessionKey: 'copy', name: 'launch website copy', kind: 'thread', group: 'home', projectName: 'marketing-site', rootSessionKey: 'root', parentSessionKey: 'root', updatedAt: Date.now() },
];
const plain: WorkspaceProject = { ...base, id: 'plain', sessionKey: 'plain', name: 'sample design notes', kind: 'thread', group: 'home', projectName: 'customer-portal-redesign', rootSessionKey: 'root', parentSessionKey: 'root', updatedAt: Date.now() };

function render(sortMode: 'activity' | 'manual', fontScale: number, rows: WorkspaceProject[] = projects) {
  const noop = () => {};
  const dom = document.createElement('div');
  dom.innerHTML = renderToStaticMarkup(<ProjectRail projects={rows} emptyLabel="empty" activeKey="root" focusedKey="copy" focused fontScale={fontScale} reflowSuppressed sortMode={sortMode} collapsedRootKeys={new Set()} onToggleSort={noop} onSelect={noop} onToggleFold={noop} onToggleStar={noop} onRefresh={noop} />);
  return dom;
}
const style = (node: Element) => Object.assign({}, ...JSON.parse(node.getAttribute('data-style')!).flat().filter(Boolean));
const span = (dom: HTMLElement, text: string) => [...dom.querySelectorAll('span')].filter(node => node.textContent === text);

it.each([[0.75], [1], [1.5], [2]])('keeps the group pill to one line and truncates metadata in priority order at scale %s', fontScale => {
  for (const sortMode of ['activity', 'manual'] as const) {
    const dom = render(sortMode, fontScale);
    const pills = span(dom, 'home');
    expect(pills.length).toBe(2);
    for (const pill of pills) {
      expect(pill.getAttribute('data-lines')).toBe('1');
      expect(style(pill)).toMatchObject({ flexShrink: 1, maxWidth: 74 * fontScale });
      // The parent label absorbs leftover width first; nothing else in the line may grow.
      const line = [...pill.parentElement!.children];
      const growing = line.filter(node => style(node).flex === 1);
      expect(growing).toHaveLength(1);
      expect(growing[0]!.getAttribute('data-lines')).toBe('1');
      expect(growing[0]!.textContent).not.toBe('home');
    }
    const meta = span(dom, '↳ marketing-site')[0]!;
    expect(style(meta)).toMatchObject({ flex: 1, minWidth: 0 });
    if (sortMode === 'activity') {
      for (const age of span(dom, 'now')) { expect(age.getAttribute('data-lines')).toBe('1'); expect(style(age).flexShrink).toBe(0); }
    }
  }
});

it.each([[0.75], [2]])('scales thread titles with the pane font like root titles at scale %s', fontScale => {
  const dom = render('activity', fontScale);
  expect(style(span(dom, 'launch website copy')[0]!).fontSize).toBe(11 * fontScale);
  expect(style(span(dom, 'notes')[0]!).fontSize).toBe(11 * fontScale);
});

// A pill box taller than one line stretched only the keyboard-cursor card on
// iPad, while the iOS 26.5 Simulator measured every pill at one line. The box is
// therefore fixed independently of platform text measurement: one line of its own
// line height (scaled by Dynamic Type) plus 1pt borders, rounded up to the 2x
// pixel grid. That holds a Menlo line (1.164em) and never two.
it.each([[0.75, 1], [1, 1], [1.3, 1], [1.5, 1], [1, 1.353], [1.5, 1.353], [1, 3.571]])('fixes every group pill box to one line at pane scale %s and system text scale %s', (fontScale, system) => {
  systemFontScale.value = system;
  try {
    for (const sortMode of ['activity', 'manual'] as const) {
      // Active root, cursor thread and a plain thread with a long parent label.
      const pills = span(render(sortMode, fontScale, [...projects, plain]), 'home');
      expect(pills).toHaveLength(3);
      for (const pill of pills) {
        const resolved = style(pill);
        const textSize = resolved.fontSize * system;
        expect(resolved.height * 2).toBe(Math.round(resolved.height * 2));
        expect(resolved.height).toBeGreaterThanOrEqual(resolved.lineHeight * system + 2);
        expect(resolved.height).toBeLessThan(resolved.lineHeight * system + 2.5);
        expect(resolved.height).toBeGreaterThanOrEqual(1.164 * textSize + 2);
        expect(resolved.height).toBeLessThan(2 * 1.164 * textSize + 2);
        expect(resolved.overflow).toBe('hidden');
      }
    }
  } finally {
    systemFontScale.value = 1;
  }
});

// The box height multiplies the line height by the system text scale, so the pill
// text must scale the same way. Disabling or capping font scaling would leave
// small text inside a large box at accessibility sizes.
it.each([[2, 1], [3, 1], [3, 1.353], [3, 3.571]])('keeps pill text scaling with Dynamic Type on the %sx pixel grid at system scale %s', (density, system) => {
  pixelScale.value = density; systemFontScale.value = system;
  try {
    for (const pill of span(render('activity', 1, [...projects, plain]), 'home')) {
      expect(pill.getAttribute('data-font-scaling')).not.toBe('false');
      expect(pill.getAttribute('data-max-multiplier')).toBeNull();
      const resolved = style(pill);
      expect(resolved.height * density).toBe(Math.round(resolved.height * density));
      expect(resolved.height).toBeGreaterThanOrEqual(resolved.lineHeight * system + 2);
      expect(resolved.height).toBeLessThan(resolved.lineHeight * system + 2 + 1 / density);
    }
  } finally {
    pixelScale.value = 2; systemFontScale.value = 1;
  }
});

it('resizes the pill box when the system text scale changes', () => {
  try {
    const heights = [1, 1.353, 2].map(system => { systemFontScale.value = system; return style(span(render('manual', 1, [...projects, plain]), 'home')[0]!).height; });
    expect(heights[0]).toBeLessThan(heights[1]!);
    expect(heights[1]).toBeLessThan(heights[2]!);
  } finally {
    systemFontScale.value = 1;
  }
});

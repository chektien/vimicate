// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceProject } from './workspaceTypes';

// The rail is mounted beside every conversation, and on a phone behind its
// closed drawer, so each card render is paid for on every keystroke.
const probe = vi.hoisted(() => ({ cards: [] as string[], lists: 0, tick: () => {} }));
vi.mock('./useProjectRunPulse', () => ({ useProjectRunPulse: () => 1 }));
vi.mock('../lifecycle/useActiveInterval', () => ({ useActiveInterval: (callback: () => void) => { probe.tick = callback; } }));
vi.mock('./ProjectRunDot', () => ({ ProjectRunDot: ({ project }: { project: WorkspaceProject }) => { probe.cards.push(project.sessionKey); return null; } }));
vi.mock('react-native', async () => {
  const { createElement, PureComponent } = await import('react');
  const Host = ({ children }: { children?: React.ReactNode }) => createElement('div', null, children);
  const Pressable = ({ children, onPress, accessibilityLabel }: { children?: React.ReactNode; onPress?: (event: { stopPropagation(): void }) => void; accessibilityLabel?: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel, onClick: (event: { stopPropagation(): void }) => { event.stopPropagation(); onPress?.(event); } }, children);
  type Info = { item: WorkspaceProject; index: number };
  type Cell = Info & { renderItem: (info: Info) => React.ReactNode };
  // VirtualizedList's own rules: a pure list, and pure cells keyed on item and renderItem.
  class CellRenderer extends PureComponent<Cell> { render() { return this.props.renderItem({ item: this.props.item, index: this.props.index }); } }
  class FlatList extends PureComponent<{ data: WorkspaceProject[]; renderItem: Cell['renderItem']; ListHeaderComponent?: React.ReactNode; ListFooterComponent?: React.ReactNode }> {
    scrollToIndex() {}
    render() {
      probe.lists += 1;
      const { data, renderItem, ListHeaderComponent, ListFooterComponent } = this.props;
      return createElement('div', null, ListHeaderComponent, data.map((item, index) => createElement(CellRenderer, { key: item.id, item, index, renderItem })), ListFooterComponent);
    }
  }
  return { View: Host, Text: Host, Pressable, FlatList, StyleSheet: { create: (value: unknown) => value }, useWindowDimensions: () => ({ width: 1366, height: 1024, scale: 2, fontScale: 1 }) };
});
import { ProjectRail } from './ProjectRail';

const NOW = 1_790_000_000_000;
const projects: WorkspaceProject[] = Array.from({ length: 58 }, (_, index) => ({ id: `p${index}`, sessionKey: `p${index}`, name: `project ${index}`, path: '', branch: '', starred: false,
  threadCount: 1, state: 'idle', kind: 'project', rootSessionKey: `p${index}`, group: 'home', updatedAt: NOW - index * 3_600_000 }));
const collapsed: ReadonlySet<string> = new Set();
const calls: string[] = [];
let root: Root;
let container: HTMLElement;
type Overrides = Partial<React.ComponentProps<typeof ProjectRail>>;
/** The shell passes new closures on every render, as it does for a keystroke. */
const render = (revision: number, overrides: Overrides = {}) => act(async () => root.render(<ProjectRail projects={projects} emptyLabel="empty" activeKey="p0" focusedKey="p0" focused={false} fontScale={1}
  reflowSuppressed={false} sortMode="manual" collapsedRootKeys={collapsed} onToggleSort={() => {}} onSelect={key => { calls.push(`select:${key}:${revision}`); }} onToggleFold={key => { calls.push(`fold:${key}:${revision}`); }}
  onToggleStar={key => { calls.push(`star:${key}:${revision}`); }} onRefresh={() => {}} {...overrides} />));
const settle = () => { probe.cards = []; probe.lists = 0; };
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React);
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  calls.length = 0; container = document.createElement('div'); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('renders neither the list nor a card for a shell render that changes no rail input', async () => {
  await render(1);
  expect(probe.cards).toHaveLength(58);
  settle();
  await render(2); await render(3);
  expect({ lists: probe.lists, cards: probe.cards }).toEqual({ lists: 0, cards: [] });
});

it.each(['manual', 'activity'] as const)('renders only the card whose project changed in %s order', async sortMode => {
  await render(1, { sortMode }); settle();
  await render(2, { sortMode, projects: projects.map(project => project.id === 'p7' ? { ...project, unread: true } : project) });
  expect(probe.cards).toEqual(['p7']);
});

it('renders only the two cards a cursor step or a selection moves between', async () => {
  await render(1, { focused: true }); settle();
  await render(2, { focused: true, focusedKey: 'p1' });
  expect([...probe.cards].sort()).toEqual(['p0', 'p1']);
  settle();
  await render(3, { focused: true, focusedKey: 'p1', activeKey: 'p1' });
  expect([...probe.cards].sort()).toEqual(['p0', 'p1']);
});

it('renders only the cards a Live Voice call moves between, and nothing for a repeat', async () => {
  await render(1); settle();
  await render(2, { voiceSessionKey: 'p3', voiceRootKey: 'p3', voiceThreadName: 'project 3' });
  expect(probe.cards).toEqual(['p3']);
  settle();
  await render(3, { voiceSessionKey: 'p3', voiceRootKey: 'p3', voiceThreadName: 'project 3' });
  expect({ lists: probe.lists, cards: probe.cards }).toEqual({ lists: 0, cards: [] });
  await render(4, { voiceSessionKey: 'p5', voiceRootKey: 'p5', voiceThreadName: 'project 5' });
  expect([...probe.cards].sort()).toEqual(['p3', 'p5']);
});

it('advances ages only where they are shown and have changed', async () => {
  await render(1); settle();
  vi.setSystemTime(NOW + 30_000); await act(async () => probe.tick());
  expect(probe.cards).toEqual([]);
  await render(2, { sortMode: 'activity' }); settle();
  expect(container.textContent).toContain('now');
  vi.setSystemTime(NOW + 60_000); await act(async () => probe.tick());
  // One minute later only the newest card's label moves, from now to 1m.
  expect(probe.cards).toEqual(['p0']);
  expect(container.textContent).toContain('1m');
});

it('runs the newest shell actions from cards that did not render again', async () => {
  const threaded = projects.map(project => project.id === 'p3' ? { ...project, threadCount: 2 } : project);
  await render(1, { projects: threaded }); settle();
  await render(2, { projects: threaded });
  expect(probe.cards).toEqual([]);
  for (const label of ['project 3, project', 'Star project 3', 'Collapse project 3 threads']) await act(async () => container.querySelector<HTMLElement>(`[aria-label^="${label}"]`)!.click());
  expect(calls).toEqual(['select:p3:2', 'star:p3:2', 'fold:p3:2']);
});

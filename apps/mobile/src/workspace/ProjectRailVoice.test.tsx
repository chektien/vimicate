// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ProjectRail } from './ProjectRail';
import type { WorkspaceProject } from './workspaceTypes';
import { colors } from '../theme/tokens';
import { NO_RAIL_VOICE, projectRailVoice, projectRailVoiceMark } from './projectRailVoice';

vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  type Props = { children?: React.ReactNode; accessibilityLabel?: string; style?: unknown };
  const element = (tag: string) => ({ children, accessibilityLabel, style }: Props) => createElement(tag, { 'aria-label': accessibilityLabel, 'data-style': JSON.stringify(style) }, children);
  return { Animated: { Value: class { constructor(public value: number) {} }, Text: element('span'), View: element('div') }, StyleSheet: { create: (styles: unknown) => styles }, Text: element('span'), View: element('div'), Pressable: element('button'), useWindowDimensions: () => ({ width: 1024, height: 1366, scale: 2, fontScale: 1 }),
    FlatList: ({ data, renderItem, ListHeaderComponent }: { data: WorkspaceProject[]; renderItem: (input: { item: WorkspaceProject; index: number }) => React.ReactNode; ListHeaderComponent: React.ReactNode }) => createElement('div', {}, ListHeaderComponent, data.map((item, index) => createElement('div', { key: item.id }, renderItem({ item, index })))) };
});

const root: WorkspaceProject = { id: 'root', sessionKey: 'root', name: 'Vimicate', path: '', branch: '', starred: false, threadCount: 2, state: 'idle', kind: 'project', rootSessionKey: 'root' };
const child: WorkspaceProject = { id: 'child', sessionKey: 'child', name: 'Voice work', path: '', branch: '', starred: false, threadCount: 0, state: 'idle', kind: 'thread', rootSessionKey: 'root', projectName: 'Vimicate' };
const registry = [root, child];

function render(projects: WorkspaceProject[], bound: string | null, { collapsed = new Set<string>(), focusedKey = '', focused = false } = {}) {
  const voice = projectRailVoice(registry, bound);
  const noop = () => {};
  const markup = renderToStaticMarkup(<ProjectRail projects={projects} emptyLabel="empty" activeKey="root" focusedKey={focusedKey} focused={focused} fontScale={1} reflowSuppressed={false} sortMode="manual"
    collapsedRootKeys={collapsed} onToggleSort={noop} onSelect={noop} onToggleFold={noop} onToggleStar={noop} onRefresh={noop}
    voiceSessionKey={voice.sessionKey} voiceRootKey={voice.rootKey} voiceThreadName={voice.threadName} />);
  const dom = document.createElement('div'); dom.innerHTML = markup; return dom;
}
const card = (dom: HTMLElement, name: string) => dom.querySelector(`button[aria-label^="${name},"]`)!;
/** The card's row: a root's nested fold button ends the outer button early in parsed static markup, so marks are searched in the row. */
const row = (dom: HTMLElement, name: string) => card(dom, name).parentElement!;
const voiceMark = (element: Element) => [...element.querySelectorAll('span')].find(node => node.textContent === '≋');
const style = (element: Element) => Object.assign({}, ...JSON.parse(element.getAttribute('data-style')!).flat().filter(Boolean));

describe('the rail Live Voice mark', () => {
  it('marks only the card that owns the call, in blue, and says so in its label', () => {
    const dom = render(registry, 'child');
    expect(voiceMark(row(dom, 'Vimicate'))).toBeUndefined();
    const own = card(dom, 'Voice work');
    expect(own.getAttribute('aria-label')).toMatch(/, Live Voice call$/u);
    expect(style(voiceMark(own)!)).toMatchObject({ color: colors.blue, flexShrink: 0 });
    expect(voiceMark(card(render(registry, null), 'Voice work'))).toBeUndefined();
  });

  it('a folded root shows the mark for a call in its hidden thread and names it', () => {
    const dom = render([root], 'child', { collapsed: new Set(['root']) });
    const folded = card(dom, 'Vimicate');
    expect(voiceMark(row(dom, 'Vimicate'))).toBeDefined();
    expect(folded.getAttribute('aria-label')).toMatch(/, Live Voice call in thread Voice work$/u);
    // Unfolded, the thread carries its own mark and the root does not.
    expect(voiceMark(row(render(registry, 'child'), 'Vimicate'))).toBeUndefined();
  });

  it('sits leftmost of the marks and coexists with run, unread and question marks', () => {
    const busy: WorkspaceProject = { ...child, runPhase: 'running', unread: true, pendingQuestions: { own: 1, total: 1, threads: 0 } };
    const dom = render([root, busy], 'child');
    const own = card(dom, 'Voice work');
    const mark = voiceMark(own)!;
    const run = own.querySelector('[aria-label="running"]')!;
    const question = [...own.querySelectorAll('span')].find(node => node.textContent === '↩︎')!;
    expect(mark.compareDocumentPosition(run) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(run.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(own.getAttribute('aria-label')).toContain(', Question pending, Live Voice call');
    const idleUnread = render([root, { ...child, unread: true }], 'child');
    expect(idleUnread.querySelector('[aria-label="Unread output"]')).not.toBeNull();
    expect(voiceMark(card(idleUnread, 'Voice work'))).toBeDefined();
  });

  it('turns canvas-coloured on the cursor row', () => {
    const dom = render(registry, 'child', { focused: true, focusedKey: 'child' });
    expect(style(voiceMark(card(dom, 'Voice work'))!).color).toBe(colors.canvas);
  });

  it('resolves marks from scalars only', () => {
    expect(projectRailVoice(registry, null)).toBe(NO_RAIL_VOICE);
    expect(projectRailVoice(registry, 'child')).toEqual({ sessionKey: 'child', rootKey: 'root', threadName: 'Voice work' });
    expect(projectRailVoiceMark(root, true, projectRailVoice(registry, 'root'))).toBe('');
    expect(projectRailVoiceMark(root, false, projectRailVoice(registry, 'child'))).toBeNull();
  });
});

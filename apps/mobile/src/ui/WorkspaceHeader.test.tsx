// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('expo-application', () => ({ nativeApplicationVersion: '0.1.0', nativeBuildVersion: '1' }));
vi.mock('expo-updates', () => ({ updateId: null, isEmbeddedLaunch: true }));
vi.mock('react-native', () => ({
  View: ({ children, style }: { children?: React.ReactNode; style?: unknown }) => <div data-style={JSON.stringify(style)}>{children}</div>,
  Text: ({ children, style, ellipsizeMode, numberOfLines }: { children?: React.ReactNode; style?: unknown; ellipsizeMode?: string; numberOfLines?: number }) =>
    <span data-style={JSON.stringify(style)} data-ellipsize={ellipsizeMode} data-lines={numberOfLines}>{children}</span>,
  ScrollView: ({ children, contentContainerStyle, horizontal }: { children?: React.ReactNode; contentContainerStyle?: unknown; horizontal?: boolean }) =>
    <div data-scroll={horizontal ? 'horizontal' : 'vertical'} data-style={JSON.stringify(contentContainerStyle)}>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
}));

import { WorkspaceHeader } from './WorkspaceHeader';

type Project = Parameters<typeof WorkspaceHeader>[0]['project'];
const identity = { agentRuntime: 'codex', model: 'gpt-6.1-sol', thinkingLevel: 'xhigh' };
const titles: [string, Project, string][] = [
  ['short', { id: 'p', kind: 'project', name: 'DIA', ...identity } as Project, 'DIA'],
  ['absent', undefined, 'workspace'],
  ['long', { id: 't', kind: 'thread', projectName: 'vimicate', name: 'review the header spacing on narrow panes', ...identity } as Project, 'vimicate › review the header spacing on narrow panes'],
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const flatStyle = (node: Element) => Object.assign({}, ...[JSON.parse((node as HTMLElement).dataset.style!)].flat().filter(Boolean));
const render = async (project: Project, compact: boolean) => {
  await act(async () => root.render(<WorkspaceHeader compact={compact} project={project} />));
  return (text: string) => [...container.querySelectorAll('span')].find(node => node.textContent === text)!;
};

const truncation = ['minWidth', 'maxWidth', 'flexShrink', 'width', 'flexBasis'];

it.each([true, false])('scrolls the whole row sideways like the status line, and keeps the spacer, at compact=%s', async (compact) => {
  const find = await render({ id: 't', kind: 'thread', projectName: 'Vimicate', name: 'Live transcript review on a narrow phone', agentRuntime: 'claude-cli', model: 'claude-opus-5-5', thinkingLevel: 'high' } as Project, compact);
  const scroll = container.querySelector('[data-scroll]') as HTMLElement;
  expect(scroll.dataset.scroll).toBe('horizontal'); expect(flatStyle(scroll)).toMatchObject({ flexGrow: 1, flexDirection: 'row' });
  const title = find('Vimicate › Live transcript review on a narrow phone');
  expect(scroll.contains(title)).toBe(true); expect(title.dataset.ellipsize).toBeUndefined();
  for (const sizing of truncation) expect(flatStyle(title)[sizing]).toBeUndefined();
  const spacer = [...scroll.querySelectorAll('div')].find(node => node.textContent === '' && flatStyle(node).flex === 1);
  expect(spacer).toBeDefined();
  const model = find('claude-cli · claude-opus-5-5 · high'); expect(scroll.contains(model)).toBe(true); expect(model.dataset.ellipsize).toBeUndefined();
  for (const sizing of truncation) expect(flatStyle(model)[sizing]).toBeUndefined();
});

it('opens each thread at the start of the row and keeps the offset while a thread updates', async () => {
  const thread = (sessionKey: string, extra = {}) => ({ id: sessionKey, sessionKey, kind: 'thread', projectName: 'Vimicate', name: `thread ${sessionKey}`, ...identity, ...extra }) as Project;
  await render(thread('a'), true); const first = container.querySelector('[data-scroll]');
  await render(thread('a', { model: 'gpt-6.2-sol' }), true); expect(container.querySelector('[data-scroll]')).toBe(first);
  await render(thread('b'), true); expect(container.querySelector('[data-scroll]')).not.toBe(first);
});

it.each(titles)('places the transport label right after the %s regular-width title', async (_, project, text) => {
  const find = await render(project, false);
  const title = find(text);
  expect(title.nextElementSibling).toBe(find('openclaw · direct'));
  expect(title.dataset.lines).toBe('1');
});

it.each([true, false])('shows the billing account in brackets after the runtime, in bright ink, untruncated, at compact=%s', async (compact) => {
  const project = { id: 'project', kind: 'project', name: 'vimicate', agentRuntime: 'claude-cli', model: 'claude-opus-5-5', thinkingLevel: 'high' } as Project;
  await act(async () => root.render(<WorkspaceHeader compact={compact} project={project} billing={{ text: 'home', pinned: false, tone: 'normal', accessibilityLabel: 'Billing account home' }} />));
  const spans = [...container.querySelectorAll('span')];
  const lead = spans.find(node => node.textContent === 'claude-cli (home)')!;
  const account = spans.find(node => node.textContent === 'home')!;
  expect(account.parentElement).toBe(lead);
  expect(flatStyle(account).color).toBe('#fbf1c7');
  const trailing = lead.nextElementSibling as HTMLElement;
  expect(trailing.textContent).toBe(' · claude-opus-5-5 · high');
  for (const part of [lead, trailing]) { expect(part.dataset.ellipsize).toBeUndefined(); for (const sizing of truncation) expect(flatStyle(part)[sizing]).toBeUndefined(); }
  expect((lead.parentElement as HTMLElement).textContent).toBe('claude-cli (home) · claude-opus-5-5 · high');
});

it('dims an offline last known account and leaves the line plain when unknown', async () => {
  const project = { id: 'project', kind: 'project', name: 'dia', agentRuntime: 'claude-cli', model: 'claude-opus-5-5' } as Project;
  await act(async () => root.render(<WorkspaceHeader project={project} billing={{ text: 'homework', pinned: true, tone: 'offline', accessibilityLabel: 'Billing account homework, pinned to this thread, last known' }} />));
  const account = [...container.querySelectorAll('span')].find(node => node.textContent === 'homework')!;
  expect(flatStyle(account).color).not.toBe('#fbf1c7');
  await act(async () => root.render(<WorkspaceHeader project={project} billing={null} />));
  expect([...container.querySelectorAll('span')].some(node => node.textContent === 'claude-cli · claude-opus-5-5')).toBe(true);
  expect([...container.querySelectorAll('span')].some(node => node.textContent?.includes('('))).toBe(false);
});

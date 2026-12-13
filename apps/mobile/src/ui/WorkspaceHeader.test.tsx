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
import { projectsFromPayload } from '../workspace/workspaceTypes';
import { parseAcpIdentity, withAcpChildIdentity } from '../gateway/acpChildIdentity';

type Project = Parameters<typeof WorkspaceHeader>[0]['project'];
const identity = { agentRuntime: 'codex', model: 'gpt-6.1-sol', thinkingLevel: 'xhigh' };
const titles: [string, Project, string][] = [
  ['short', { id: 'p', kind: 'project', name: 'Ops', ...identity } as Project, 'Ops'],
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
  await act(async () => root.render(<WorkspaceHeader compact={compact} project={project} billing={{ text: 'primary', pinned: false, tone: 'normal', accessibilityLabel: 'Billing account primary' }} />));
  const spans = [...container.querySelectorAll('span')];
  const lead = spans.find(node => node.textContent === 'claude-cli (primary)')!;
  const account = spans.find(node => node.textContent === 'primary')!;
  expect(account.parentElement).toBe(lead);
  expect(flatStyle(account).color).toBe('#fbf1c7');
  const trailing = lead.nextElementSibling as HTMLElement;
  expect(trailing.textContent).toBe(' · claude-opus-5-5 · high');
  for (const part of [lead, trailing]) { expect(part.dataset.ellipsize).toBeUndefined(); for (const sizing of truncation) expect(flatStyle(part)[sizing]).toBeUndefined(); }
  expect((lead.parentElement as HTMLElement).textContent).toBe('claude-cli (primary) · claude-opus-5-5 · high');
});

it('dims an offline last known account and leaves the line plain when unknown', async () => {
  const project = { id: 'project', kind: 'project', name: 'ops', agentRuntime: 'claude-cli', model: 'claude-opus-5-5' } as Project;
  await act(async () => root.render(<WorkspaceHeader project={project} billing={{ text: 'secondary', pinned: true, tone: 'offline', accessibilityLabel: 'Billing account secondary, pinned to this thread, last known' }} />));
  const account = [...container.querySelectorAll('span')].find(node => node.textContent === 'secondary')!;
  expect(flatStyle(account).color).not.toBe('#fbf1c7');
  await act(async () => root.render(<WorkspaceHeader project={project} billing={null} />));
  expect([...container.querySelectorAll('span')].some(node => node.textContent === 'claude-cli · claude-opus-5-5')).toBe(true);
  expect([...container.querySelectorAll('span')].some(node => node.textContent?.includes('('))).toBe(false);
});

it('shows a spawned ACP child as ACP, never as acpx with its parent model', async () => {
  // OpenClaw 2026.12.7 lists the child with the parent's model, inherited, on runtime acpx.
  const sessions = [
    { key: 'agent:main:direct:vimicate-ios:project:example', modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'codex' } },
    { key: 'agent:main:acp:00000000-0000-4000-8000-0000000000a2', label: 'review (Neon)', classification: 'acp', parentSessionKey: 'agent:main:direct:vimicate-ios:project:example', modelProvider: 'openai', model: 'gpt-6.2-sol', modelOverrideSource: 'inherited', agentRuntime: { id: 'acpx' } },
  ];
  const child = projectsFromPayload({ defaults: { thinkingDefault: 'high' }, sessions }).find(entry => entry.sessionKey.includes(':acp:'));
  await act(async () => root.render(<WorkspaceHeader project={child} />));
  const texts = [...container.querySelectorAll('span')].map(node => node.textContent ?? '');
  expect(texts).toContain('ACP');
  expect(texts.join(' ')).not.toMatch(/gpt-6\.2-sol|acpx/);
  const harness = { ...child!, modelProvider: 'acp-antigravity', model: 'gemini-4-neon' };
  await act(async () => root.render(<WorkspaceHeader project={harness} />));
  expect([...container.querySelectorAll('span')].map(node => node.textContent)).toContain('acp-antigravity · gemini-4-neon');
});

it('shows an ACP child without ACP meta as ACP, never as its inherited claude-cli runtime', async () => {
  // Without ACP meta, OpenClaw 2026.12.7 derives the runtime from the inherited parent model.
  const sessions = [{ key: 'agent:main:acp:00000000-0000-4000-8000-0000000000a3', classification: 'acp', modelProvider: 'anthropic', model: 'claude-opus-5-5', modelOverrideSource: 'inherited', agentRuntime: { id: 'claude-cli' } }];
  const child = projectsFromPayload({ defaults: { thinkingDefault: 'high' }, sessions })[0];
  await act(async () => root.render(<WorkspaceHeader project={child} />));
  const texts = [...container.querySelectorAll('span')].map(node => node.textContent ?? '');
  expect(texts).toContain('ACP');
  expect(texts.join(' ')).not.toMatch(/claude/);
});

it('shows a child the plugin resolves exactly like a thread switched with :model neon', async () => {
  const parent = 'agent:main:direct:vimicate-ios:project:example';
  const childKey = 'agent:main:acp:00000000-0000-4000-8000-0000000000a3';
  const sessions = [
    { key: parent, sessionId: 'parent-1', modelProvider: 'openai', model: 'gpt-6.2-sol', agentRuntime: { id: 'codex' } },
    { key: childKey, sessionId: 'gen-1', label: 'review (Neon)', classification: 'acp', parentSessionKey: parent, modelProvider: 'openai', model: 'gpt-6.2-sol', modelOverrideSource: 'inherited', agentRuntime: { id: 'acpx' } },
    { key: `${parent}:thread:perf`, sessionId: 'perf-1', label: 'example upgrade', parentSessionKey: parent, modelProvider: 'acp-antigravity', model: 'gemini-4-neon', thinkingLevel: 'high', modelOverrideSource: 'user', agentRuntime: { id: 'acp-antigravity' } },
  ];
  const rows = projectsFromPayload({ defaults: { thinkingDefault: 'high' }, sessions });
  const read = parseAcpIdentity({ schemaVersion: 1, sessionKey: childKey, sessionId: 'gen-1',
    identity: { provider: 'acp-antigravity', model: 'gemini-4-neon', modelRef: 'acp-antigravity/gemini-4-neon', runtime: 'acp-antigravity', thinking: 'high' } }, childKey, 'gen-1');
  const child = withAcpChildIdentity(rows.find(entry => entry.sessionKey === childKey)!, read.kind === 'resolved' ? read.identity : null);
  const identityText = async (project: Project) => {
    await act(async () => root.render(<WorkspaceHeader project={project} />));
    return container.querySelector('[aria-label^="Model "]')?.textContent ?? [...container.querySelectorAll('span')].map(node => node.textContent).at(-1);
  };
  const perf = await identityText(rows.find(entry => entry.sessionKey.endsWith(':thread:perf')));
  expect(perf).toBe('acp-antigravity · gemini-4-neon · high');
  expect(await identityText(child)).toBe(perf);
});

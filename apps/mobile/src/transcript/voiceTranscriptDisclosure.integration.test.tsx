// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children, accessibilityLabel, accessibilityState, onPress }: { children?: React.ReactNode; accessibilityLabel?: string; accessibilityState?: { expanded?: boolean }; onPress?: (event: { stopPropagation: () => void }) => void }) =>
    createElement('div', { 'aria-label': accessibilityLabel, 'aria-expanded': accessibilityState?.expanded, onClick: onPress }, children);
  return { View: Host, Text: Host, Pressable: Host, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('./GatewayImage', () => ({ GatewayImage: () => null }));
vi.mock('./TranscriptArtifactFileCard', () => ({ TranscriptArtifactFileCard: () => null }));
vi.mock('./TranscriptMarkdownLine', () => ({ TranscriptMarkdownLine: ({ line }: { line: { source: string } }) => <span>{line.source}</span> }));
vi.mock('../questions/QuestionOtherEditor', () => ({ QuestionOtherEditor: () => null }));
import { TranscriptSourceRow } from './TranscriptSourceRow';
import { transcriptFoldExpansionForKey } from './transcriptFoldCommand';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';

it('renders provider-owned speech as a Voice transcript disclosure that the fold keys and its toggle open in place', async () => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div'); const root = createRoot(container);
  const messages: WorkspaceMessage[] = projectTranscriptDisplayGroups([
    { id: 'asked', role: 'user', text: 'What is the plan?', voiceSpoken: true },
    { id: 'answer', role: 'assistant', text: 'The plan has three steps.' },
    { id: 'spoken', role: 'assistant', text: '<details><summary>Steps</summary>\nThe plan has three steps, roughly.\n</details>', voiceSpoken: true, voiceTranscript: true },
    { id: 'plain', role: 'assistant', text: '<details><summary>Typed</summary>\nbody\n</details>' },
  ]);
  const navigation = createTranscriptVimState(createTranscriptBuffer(messages));
  const toggle = vi.fn(); const noop = () => {};
  const render = async (expanded: string[]) => {
    const rows = buildVisibleTranscriptRenderRows(messages, new Set(expanded));
    await act(async () => root.render(<>{rows.map((row, index) => <TranscriptSourceRow key={row.key} row={row} navigation={navigation}
      focused fontScale={1} gutterWidth={32} sourceNavigationIndex={index} cursorNavigationIndex={0}
      onPress={noop} onToggleFold={toggle} onApprovalDecision={noop} onOpenMedia={noop} onRecoverMessage={noop} />)}</>));
    return rows;
  };
  const label = (prefix: string) => container.querySelector(`[aria-label^="${prefix}"]`)?.getAttribute('aria-label');
  try {
    const collapsed = await render([]);
    expect(container.textContent).toContain('The plan has three steps.');
    expect(container.textContent).not.toContain('roughly');
    expect(container.textContent).toContain('Voice transcript');
    expect(label('user, line 1')).toContain('You said in Live Voice, What is the plan?');
    // The header is announced as Live Voice, never as a tool, and names what it opens.
    expect(label('tool, ')).toBeUndefined();
    expect(label('Live Voice, line 3')).toContain('Voice transcript · 3 lines, expand voice transcript');
    expect(label('Live Voice, line 3')).not.toContain('Live Voice said');
    expect(label('assistant, line 7')).toContain('Typed  … [2 lines folded], expand details');
    const button = container.querySelector('[aria-label="Expand voice transcript"]') as HTMLElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await act(async () => button.click());
    expect(toggle).toHaveBeenCalledTimes(1);
    // A details block in an ordinary reply is never called a voice transcript.
    expect(container.querySelectorAll('[aria-label="Expand voice transcript"]')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="Expand assistant details"]')).toHaveLength(1);
    // Enter and l open the focused disclosure. h closes it again.
    const fold = { messageId: collapsed[2]!.message.id, messageIndex: 2, sourceRow: 2, expanded: false };
    expect(fold.messageId).toBe('voice-group:spoken');
    expect(transcriptFoldExpansionForKey(navigation, { key: 'enter' } as never, fold)).toBe(true);
    expect(transcriptFoldExpansionForKey(navigation, { key: 'l' } as never, fold)).toBe(true);
    expect(transcriptFoldExpansionForKey(navigation, { key: 'h' } as never, { ...fold, expanded: true })).toBe(false);

    // Open, the header keeps the voice toggle. The spoken reply's own details block keeps its own,
    // and the reply is announced as speech.
    await render(['voice-group:spoken']);
    expect(container.querySelector('[aria-label="Collapse voice transcript"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(label('Live Voice, line 3')).toContain('Voice transcript · 3 lines, collapse voice transcript');
    expect(container.querySelectorAll('[aria-label="Collapse voice transcript"], [aria-label="Expand voice transcript"]')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="Expand assistant details"]')).toHaveLength(2);
    expect(label('assistant, line 4')).toContain('Live Voice said, Steps');
    await render(['voice-group:spoken', 'spoken:details:0']);
    expect(container.textContent).toContain('The plan has three steps, roughly.');
    expect(container.textContent!.match(/The plan has three steps\./g)).toHaveLength(1);
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

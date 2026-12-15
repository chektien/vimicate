// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children, style, numberOfLines }: { children?: React.ReactNode; style?: unknown; numberOfLines?: number }) =>
    createElement('div', { 'data-style': JSON.stringify(Object.assign({}, ...[style].flat(9).filter(Boolean) as object[])), 'data-lines': numberOfLines }, children);
  return { View: Host, Text: Host, Pressable: Host, Image: Host, ScrollView: Host, Linking: {}, Platform: { OS: 'ios', select: (value: { ios?: unknown }) => value.ios },
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1, flatten: (value: unknown) => value } };
});
import { TranscriptMarkdownLine } from './TranscriptMarkdownLine';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';
import { compileTranscriptMarkdown } from './transcriptMarkdown';

it('keeps task and ordered markers on one line in a column that can grow', async () => {
  vi.stubGlobal('React', React); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const text = '- [ ] remaining item\n- [x] completed item\n100. long ordinal';
  const navigation = createTranscriptVimState(createTranscriptBuffer([{ id: 'm', role: 'assistant', text }]));
  const lines = compileTranscriptMarkdown(text);
  const container = document.createElement('div'); const root = createRoot(container);
  try {
    for (const [row, marker] of ['[ ]', '[x]', '100.'].entries()) {
      await act(async () => root.render(<TranscriptMarkdownLine line={lines[row]!} row={row} navigation={navigation} cursorVisible={false} fontScale={1.5} />));
      const element = [...container.querySelectorAll('div')].find(node => node.textContent === marker)!;
      const style = JSON.parse(element.dataset.style!);
      expect(element.dataset.lines).toBe('1');
      expect(style.width).toBeUndefined();
      expect(style).toMatchObject({ minWidth: 28, flexShrink: 0 });
    }
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

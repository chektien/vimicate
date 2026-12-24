// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => { (globalThis as { __DEV__?: boolean }).__DEV__ = false; return { symbols: 0, presses: new Map<string, () => void>() }; });
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children }: { children?: React.ReactNode }) => createElement('div', null, children);
  const Pressable = ({ children, accessibilityLabel, onPress }: { children?: React.ReactNode; accessibilityLabel: string; onPress: () => void }) => { probe.presses.set(accessibilityLabel, onPress); return createElement('button', null, children); };
  return { View: Host, Text: Host, ScrollView: Host, Pressable, Platform: { OS: 'ios' }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } };
});
vi.mock('expo-symbols', () => ({ SymbolView: () => { probe.symbols += 1; return null; } }));
vi.mock('../../modules/vimicate-editor', async () => ({ PromptDropSurface: (await import('react-native')).View, VimicateEditorView: () => null }));
vi.mock('./PromptAttachmentRail', () => ({ ATTACHMENT_SLOT_WIDTH: 60, COMPACT_ATTACHMENT_SLOT_WIDTH: 50, PromptAttachmentRail: () => null }));
vi.mock('./PromptHistoryBrowserPanel', () => ({ PromptHistoryBrowserPanel: () => null }));
vi.mock('../voice/VoiceLevelBar', () => ({ VoiceLevelBar: () => null }));
import { PromptPane } from './PromptPane';
import { createPromptState } from './vimPromptCore';

let root: Root; const submitted: string[] = [];
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); root = createRoot(document.createElement('div')); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
const none = () => undefined;
const show = (text: string) => act(async () => root.render(<PromptPane state={createPromptState(text)} sessionKey="one" focusedPane="prompt" keyboardCapture softwareKeyboardRequested={false} softwareKeyboardForced={false}
  fontScale={1} height={200} sending attachments={[]} importing={false} attachmentLimitReached={false} historyBrowser={{ open: false } as never} onState={none} onFocusPrompt={none} onRequestPromptFocus={none}
  onHardwareKeyboardChange={none} onHardwareKey={none} onCommandHistory={none} onPastedAttachment={none} onPastedCommandLineText={none} onSubmit={() => { submitted.push(text); }} onAbort={none}
  onPickAttachment={none} onPreviewAttachment={none} onRemoveAttachment={none} onOpenCommand={none} onOpenNewThread={none} onToggleHistory={none} onCloseHistory={none} onAcceptHistory={none} />));

it('leaves the toolbar buttons alone while the draft grows, and still sends the newest draft', async () => {
  await show('a'); const drawn = probe.symbols; expect(drawn).toBeGreaterThan(5);
  await show('ab'); await show('abc');
  expect(probe.symbols).toBe(drawn);
  await act(async () => probe.presses.get('Send prompt to active run')!());
  expect(submitted).toEqual(['abc']);
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('react-native', () => ({
  View: ({ children, style, testID }: { children?: React.ReactNode; style?: unknown; testID?: string }) => <div data-testid={testID} data-style={JSON.stringify(style)}>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
}));
import { VoiceLevelBar } from './VoiceLevelBar';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it('follows the microphone level, flat in silence', async () => {
  const listeners = new Set<() => void>();
  let value = 0;
  const level = { subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, get: () => value };
  const width = () => JSON.parse(container.querySelector('[data-testid="voice-level-bar"]')!.getAttribute('data-style')!).flat().find((style: { width?: string }) => style?.width)?.width;
  await act(async () => root.render(<VoiceLevelBar level={level} />));
  expect(width()).toBe('0%');
  await act(async () => { value = 0.5; listeners.forEach(listener => listener()); });
  expect(width()).toBe('36%');
  await act(async () => { value = 1.4; listeners.forEach(listener => listener()); });
  expect(width()).toBe('72%');
});

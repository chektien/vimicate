// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  return { Pressable: ({ children, onPress, accessibilityLabel }: any) => createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
    Text: ({ children }: any) => createElement('span', null, children), StyleSheet: { create: (styles: unknown) => styles } };
});
import { LatestHistoryRecovery } from '../gateway/latestHistoryRecovery';
import { TranscriptHistoryRecoveryContext, TranscriptHistoryRecoveryNotice } from './TranscriptHistoryRecoveryNotice';

it('renders the latest recovery state and routes its button to the latest read, not an older-page retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const element = document.createElement('div');
  const root = createRoot(element);
  const recovery = new LatestHistoryRecovery();
  const retry = vi.fn();
  try {
    await act(async () => root.render(<TranscriptHistoryRecoveryContext value={recovery}><TranscriptHistoryRecoveryNotice fontScale={1} /></TranscriptHistoryRecoveryContext>));
    expect(element.textContent).toBe('');
    await act(async () => root.render(<TranscriptHistoryRecoveryContext value={recovery}><TranscriptHistoryRecoveryNotice loading fontScale={1} /></TranscriptHistoryRecoveryContext>));
    expect(element.textContent).toBe('');
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(element.textContent).toBe('Loading latest messages…');
    expect(element.querySelector('button')).toBeNull();
    await act(async () => {
      recovery.started('one', () => true, retry);
      recovery.failed('one', () => true, new AbortController().signal, retry);
    });
    expect(element.textContent).toContain('Latest messages unavailable');
    expect(element.querySelector('button')?.getAttribute('aria-label')).toContain('Retry latest messages');
    await act(async () => element.querySelector('button')!.click());
    expect(retry).toHaveBeenCalledOnce();
    await act(async () => recovery.reset());
    expect(element.textContent).toBe('');
  } finally {
    await act(async () => root.unmount());
    recovery.dispose(); vi.useRealTimers(); vi.unstubAllGlobals();
  }
});

import { createContext, useEffect, useMemo, useState } from 'react';
import type { TranscriptVimState } from './transcriptVim';

export type TranscriptCursorView = Readonly<{ navigation: TranscriptVimState; focused: boolean; cursorNavigationIndex: number; revision: number }>;

/** Carries the cursor to mounted rows in the commit that moves it, past a list that has nothing to render. */
export const TranscriptCursorContext = createContext<TranscriptCursorView | null>(null);

/** The committed cursor, for a cell the context does not reach (BUG-194). */
export class TranscriptCursorOwner {
  private readonly listeners = new Set<() => void>();
  constructor(public current: TranscriptCursorView) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  publish(view: TranscriptCursorView) {
    if (view === this.current) return;
    this.current = view;
    this.listeners.forEach(listener => listener());
  }
}

let revisions = 0;

/**
 * FlashList measures every mounted row after each of its own renders, so a
 * cursor step or a focus change must not render it. A later revision is a later
 * render, so a row that can see several views takes the newest.
 */
export function useTranscriptCursor(navigation: TranscriptVimState, focused: boolean, cursorNavigationIndex: number) {
  const view = useMemo<TranscriptCursorView>(() => ({ navigation, focused, cursorNavigationIndex, revision: ++revisions }), [navigation, focused, cursorNavigationIndex]);
  const [owner] = useState(() => new TranscriptCursorOwner(view));
  // After the rows have taken the context's copy, so they have nothing to render again.
  useEffect(() => { owner.publish(view); }, [owner, view]);
  return { owner, view };
}

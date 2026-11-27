import { useLayoutEffect, useRef } from 'react';
import type { TranscriptRenderRow } from './transcriptRenderRows';

/**
 * A cursor or focus change reaches a row without a list render, so a row whose
 * size depends on one asks the list to measure in the same commit. Any other
 * change of row comes from a list render, which measures by itself.
 */
export function useTranscriptRowExtent(row: TranscriptRenderRow, cursorExtent: string, onExtentChange: (() => void) | undefined) {
  const committed = useRef({ row, cursorExtent });
  useLayoutEffect(() => {
    const previous = committed.current;
    committed.current = { row, cursorExtent };
    if (previous.row === row && previous.cursorExtent !== cursorExtent) onExtentChange?.();
  }, [row, cursorExtent, onExtentChange]);
}

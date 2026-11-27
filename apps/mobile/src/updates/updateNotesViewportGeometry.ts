/**
 * Expanded notes wrap in full, and Dynamic Type has no cap here, so four
 * 240-character fixes can exceed the window at accessibility sizes. Bound
 * the notes to a share of the window and scroll the selected fix into view.
 */
export function updateNotesMaxHeight(windowHeight: number) {
  return Math.max(56, Math.round(windowHeight * 0.25));
}

/** Smallest scroll that shows the row; a row taller than the viewport shows its start. */
export function updateNotesRevealOffset(offset: number, viewport: number, top: number, height: number) {
  if (top < offset || height >= viewport) return top;
  if (top + height > offset + viewport) return top + height - viewport;
  return offset;
}

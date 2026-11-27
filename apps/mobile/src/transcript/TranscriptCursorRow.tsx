import { memo, useContext, useSyncExternalStore, type ComponentProps } from 'react';
import { TranscriptSourceRow } from './TranscriptSourceRow';
import { TranscriptCursorContext, type TranscriptCursorOwner, type TranscriptCursorView } from './useTranscriptCursor';

type Props = Omit<ComponentProps<typeof TranscriptSourceRow>, 'navigation' | 'focused' | 'cursorNavigationIndex'> & { cursor: TranscriptCursorOwner; rendered: TranscriptCursorView };

/**
 * Gives one mounted row the newest cursor it can see. `rendered` belongs to the
 * list render that made this element and the context to any commit since. A
 * physical iPad once showed recycled cells that had lost a context (BUG-194), so
 * the committed cursor also arrives through an explicit prop, and a cell outside
 * the context still follows it. A list render that leaves the row alone renders
 * nothing here, on the same terms as the row itself, whose callbacks name only
 * that row. Its new `rendered` needs no render, because the context brings it.
 */
export const TranscriptCursorRow = memo(function TranscriptCursorRow({ cursor, rendered, ...row }: Props) {
  const context = useContext(TranscriptCursorContext);
  const seen = context && context.revision > rendered.revision ? context : rendered;
  const view = useSyncExternalStore(cursor.subscribe, () => cursor.current.revision > seen.revision ? cursor.current : seen);
  return <TranscriptSourceRow {...row} navigation={view.navigation} focused={view.focused} cursorNavigationIndex={view.cursorNavigationIndex} />;
}, (previous, next) => previous.row === next.row && previous.followingDateLabel === next.followingDateLabel && previous.fontScale === next.fontScale
  && previous.gutterWidth === next.gutterWidth && previous.sourceNavigationIndex === next.sourceNavigationIndex
  && previous.cursor === next.cursor && previous.onExtentChange === next.onExtentChange);

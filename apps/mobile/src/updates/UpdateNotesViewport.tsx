import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, space, type } from '../theme/tokens';
import { updateNotesMaxHeight, updateNotesRevealOffset } from './updateNotesViewportGeometry';

type Row = { y: number; height: number };

/** `cursorRow` uses the notice cursor numbering: 1…n are fixes, 0 is none. */
export function UpdateNotesViewport({ fixes, detail, running, cursorRow }: { fixes: string[]; detail: string; running?: string | undefined; cursorRow: number }) {
  const { height } = useWindowDimensions();
  const scroll = useRef<ScrollView>(null);
  const rows = useRef<Row[]>([]);
  const geometry = useRef({ offset: 0, viewport: 0 });
  const cursor = useRef(cursorRow);
  const reveal = () => {
    const row = rows.current[cursor.current - 1];
    const { offset, viewport } = geometry.current;
    if (!row || viewport <= 0) return;
    const next = updateNotesRevealOffset(offset, viewport, row.y, row.height);
    if (next === offset) return;
    geometry.current.offset = next;
    scroll.current?.scrollTo({ y: next, animated: false });
  };
  useEffect(() => { cursor.current = cursorRow; reveal(); }, [cursorRow, fixes]);

  return (
    <ScrollView
      scrollsToTop={false}
      ref={scroll}
      alwaysBounceVertical={false}
      onLayout={(event) => { geometry.current.viewport = event.nativeEvent.layout.height; reveal(); }}
      onScroll={(event) => { geometry.current.offset = event.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={16}
      style={[styles.viewport, { maxHeight: updateNotesMaxHeight(height) }]}
      testID="app-update-notes-viewport"
    >
      <View style={styles.notes} testID="app-update-release-notes">
        {fixes.map((fix, index) => (
          <Text
            key={`${index}:${fix}`}
            onLayout={(event) => { rows.current[index] = { y: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height }; if (cursor.current === index + 1) reveal(); }}
            style={[styles.fix, cursorRow === index + 1 && styles.fixCursor]}
            testID={`app-update-fix-${index}`}
          >· {fix}</Text>
        ))}
        <Text numberOfLines={1} style={styles.meta}>{detail}</Text>
        {/* Its own line, so a long status cannot crowd it out. */}
        {running ? <Text numberOfLines={2} style={styles.meta} testID="app-update-running">{running}</Text> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  viewport: { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, flexGrow: 0 },
  notes: { paddingBottom: 3, paddingLeft: space.xs },
  fix: { borderLeftColor: 'transparent', borderLeftWidth: 2, color: colors.inkMuted, fontFamily: type.mono, fontSize: 10, lineHeight: 14, paddingLeft: 2 },
  fixCursor: { backgroundColor: colors.raised, borderLeftColor: colors.activeAccent, color: colors.ink },
  meta: { color: colors.faint, fontFamily: type.mono, fontSize: 9, lineHeight: 13 },
});

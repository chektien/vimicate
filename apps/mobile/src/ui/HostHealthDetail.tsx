import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { HostHealthView } from '../gateway/useHostHealth';
import { STATUS_LINE_LEFT_INSET, STATUS_LINE_RIGHT_INSET } from './statusLineGeometry';

/** The status-line overload segment's detail: three short rows above the status line. Tap to close. */
export function HostHealthDetail({ view, onClose }: { view: NonNullable<HostHealthView>; onClose: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityHint="Hide host and Gateway load" onPress={onClose} style={styles.panel}>
    {view.rows.map((row) => <View key={row.label} style={styles.row}>
      <Text numberOfLines={1} style={[styles.label, view.segment.tone === 'critical' ? styles.critical : styles.warning]}>{row.label}</Text>
      <Text style={styles.value}>{row.value}</Text>
    </View>)}
  </Pressable>;
}

const styles = StyleSheet.create({
  panel: { paddingVertical: 5, paddingLeft: STATUS_LINE_LEFT_INSET, paddingRight: STATUS_LINE_RIGHT_INSET, gap: 2, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  row: { flexDirection: 'row', gap: 11 },
  label: { width: 76, fontFamily: type.mono, fontSize: 10 }, warning: { color: colors.orange }, critical: { color: colors.red },
  value: { flex: 1, color: colors.ink, fontFamily: type.mono, fontSize: 10 },
});

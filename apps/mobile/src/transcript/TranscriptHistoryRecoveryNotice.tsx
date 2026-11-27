import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { LatestHistoryRecovery, latestHistoryRecoveryNotice } from '../gateway/latestHistoryRecovery';
import { colors, space, type } from '../theme/tokens';
import { workspaceFontMetrics } from '../ui/workspaceTypography';

export const TranscriptHistoryRecoveryContext = createContext<LatestHistoryRecovery | null>(null);
const noSubscription = () => () => {};
const emptySnapshot = () => null;

/** Kept outside the recycler so a saved tail cannot hide its freshness warning. */
export function TranscriptHistoryRecoveryNotice({ fontScale, loading = false }: { fontScale: number; loading?: boolean }) {
  const recovery = useContext(TranscriptHistoryRecoveryContext);
  const state = useSyncExternalStore(recovery?.subscribe ?? noSubscription, recovery?.snapshot ?? emptySnapshot);
  const notice = latestHistoryRecoveryNotice(state);
  if (!notice) return loading ? <SlowLatestRead fontScale={fontScale} /> : null;
  return <Pressable accessibilityRole="button" accessibilityLiveRegion="polite"
    accessibilityLabel={`${notice}. Retry latest messages`} onPress={recovery?.retryNow} style={styles.root}>
    <Text style={[styles.text, workspaceFontMetrics(type.sizeSm, fontScale, 20)]}>{notice}</Text>
  </Pressable>;
}
function SlowLatestRead({ fontScale }: { fontScale: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 3_000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <Text accessibilityLiveRegion="polite" style={[styles.root, styles.text, workspaceFontMetrics(type.sizeSm, fontScale, 20)]}>Loading latest messages…</Text> : null;
}
const styles = StyleSheet.create({
  root: { paddingHorizontal: space.md, paddingVertical: space.sm, backgroundColor: colors.surface },
  text: { fontFamily: type.mono, color: colors.inkMuted },
});

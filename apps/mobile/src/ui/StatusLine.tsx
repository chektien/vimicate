import { memo, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { ProviderQuotaPresentation } from '../gateway/providerQuota';
import type { HostHealthView } from '../gateway/useHostHealth';
import { HostHealthDetail } from './HostHealthDetail';
import { statusLineVisibility } from './statusLineVisibility';
import { STATUS_LINE_LEFT_INSET, STATUS_LINE_RIGHT_INSET } from './statusLineGeometry';

export const StatusLine = memo(function StatusLine({ mode, path, branch, detail, startup = '', quota, onRefreshQuota, hostHealth = null, usage, position, compact = false, voice = null }: { mode: string; path: string; branch: string; detail: string; startup?: string; quota?: ProviderQuotaPresentation | null; onRefreshQuota?: () => void; hostHealth?: HostHealthView; usage?: string; position: string; compact?: boolean; voice?: ((compact: boolean) => ReactNode) | null }) {
  const visibility = statusLineVisibility(compact);
  const [healthOpen, setHealthOpen] = useState(false);
  const segment = visibility.hostHealth ? hostHealth?.segment : undefined;
  // A segment that clears closes its detail, so a later warning does not reopen it unasked.
  useEffect(() => { if (!segment) setHealthOpen(false); }, [segment]);
  return (<>
    {healthOpen && hostHealth && segment ? <HostHealthDetail view={hostHealth} onClose={() => setHealthOpen(false)} /> : null}
    <ScrollView scrollsToTop={false} horizontal directionalLockEnabled focusable={false} keyboardDismissMode="none" keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={styles.viewport} contentContainerStyle={styles.root}>
      <Text style={[styles.mode, mode === 'insert' ? styles.insertMode : mode.startsWith('visual') ? styles.visualMode : styles.normalMode]}>{mode}</Text>
      {voice?.(compact)}
      {visibility.path ? <Text numberOfLines={1} style={styles.path}>{path}</Text> : null}
      {visibility.branch && branch && branch !== '—' ? <Text style={styles.branch}>branch {branch}</Text> : null}
      <View style={styles.spacer} />
      <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.detail, compact && styles.detailCompact, compact && voice && styles.detailYield]}>{detail}</Text>
      {segment ? <Pressable accessibilityRole="button" accessibilityLabel={segment.label} accessibilityHint={`${healthOpen ? 'Hide' : 'Show'} host and Gateway load`} accessibilityState={{ expanded: healthOpen }} hitSlop={6} onPress={() => setHealthOpen((open) => !open)} style={styles.quotaControl}><Text numberOfLines={1} style={[styles.quota, segment.tone === 'critical' ? styles.hostCritical : styles.quotaWarning]}>{segment.text}</Text></Pressable> : null}
      {/* Startup state is information, not a control. A quota refresh cannot load projects or reach the Gateway. */}
      {startup ? <Text accessibilityRole="text" accessibilityLabel={`Workspace status ${startup}`} numberOfLines={1} style={[styles.quota, styles.quotaControl]}>{startup}</Text> : null}
      {visibility.quota && quota ? <Pressable accessibilityRole="button" accessibilityLabel={`Provider quota ${quota.text}`} accessibilityHint="Refresh provider quota" hitSlop={6} onPress={onRefreshQuota} style={styles.quotaControl}><Text numberOfLines={1} style={[styles.quota, quota.tone === 'warning' && styles.quotaWarning, quota.tone === 'unavailable' && styles.quotaUnavailable]}>{quota.text}</Text></Pressable> : null}
      {usage ? <Text numberOfLines={1} style={styles.usage}>{usage}</Text> : null}
      {visibility.position ? <Text style={styles.position}>{position}</Text> : null}
    </ScrollView>
  </>);
});

const styles = StyleSheet.create({
  viewport: { height: 26 }, root: { flexGrow: 1, height: 26, flexDirection: 'row', alignItems: 'center', gap: 11, paddingLeft: STATUS_LINE_LEFT_INSET, paddingRight: STATUS_LINE_RIGHT_INSET },
  mode: { minWidth: 58, paddingHorizontal: 7, paddingVertical: 2, color: colors.canvas, fontFamily: type.mono, fontSize: 10, fontWeight: '800', textAlign: 'center' }, insertMode: { backgroundColor: colors.activeAccent }, normalMode: { backgroundColor: colors.ink }, visualMode: { backgroundColor: colors.yellow },
  path: { color: colors.ink, fontFamily: type.mono, fontSize: 10 }, branch: { color: colors.activeAccent, fontFamily: type.mono, fontSize: 10 }, spacer: { flex: 1 }, detail: { color: colors.inkMuted, fontFamily: type.mono, fontSize: 10 }, detailCompact: { textAlign: 'right' }, detailYield: { maxWidth: 36 }, usage: { flexShrink: 0, color: colors.faint, fontFamily: type.mono, fontSize: 10 }, position: { color: colors.inkMuted, fontFamily: type.mono, fontSize: 10 },
  quotaControl: { flexShrink: 0 }, quota: { color: colors.faint, fontFamily: type.mono, fontSize: 10 }, quotaWarning: { color: colors.orange }, quotaUnavailable: { color: colors.faint }, hostCritical: { color: colors.red },
});

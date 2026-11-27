import * as Application from 'expo-application';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, space, type } from '../theme/tokens';
import type { AppUpdateNoticeController } from './useAppUpdateNotice';
import { updateNoticeLayout, type UpdateNoticeAction } from './updateNoticeNavigation';
import type { UpdateNoticeFocusView } from './useUpdateNoticeFocus';
import { UpdateNotesViewport } from './UpdateNotesViewport';

/** `focus` is the keyboard cursor; `entryHint` shows the key that grants it. */
export function AppUpdateNotice({ notice, focus = null, entryHint = false }: { notice: AppUpdateNoticeController; focus?: UpdateNoticeFocusView; entryHint?: boolean }) {
  const presentation = notice.presentation;
  const expanded = notice.expanded;
  if (!presentation.visible) return null;
  const { actions } = updateNoticeLayout(presentation, expanded);
  const cursorOn = (action: UpdateNoticeAction) => focus?.cursor.row === 0 && focus.cursor.action === action;

  const version = Application.nativeApplicationVersion ?? '0.1.0';
  // Without notes to open, the running update leads the summary so it survives truncation.
  const summaryDetail = presentation.running ? `${presentation.running} · ${presentation.detail}` : presentation.detail;
  const tone = presentation.state === 'applied'
    ? colors.success
    : presentation.state === 'failed'
      ? colors.red
      : colors.blue;

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={[styles.notice, focus && styles.focused, { borderLeftColor: tone }]}
      testID="app-update-notice"
    >
      <View style={styles.summary}>
        {/* A summary that has no notes to open may take a second line. */}
        <Text numberOfLines={presentation.releaseTitle ? 1 : 2} style={styles.message}>
          <Text style={[styles.signal, { color: tone }]}>● {presentation.keyword} </Text>
          <Text style={styles.version}>{version}</Text>
          {presentation.releaseTitle ? <Text style={styles.title}>  {presentation.releaseTitle}</Text> : null}
          {!presentation.releaseTitle ? <Text style={styles.detail}>  {summaryDetail}</Text> : null}
        </Text>
        {/* The key that reaches these controls, in front of them. */}
        {entryHint && !focus ? <Text accessible={false} style={styles.keyHint} testID="app-update-entry-hint">⌃j</Text> : null}
        {actions.includes('notes') ? (
          <Pressable
            accessibilityLabel={expanded ? 'Collapse update notes' : 'Show update notes'}
            accessibilityRole="button"
            hitSlop={11}
            onPress={notice.toggleNotes}
            style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed, cursorOn('notes') && styles.cursor]}
          >
            <Text style={[styles.actionLabel, { color: tone }, cursorOn('notes') && styles.cursorLabel]}>{expanded ? 'less' : 'notes'}</Text>
          </Pressable>
        ) : null}
        {actions.includes('restart') ? (
          <Pressable
            accessibilityLabel={presentation.restartEnabled ? 'Restart Vimicate to apply update' : presentation.state === 'blocked' ? presentation.restartLabel === 'attachments' ? 'Restart after sending or removing staged attachments' : 'Restart after the prompt finishes sending' : 'Restart in progress'}
            accessibilityRole="button"
            accessibilityState={{ disabled: !presentation.restartEnabled }}
            disabled={!presentation.restartEnabled}
            hitSlop={11}
            onPress={() => { void notice.restart(); }}
            style={({ pressed }) => [styles.actionButton, pressed && styles.actionPressed, cursorOn('restart') && (presentation.restartEnabled ? styles.cursor : styles.cursorDisabled)]}
          >
            <Text style={[styles.actionLabel, !presentation.restartEnabled && styles.disabled, cursorOn('restart') && presentation.restartEnabled && styles.cursorLabel]}>{presentation.restartLabel}</Text>
          </Pressable>
        ) : null}
        {actions.includes('dismiss') ? (
          <Pressable
            accessibilityLabel="Dismiss update notification"
            accessibilityRole="button"
            hitSlop={11}
            onPress={notice.dismiss}
            style={({ pressed }) => [styles.dismissButton, pressed && styles.actionPressed, cursorOn('dismiss') && styles.cursor]}
          >
            <Text style={[styles.dismissLabel, cursorOn('dismiss') && styles.cursorLabel]}>×</Text>
          </Pressable>
        ) : null}
        {presentation.updateLabel ? <Text style={styles.hash}>{presentation.updateLabel.slice(0, 8)}</Text> : null}
      </View>
      {expanded ? <UpdateNotesViewport fixes={presentation.fixes} detail={presentation.detail} running={presentation.running} cursorRow={focus?.cursor.row ?? 0} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    backgroundColor: colors.surface,
    borderLeftWidth: 2,
    borderTopColor: colors.borderStrong,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.xs,
  },
  // Side-specific borders override borderWidth; the status stripe stays on the left.
  focused: { borderColor: colors.activeAccent, borderTopColor: colors.activeAccent, borderTopWidth: 1, borderWidth: 1 },
  summary: { alignItems: 'center', flexDirection: 'row', minHeight: 26 },
  message: { color: colors.inkMuted, flex: 1, fontFamily: type.mono, fontSize: type.sizeXs, minWidth: 0 },
  signal: { fontWeight: '700', letterSpacing: 0.35 },
  version: { color: colors.ink },
  title: { color: colors.inkMuted },
  detail: { color: colors.faint },
  actionButton: { alignItems: 'center', borderColor: colors.borderStrong, borderRadius: 3, borderWidth: StyleSheet.hairlineWidth, minHeight: 20, justifyContent: 'center', marginHorizontal: 2, paddingHorizontal: space.xs },
  actionLabel: { color: colors.inkMuted, fontFamily: type.mono, fontSize: type.sizeXs },
  dismissButton: { alignItems: 'center', borderColor: colors.borderStrong, borderRadius: 3, borderWidth: StyleSheet.hairlineWidth, minHeight: 20, justifyContent: 'center', marginHorizontal: 2, minWidth: 20 },
  dismissLabel: { color: colors.faint, fontFamily: type.mono, fontSize: 16, lineHeight: 18 },
  hash: { color: colors.faint, fontFamily: type.mono, fontSize: 9, marginLeft: 2 },
  actionPressed: { backgroundColor: colors.raised, borderColor: colors.activeAccent },
  disabled: { color: colors.faint, opacity: 0.65 },
  cursor: { backgroundColor: colors.activeAccent, borderColor: colors.activeAccent },
  cursorDisabled: { borderColor: colors.activeAccent },
  cursorLabel: { color: colors.canvas },
  keyHint: { color: colors.faint, fontFamily: type.mono, fontSize: 9, marginRight: 2 },
});

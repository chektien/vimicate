import { useLayoutEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ProjectFileEntry } from '../gateway/projectFiles';
import type { ProjectFileShareReader } from '../gateway/projectFileSharing';
import { colors, space, type } from '../theme/tokens';
import { workspaceFontMetrics } from '../ui/workspaceTypography';
import { useOriginalFileShare } from './useOriginalFileShare';

/** Failed/unsupported previews retain an explicit original-file escape hatch.
 * Transfer custody ends on selection change, close, cancel or backgrounding. */
export function ProjectFileShareFallback({ entry, projectId, readFileForSharing, message, fontScale, onFocus, registerOpen }: {
  entry: ProjectFileEntry; projectId: string; readFileForSharing?: ProjectFileShareReader | undefined;
  message: string; fontScale: number; onFocus: () => void;
  registerOpen?: (entry: ProjectFileEntry, action: () => void) => () => void;
}) {
  const { phase, problem, button, share, cancel } = useOriginalFileShare({ name: entry.name, size: entry.size, onFocus,
    read: readFileForSharing && (input => readFileForSharing({ projectId, path: entry.path, size: entry.size, mtimeMs: entry.mtimeMs, ...input })),
    scope: [projectId, entry.path, entry.size, entry.mtimeMs, readFileForSharing] });
  useLayoutEffect(() => registerOpen?.(entry, () => { void share(); }));
  return <View style={styles.container}>
    <Text style={[styles.notice, workspaceFontMetrics(type.sizeSm, fontScale)]}>{message}</Text>
    <Pressable ref={button} accessibilityRole="button" accessibilityLabel={`Share original ${entry.name}`}
      accessibilityHint="Downloads the original file and opens the iOS share sheet for another app"
      accessibilityState={{ disabled: phase !== 'idle', busy: phase !== 'idle' }} disabled={phase !== 'idle'}
      onPress={() => { void share(); }} style={({ pressed }) => [styles.button, pressed && styles.pressed, phase !== 'idle' && styles.disabled]}>
      <Text style={[styles.label, workspaceFontMetrics(type.sizeSm, fontScale)]}>{phase === 'downloading' ? 'Downloading original…' : phase === 'sharing' ? 'Opening share sheet…' : 'Share / Open in…'}</Text>
    </Pressable>
    {phase === 'downloading' ? <Pressable accessibilityRole="button" accessibilityLabel="Cancel file download" style={styles.button}
      onPress={cancel}><Text style={[styles.label, workspaceFontMetrics(type.sizeSm, fontScale)]}>Cancel download</Text></Pressable> : null}
    {problem ? <Text accessibilityRole="alert" style={[styles.problem, workspaceFontMetrics(type.sizeSm, fontScale)]}>{problem}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, padding: space.sm, gap: space.sm, backgroundColor: colors.inset },
  notice: { color: colors.inkMuted, fontFamily: type.mono },
  button: { minHeight: 44, paddingHorizontal: space.md, paddingVertical: space.sm, justifyContent: 'center', alignSelf: 'flex-start' },
  label: { color: colors.blue, fontFamily: type.mono, fontWeight: '800' },
  pressed: { backgroundColor: colors.raised }, disabled: { opacity: 0.4 }, problem: { color: colors.red, fontFamily: type.mono },
});

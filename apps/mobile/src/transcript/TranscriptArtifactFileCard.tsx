import { useContext } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { GatewayArtifactContext } from '../gateway/GatewayArtifactContext';
import { PROJECT_FILE_SHARE_MAX_BYTES } from '../gateway/projectFileSharing';
import { useOriginalFileShare } from '../projectFiles/useOriginalFileShare';
import { colors, type } from '../theme/tokens';
import type { WorkspaceAttachment } from '../workspace/workspaceTypes';
import { artifactShareFilename, readGatewayArtifactForSharing } from './gatewayArtifactFileShare';

type CardStyles = { card: StyleProp<ViewStyle>; accessibility: StyleProp<ViewStyle>; icon: StyleProp<TextStyle>; name: StyleProp<TextStyle> };

/**
 * A delivered Gateway document keeps the ordinary file card. An explicit tap
 * resolves its scoped artifact on the originating session and hands only the
 * complete original bytes to the iOS share sheet; no link leaves the app.
 */
export function TranscriptArtifactFileCard({ attachment, caption, onFocus, styles: card }: {
  attachment: WorkspaceAttachment; caption: string | null; onFocus: () => void; styles: CardStyles;
}) {
  const resolve = useContext(GatewayArtifactContext);
  const { phase, problem, button, share, cancel } = useOriginalFileShare({
    name: artifactShareFilename(attachment.filename), size: attachment.byteCount ?? 0, maximumBytes: PROJECT_FILE_SHARE_MAX_BYTES, onFocus,
    read: resolve && (input => readGatewayArtifactForSharing(resolve, attachment, input)),
    scope: [attachment.artifactId, attachment.artifactSessionKey, attachment.uri, attachment.byteCount, attachment.filename, resolve],
  });
  const busy = phase !== 'idle';
  const open = () => { void share(); };
  return <View style={styles.column}>
    <Pressable ref={button} accessible={false} disabled={busy} onPress={open} style={card.card}>
      <View accessible accessibilityRole="button" accessibilityLabel={`Open ${attachment.filename}`}
        accessibilityHint="Downloads the original file and opens the iOS share sheet for another app"
        accessibilityState={{ disabled: busy, busy }} onAccessibilityTap={busy ? undefined : open} pointerEvents="none" style={card.accessibility} />
      <Text style={card.icon}>▧</Text>
      {caption ? <Text numberOfLines={1} style={card.name}>{caption}</Text> : null}
      <Text numberOfLines={1} style={styles.action}>{phase === 'downloading' ? 'Downloading original…' : phase === 'sharing' ? 'Opening share sheet…' : 'Share / Open in…'}</Text>
    </Pressable>
    {phase === 'downloading' ? <Pressable accessibilityRole="button" accessibilityLabel={`Cancel download of ${attachment.filename}`} hitSlop={8} onPress={cancel}>
      <Text style={styles.action}>Cancel download</Text></Pressable> : null}
    {problem ? <Text accessibilityRole="alert" style={styles.problem}>{problem}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  column: { width: 150, gap: 4 },
  action: { color: colors.blue, fontFamily: type.mono, fontSize: 9, fontWeight: '700' },
  problem: { color: colors.red, fontFamily: type.mono, fontSize: 9 },
});

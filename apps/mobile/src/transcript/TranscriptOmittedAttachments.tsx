import { StyleSheet, Text } from 'react-native';
import { colors, type } from '../theme/tokens';
import { workspaceFontMetrics } from '../ui/workspaceTypography';
import type { OmittedAttachment } from '../workspace/contentText';
import { omittedAttachmentNote } from './omittedAttachmentNote';

/** A muted note under an assistant reply naming attachments the runtime could not deliver. */
export function TranscriptOmittedAttachments({ omitted, inset, fontScale }: { omitted: readonly OmittedAttachment[] | undefined; inset: number; fontScale: number }) {
  const note = omittedAttachmentNote(omitted);
  if (!note) return null;
  return <Text accessibilityLabel={`${omitted?.length ?? 0} attachments not shown. ${note}`}
    style={[styles.note, workspaceFontMetrics(10, fontScale, 16), { marginLeft: inset }]}>{note}</Text>;
}

const styles = StyleSheet.create({
  note: { marginTop: 4, marginBottom: 2, paddingRight: 8, color: colors.faint, fontFamily: type.mono, fontStyle: 'italic' },
});

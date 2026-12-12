import { memo } from 'react';
import { Pressable, StyleSheet, Text, View, type Animated } from 'react-native';
import { colors, type } from '../theme/tokens';
import { PROJECT_CARD_LEFT_INSET, projectCardRightInset } from '../layout/projectRailGeometry';
import { questionDeliveryMarker, pendingQuestionLabel } from '../questions/pendingQuestionPresentation';
import { workspaceFontMetrics } from '../ui/workspaceTypography';
import { ProjectRunDot } from './ProjectRunDot';
import { projectRailVoiceLabel } from './projectRailVoice';
import { projectRunFailureMeta, projectRunGlyph, projectRunLabel } from './runProjectPresentation';
import type { WorkspaceProject } from './workspaceTypes';

export type ProjectRailCardProps = {
  project: WorkspaceProject;
  index: number;
  sortMode: 'manual' | 'activity';
  active: boolean;
  /** This card or its root is selected. */
  activeFamily: boolean;
  cursor: boolean;
  collapsed: boolean;
  threadsFolded: boolean;
  /** Live Voice mark: null for none, '' for a call in this thread, or the name of the folded thread holding it. */
  voice: string | null;
  parentLabel: string;
  hierarchyMeta: string;
  tint: string;
  age: string;
  fontScale: number;
  systemFontScale: number;
  pixelScale: number;
  pulse: Animated.Value;
  onSelect: (key: string) => void;
  onToggleFold: (key: string) => void;
  onToggleStar: (key: string) => void;
};

/** Compared by its props, so every input is a scalar, the project or a stable callback. */
export const ProjectRailCard = memo(function ProjectRailCard({ project, index, sortMode, active, activeFamily, cursor, collapsed, threadsFolded, voice, parentLabel, hierarchyMeta, tint, age, fontScale, systemFontScale, pixelScale, pulse, onSelect, onToggleFold, onToggleStar }: ProjectRailCardProps) {
  const questionLabel = pendingQuestionLabel(project, threadsFolded);
  const { label: deliveryLabel, failed: deliveryFailed } = questionDeliveryMarker(project, threadsFolded);
  const voiceLabel = projectRailVoiceLabel(voice);
  return (
    <View style={[styles.row, sortMode === 'manual' && project.kind === 'thread' && styles.threadRow, active && styles.rowActive, cursor && styles.rowCursor]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${project.name}, ${parentLabel ? `thread in ${parentLabel}` : 'project'}, ${projectRunLabel(project.runPhase)}${!projectRunGlyph(project.runPhase) && project.unread ? ', unread output' : ''}${questionLabel ? `, ${questionLabel}` : ''}${deliveryLabel ? `, ${deliveryLabel}` : ''}${voiceLabel ? `, ${voiceLabel}` : ''}`}
        onPress={() => onSelect(project.sessionKey)}
        style={[styles.rowSelect, { paddingRight: projectCardRightInset(project.kind === 'thread') }, sortMode === 'manual' && project.kind === 'thread' && styles.threadRowSelect]}
      >
        <Text numberOfLines={1} style={[styles.ordinal, workspaceFontMetrics(10, fontScale), { minWidth: 18 * fontScale }, cursor && styles.cursorText]}>{index + 1}</Text>
        {sortMode === 'manual' && project.kind !== 'thread' && project.threadCount > 1 ? <Pressable accessibilityRole="button" accessibilityLabel={`${collapsed ? 'Expand' : 'Collapse'} ${project.name} threads`} hitSlop={8} onPress={(event) => { event.stopPropagation(); onToggleFold(project.sessionKey); }}><Text style={[styles.disclosure, workspaceFontMetrics(11, fontScale), cursor && styles.cursorMuted]}>{collapsed ? '›' : '⌄'}</Text></Pressable> : <Text style={[styles.disclosure, workspaceFontMetrics(11, fontScale), project.kind === 'thread' && styles.threadDisclosure, cursor && styles.cursorMuted]}>{project.kind === 'thread' ? sortMode === 'activity' ? '↳' : '└' : activeFamily ? '⌄' : '›'}</Text>}
        <View style={[styles.rowBody, project.kind !== 'thread' && styles.rootRowBody]}>
          <View style={styles.nameLine}>
            <Text numberOfLines={1} style={[styles.name, workspaceFontMetrics(11, fontScale), project.kind === 'thread' && styles.threadName, cursor && styles.cursorText]}>{project.name.toLowerCase()}</Text>
            {/* Its own slot, leftmost of the marks, so it neither hides nor is hidden by run, unread or question marks. */}
            {voice !== null ? <Text accessible={false} style={[styles.voiceGlyph, workspaceFontMetrics(type.sizeSm, fontScale), cursor && styles.cursorText]}>≋</Text> : null}
            <ProjectRunDot project={project} opacity={pulse} />
            {deliveryFailed ? <Text accessible={false} style={[styles.questionGlyph, workspaceFontMetrics(type.sizeSm, fontScale)]}>!</Text> : null}
            {questionLabel ? <Text accessible={false} style={[styles.questionGlyph, workspaceFontMetrics(type.sizeSm, fontScale), cursor && styles.cursorText]}>{'↩\uFE0E'}</Text> : null}
          </View>
          {project.path && !project.path.endsWith(project.name) && sortMode === 'manual' ? <Text numberOfLines={1} style={[styles.detail, workspaceFontMetrics(8, fontScale), cursor && styles.cursorMuted]}>{project.path}</Text> : null}
          <View style={styles.metaLine}>
            {sortMode === 'activity' || project.group ? <Text numberOfLines={1} style={[styles.groupPill, workspaceFontMetrics(GROUP_PILL_FONT_SIZE, fontScale), groupPillBox(fontScale, systemFontScale, pixelScale), groupPillStyle(tint), cursor && styles.groupPillCursor]}>{(project.group || project.projectName || project.name).toLowerCase()}</Text> : null}
            <Text numberOfLines={1} style={[styles.meta, workspaceFontMetrics(8, fontScale), cursor && styles.cursorMuted]}>{projectRunFailureMeta(project.runPhase) || (parentLabel ? hierarchyMeta : sortMode === 'activity' ? 'root' : `${project.threadCount} thread${project.threadCount === 1 ? '' : 's'}`)}</Text>
            {age ? <Text numberOfLines={1} style={[styles.age, workspaceFontMetrics(8, fontScale), cursor && styles.cursorMuted]}>{age}</Text> : null}
          </View>
        </View>
      </Pressable>
      {project.kind !== 'thread' ? <Pressable accessibilityRole="button" accessibilityLabel={`${project.starred ? 'Unstar' : 'Star'} ${project.name}`} hitSlop={5} style={styles.starButton} onPress={() => onToggleStar(project.sessionKey)}><Text style={[styles.star, workspaceFontMetrics(15, fontScale, 20), cursor && styles.cursorMuted]}>{project.starred ? '★' : '☆'}</Text></Pressable> : null}
    </View>
  );
});

function groupPillStyle(tint: string) {
  return { color: tint, borderColor: `${tint}73`, backgroundColor: `${tint}2e` };
}

// Metadata truncation order: the parent label takes only leftover width, the
// one-line group pill (capped in characters, not points) gives way next, and
// the short age never shrinks. Wrapping here would stretch a single card.
const GROUP_PILL_MAX_WIDTH = 74;
const GROUP_PILL_FONT_SIZE = 7.5;
// The pill box is exactly one text line tall, whatever the platform text
// measurement returns. The fixed 1.2em line holds Menlo's 1.164em glyph box and
// RN scales it by the same Dynamic Type multiplier as the window font scale.
// Borders add 1pt above and below. Rounding up to the pixel grid keeps every
// card's metadata line the same height wherever the card sits.
const GROUP_PILL_LINE_HEIGHT = 9;

export function groupPillBox(paneScale: number, systemScale: number, pixelScale: number) {
  const lineHeight = GROUP_PILL_LINE_HEIGHT * paneScale;
  return { maxWidth: GROUP_PILL_MAX_WIDTH * paneScale, lineHeight, height: Math.ceil((lineHeight * systemScale + 2) * pixelScale) / pixelScale };
}

const styles = StyleSheet.create({
  voiceGlyph: { flexShrink: 0, marginLeft: 4, color: colors.blue, fontFamily: type.mono, fontWeight: '800', textAlign: 'center' },
  questionGlyph: { flexShrink: 0, marginLeft: 4, color: colors.purple, fontFamily: type.mono, fontWeight: '800', textAlign: 'center' },
  row: { minHeight: 46, overflow: 'hidden', flexDirection: 'row', alignItems: 'stretch', marginBottom: 4, borderWidth: 1, borderColor: colors.border, borderRadius: 5, backgroundColor: '#242525' },
  rowActive: { borderColor: colors.yellow, backgroundColor: colors.canvas },
  rowCursor: { borderWidth: 2, borderColor: colors.activeAccent, backgroundColor: colors.activeAccent },
  threadRow: { minHeight: 32, marginLeft: 12, backgroundColor: colors.canvas },
  threadDisclosure: { color: colors.borderStrong },
  threadName: { fontWeight: '600' },
  rowSelect: { flex: 1, minWidth: 0, overflow: 'hidden', flexDirection: 'row', alignItems: 'flex-start', paddingLeft: PROJECT_CARD_LEFT_INSET, paddingVertical: 7 },
  threadRowSelect: { paddingVertical: 4 },
  ordinal: { flexShrink: 0, paddingTop: 1, color: colors.faint, fontFamily: type.mono, fontSize: 10, fontWeight: '700', textAlign: 'right' },
  disclosure: { width: 14, color: colors.faint, fontFamily: type.mono, fontSize: 11, textAlign: 'center' },
  rowBody: { flex: 1, minWidth: 0, overflow: 'hidden' },
  rootRowBody: { paddingRight: 30 },
  nameLine: { flexDirection: 'row', alignItems: 'center', minWidth: 0, overflow: 'hidden' },
  name: { flex: 1, minWidth: 0, color: colors.ink, fontFamily: type.mono, fontSize: 11, fontWeight: '700' },
  cursorText: { color: colors.canvas },
  cursorMuted: { color: '#353733' },
  starButton: { position: 'absolute', right: 1, top: 1, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  star: { color: colors.orange, fontFamily: type.mono, fontSize: 15, lineHeight: 20, textAlign: 'center' },
  detail: { flexShrink: 1, minWidth: 0, color: colors.inkMuted, fontFamily: type.mono, fontSize: 8, marginTop: 2 },
  metaLine: { minHeight: 13, minWidth: 0, overflow: 'hidden', marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 5 },
  groupPill: { flexShrink: 1, overflow: 'hidden', paddingHorizontal: 5, borderWidth: 1, borderRadius: 7, fontFamily: type.mono, fontSize: 7.5, fontWeight: '700' },
  groupPillCursor: { color: colors.canvas, borderColor: colors.canvas, backgroundColor: colors.activeAccent },
  meta: { flex: 1, minWidth: 0, color: colors.yellow, fontFamily: type.mono, fontSize: 8, fontWeight: '700' },
  age: { flexShrink: 0, color: colors.faint, fontFamily: type.mono, fontSize: 8, fontWeight: '700' },
});

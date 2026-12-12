import { useCommitActivity } from '../diagnostics/useCommitActivity';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewToken } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { WorkspaceProject } from './workspaceTypes';
import { tintForWorkspaceGroup, workspaceGroupTintMap } from './workspaceGroupTint';
import { projectRunGlyph } from './runProjectPresentation';
import { projectRevealPosition, shouldRevealProjectIndex, type ProjectRailVisibleRange } from './projectRailViewport';
import { workspaceFontMetrics } from '../ui/workspaceTypography';
import { projectHierarchyMeta, projectParentLabel } from './projectHierarchyPresentation';
import { PROJECT_RAIL_LIST_LEFT_INSET } from '../layout/projectRailGeometry';
import { PROJECT_RAIL_HEADER_ICON_SIZES, projectSortIconColor } from './projectRailHeaderPresentation';
import { useActiveInterval } from '../lifecycle/useActiveInterval';
import { workspaceThreadsFolded } from './workspacePresentation';
import { ProjectRailCard } from './ProjectRailCard';
import { useProjectRunPulse } from './useProjectRunPulse';
import { projectRailVoiceMark } from './projectRailVoice';

type ProjectRailProps = {
  projects: WorkspaceProject[];
  emptyLabel: string;
  activeKey: string;
  focusedKey: string;
  focused: boolean;
  fontScale: number;
  reflowSuppressed: boolean;
  sortMode: 'manual' | 'activity';
  collapsedRootKeys: ReadonlySet<string>;
  onToggleSort: () => void;
  onSelect: (key: string) => void;
  onToggleFold: (key: string) => void;
  onToggleStar: (key: string) => void;
  onRefresh: () => void;
  /** The Live Voice call's bound thread, its root and its name, as scalars; empty when no call is on. */
  voiceSessionKey?: string;
  voiceRootKey?: string;
  voiceThreadName?: string;
  visible?: boolean;
  compactDrawer?: boolean;
  onClose?: (() => void) | undefined;
};

const projectKey = (project: WorkspaceProject) => project.id;

export const ProjectRail = memo(function ProjectRail({ projects, emptyLabel, activeKey, focusedKey, focused, fontScale, reflowSuppressed, sortMode, collapsedRootKeys, onToggleSort, onSelect, onToggleFold, onToggleStar, onRefresh, voiceSessionKey = '', voiceRootKey = '', voiceThreadName = '', compactDrawer = false, visible = true, onClose }: ProjectRailProps) {
  useCommitActivity('commit rail');
  const list = useRef<FlatList<WorkspaceProject>>(null);
  const { fontScale: systemFontScale, scale: pixelScale } = useWindowDimensions();
  const visibleRange = useRef<ProjectRailVisibleRange>(null);
  const [visibleKeys, setVisibleKeys] = useState<ReadonlySet<string>>(new Set());
  const pulse = useProjectRunPulse(visible && projects.some(project => visibleKeys.has(project.sessionKey) && projectRunGlyph(project.runPhase)?.tone === 'running'));
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken<WorkspaceProject>[] }) => {
    const items = viewableItems.filter(item => item.isViewable);
    const indices = items.flatMap(item => item.index === null ? [] : [item.index]);
    visibleRange.current = indices.length ? { first: Math.min(...indices), last: Math.max(...indices) } : null;
    const keys = new Set(items.map(item => item.item.sessionKey));
    setVisibleKeys(previous => previous.size === keys.size && [...keys].every(key => previous.has(key)) ? previous : keys);
  }, []);
  const focusedIndex = projects.findIndex((project) => project.sessionKey === focusedKey);
  const activeRootKey = projects.find((project) => project.sessionKey === activeKey)?.rootSessionKey;
  const groupTints = useMemo(() => workspaceGroupTintMap(projects.map((project) => project.group || project.projectName || '').filter(Boolean)), [projects]);
  const [clock, setClock] = useState(Date.now());
  const starredRootKeys = useMemo(() => new Set(projects.filter((project) => project.kind !== 'thread' && project.starred).map((project) => project.sessionKey)), [projects]);
  const inStarredSection = useCallback((project: WorkspaceProject) => project.kind === 'thread' ? starredRootKeys.has(project.rootSessionKey || '') : starredRootKeys.has(project.sessionKey), [starredRootKeys]);
  const firstAllProjectIndex = sortMode === 'manual' ? projects.findIndex((project) => !inStarredSection(project)) : -1;
  const starredRootCount = projects.filter((project) => project.kind !== 'thread' && inStarredSection(project)).length;
  const allRootCount = projects.filter((project) => project.kind !== 'thread' && !inStarredSection(project)).length;

  useEffect(() => {
    if (focused && focusedIndex >= 0 && shouldRevealProjectIndex(focusedIndex, visibleRange.current)) list.current?.scrollToIndex({ index: focusedIndex, animated: false, viewPosition: projectRevealPosition(focusedIndex, visibleRange.current) });
  }, [focused, focusedIndex]);
  useActiveInterval(() => { if (!reflowSuppressed) setClock(Date.now()); }, 30_000, true, true);
  useEffect(() => { if (!reflowSuppressed) setClock(Date.now()); }, [reflowSuppressed]);

  // The shell renders on every keystroke with new closures. FlatList is pure and
  // repaints every mounted card for a new renderItem, so its props change only
  // with what the rail shows and reach the closures through committed actions.
  const latestActions = { onSelect, onToggleFold, onToggleStar };
  const actions = useRef(latestActions);
  useLayoutEffect(() => { actions.current = latestActions; });
  const select = useCallback((key: string) => actions.current.onSelect(key), []);
  const toggleFold = useCallback((key: string) => actions.current.onToggleFold(key), []);
  const toggleStar = useCallback((key: string) => actions.current.onToggleStar(key), []);
  const onScrollToIndexFailed = useCallback(({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
    list.current?.scrollToOffset({ offset: Math.max(0, index * Math.max(34, averageItemLength)), animated: false });
    requestAnimationFrame(() => list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 }));
  }, []);
  const listHeader = useMemo(() => sortMode === 'activity' ? <ActivityHeader count={projects.length} fontScale={fontScale} /> : <ManualHeader starredCount={starredRootCount} fontScale={fontScale} />, [fontScale, projects.length, sortMode, starredRootCount]);
  const listEmpty = useMemo(() => <Text accessibilityRole="text" style={[styles.emptyProjects, workspaceFontMetrics(9, fontScale, 14)]}>~ {emptyLabel}</Text>, [emptyLabel, fontScale]);
  const allHeaderTrails = sortMode === 'manual' && firstAllProjectIndex < 0;
  const listFooter = useMemo(() => allHeaderTrails ? <ManualAllHeader count={allRootCount} fontScale={fontScale} /> : null, [allHeaderTrails, allRootCount, fontScale]);
  const cursorKey = focused ? focusedKey : null;
  // Only activity order shows ages, so a clock tick leaves manual order alone.
  const ageClock = sortMode === 'activity' ? clock : null;
  const renderCard = useCallback(({ item: project, index }: { item: WorkspaceProject; index: number }) => {
    const active = project.sessionKey === activeKey;
    const threadsFolded = project.kind !== 'thread' && workspaceThreadsFolded(project.sessionKey, sortMode, collapsedRootKeys);
    const card = <ProjectRailCard project={project} index={index} sortMode={sortMode} active={active} activeFamily={active || project.sessionKey === activeRootKey}
      cursor={project.sessionKey === cursorKey} collapsed={collapsedRootKeys.has(project.sessionKey)}
      threadsFolded={threadsFolded} voice={projectRailVoiceMark(project, threadsFolded, { sessionKey: voiceSessionKey, rootKey: voiceRootKey, threadName: voiceThreadName })}
      parentLabel={projectParentLabel(project, projects)} hierarchyMeta={projectHierarchyMeta(project, projects)}
      tint={tintForWorkspaceGroup(project.group || project.projectName || project.name, groupTints)}
      age={ageClock !== null && project.updatedAt ? relativeAge(project.updatedAt, ageClock) : ''}
      fontScale={fontScale} systemFontScale={systemFontScale} pixelScale={pixelScale} pulse={pulse} onSelect={select} onToggleFold={toggleFold} onToggleStar={toggleStar} />;
    return sortMode === 'manual' && index === firstAllProjectIndex
      ? <View><ManualAllHeader count={allRootCount} fontScale={fontScale} />{card}</View>
      : card;
  }, [activeKey, activeRootKey, ageClock, allRootCount, collapsedRootKeys, cursorKey, firstAllProjectIndex, fontScale, groupTints, pixelScale, projects, pulse, select, sortMode, systemFontScale, toggleFold, toggleStar, voiceRootKey, voiceSessionKey, voiceThreadName]);

  return (
    <View accessibilityLabel={`Projects pane, ${focused ? 'focused' : 'not focused'}`} style={[styles.root, compactDrawer && styles.rootCompact, focused && styles.rootFocused]}>
      <View style={styles.header}>
        <Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={[styles.heading, workspaceFontMetrics(12, fontScale)]}>projects</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Toggle project sort" accessibilityState={{ selected: sortMode === 'activity' }} hitSlop={8} onPress={onToggleSort} style={styles.headerAction}><Text style={[styles.headerActionGlyph, workspaceFontMetrics(PROJECT_RAIL_HEADER_ICON_SIZES.sort, fontScale, PROJECT_RAIL_HEADER_ICON_SIZES.sort + 2), { color: projectSortIconColor(sortMode) }]}>◴</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh projects and check for app updates" hitSlop={8} onPress={onRefresh} style={styles.headerAction}><Text style={[styles.headerActionGlyph, workspaceFontMetrics(PROJECT_RAIL_HEADER_ICON_SIZES.refresh, fontScale, PROJECT_RAIL_HEADER_ICON_SIZES.refresh + 2)]}>↻</Text></Pressable>
        {compactDrawer && onClose ? <Pressable accessibilityRole="button" accessibilityLabel="Close project switcher" hitSlop={8} onPress={onClose} style={styles.headerAction}><Text style={[styles.headerActionGlyph, styles.close, workspaceFontMetrics(PROJECT_RAIL_HEADER_ICON_SIZES.close, fontScale, PROJECT_RAIL_HEADER_ICON_SIZES.close + 2)]}>×</Text></Pressable> : null}
      </View>
      <FlatList
        scrollsToTop={false}
        ref={list}
        style={styles.scrollViewport}
        data={projects}
        keyExtractor={projectKey}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="always"
        onViewableItemsChanged={onViewableItemsChanged}
        onScrollToIndexFailed={onScrollToIndexFailed}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
        renderItem={renderCard}
      />
      {!focused ? <View pointerEvents="none" style={styles.dim} /> : null}
    </View>
  );
});

function ActivityHeader({ count, fontScale }: { count: number; fontScale: number }) {
  return <View style={styles.activityHeader}><Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={[styles.activityTitle, workspaceFontMetrics(11, fontScale)]}>latest activity</Text><Text numberOfLines={1} style={[styles.sectionCount, workspaceFontMetrics(9, fontScale)]}>{count}</Text></View>;
}

function ManualHeader({ starredCount, fontScale }: { starredCount: number; fontScale: number }) {
  return <View><View style={styles.section}><Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={[styles.sectionTitle, workspaceFontMetrics(11, fontScale)]}>⌄ starred</Text><Text numberOfLines={1} style={[styles.sectionCount, workspaceFontMetrics(9, fontScale)]}>{starredCount}</Text></View>{starredCount ? null : <Text style={[styles.emptyStarred, workspaceFontMetrics(9, fontScale, 13)]}>☆  tap the star on a project to pin it here</Text>}</View>;
}

function ManualAllHeader({ count, fontScale }: { count: number; fontScale: number }) {
  return <View style={styles.section}><Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={[styles.sectionTitle, workspaceFontMetrics(11, fontScale)]}>⌄ all projects</Text><Text numberOfLines={1} style={[styles.sectionCount, workspaceFontMetrics(9, fontScale)]}>{count}</Text></View>;
}

function relativeAge(timestamp: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

const styles = StyleSheet.create({
  root: { flex: 1, width: '100%', minHeight: 0, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, minWidth: 0 },
  rootFocused: { borderWidth: 2, borderColor: colors.activeAccent },
  rootCompact: { width: '100%', height: '100%' },
  header: { minHeight: 42, paddingLeft: 6, paddingRight: 7, flexDirection: 'row', alignItems: 'center', gap: 3 },
  heading: { color: colors.ink, fontFamily: type.mono, fontSize: 12, fontWeight: '700', flex: 1 },
  close: { color: colors.ink, fontWeight: '700' },
  headerAction: { minWidth: 34, minHeight: 34, alignItems: 'center', justifyContent: 'center' },
  headerActionGlyph: { color: colors.inkMuted, fontFamily: type.mono, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  scrollViewport: { flex: 1, minHeight: 0, overflow: 'hidden' },
  list: { paddingLeft: PROJECT_RAIL_LIST_LEFT_INSET, paddingRight: 6, paddingBottom: 8 },
  section: { height: 29, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 },
  activityHeader: { height: 31, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 2 },
  activityTitle: { flex: 1, color: colors.activeAccent, fontFamily: type.mono, fontSize: 11, fontWeight: '800' },
  sectionTitle: { flex: 1, color: colors.faint, fontFamily: type.mono, fontSize: 11, fontWeight: '700' },
  sectionCount: { color: colors.faint, fontFamily: type.mono, fontSize: 9, fontWeight: '700' },
  emptyStarred: { color: colors.faint, fontFamily: type.mono, fontSize: 9, lineHeight: 13, paddingLeft: 3, paddingRight: 5, paddingBottom: 6 },
  emptyProjects: { color: colors.faint, fontFamily: type.mono, fontSize: 9, lineHeight: 14, paddingHorizontal: 3, paddingTop: 5 },
  dim: { position: 'absolute', inset: 0, backgroundColor: 'rgba(29,32,33,0.18)' },
});

import { memo } from 'react';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { agentRuntimeLabel } from '../workspace/acpSessionIdentity';
import type { BillingPresentation } from '../gateway/billingAccount';
import { WORKSPACE_HEADER_IDENTITY_COMPACT_FONT_SIZE, WORKSPACE_HEADER_IDENTITY_FONT_SIZE } from './workspaceHeaderTypography';
import { nativeBuildIdentity, runtimeUpdateIdentity } from '../updates/nativeBuildIdentity';

export const WorkspaceHeader = memo(function WorkspaceHeader({ project, billing = null, compact = false }: { project: WorkspaceProject | undefined; billing?: BillingPresentation | null; compact?: boolean }) {
  const title = project?.kind === 'thread' && project.projectName ? `${project.projectName} › ${project.name}` : project?.name ?? 'workspace';
  const identity = [agentRuntimeLabel(project), project?.model, project?.thinkingLevel, project?.fastMode ? 'fast' : null].filter(Boolean).join(' · ');
  // The billing account follows the first identity part, e.g. `claude-cli (primary)`.
  const [lead = '', ...rest] = identity ? identity.split(' · ') : [];
  const trailing = rest.length ? ` · ${rest.join(' · ')}` : '';
  const buildIdentity = nativeBuildIdentity(Application.nativeApplicationVersion, Application.nativeBuildVersion);
  const updateIdentity = runtimeUpdateIdentity(Updates.updateId, Updates.isEmbeddedLaunch);
  // Like the status line, the row scrolls sideways instead of cutting text short.
  // When everything fits, the spacer still pushes the model details to the right.
  // Each thread opens at its start, while updates within a thread keep the offset.
  // The Live Voice control stays fixed outside the scrolling row; its call bar sits below.
  return (<>
    <View style={styles.bar}>
    <View accessible={!compact} accessibilityLabel={`${title}, ${identity || 'OpenClaw session'}${billing ? `, ${billing.accessibilityLabel}` : ''}, ${buildIdentity}, ${updateIdentity}`} style={styles.viewport}>
      <ScrollView key={project?.sessionKey ?? ''} scrollsToTop={false} horizontal directionalLockEnabled focusable={false} keyboardDismissMode="none" keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.root, compact && styles.rootCompact]}>
        <Text style={styles.folder}>▰</Text>
        <Text numberOfLines={1} style={[styles.project, compact && styles.projectCompact]}>{title}</Text>
        {compact ? null : <Text style={styles.transport}>openclaw · direct</Text>}
        <View style={styles.spacer} />
        {identity && billing ? (
          <View accessible accessibilityLabel={`Model ${identity}, ${billing.accessibilityLabel}`} style={styles.identityRow}>
            <Text numberOfLines={1} style={[styles.context, compact && styles.contextCompact]}>{lead}{' ('}<Text style={[styles.billing, billing.tone === 'offline' && styles.billingOffline]}>{billing.text}</Text>{')'}</Text>
            {trailing ? <Text numberOfLines={1} style={[styles.context, compact && styles.contextCompact]}>{trailing}</Text> : null}
          </View>
        ) : identity ? <Text accessibilityLabel={`Model ${identity}`} numberOfLines={1} style={[styles.context, compact && styles.contextCompact]}>{identity}</Text> : null}
      </ScrollView>
    </View>
    </View>
  </>);
});

const styles = StyleSheet.create({
  bar: { height: 44, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.canvas },
  viewport: { flex: 1, height: 44, backgroundColor: colors.canvas },
  // Grows to the viewport when the row is short, and past it when the row overflows.
  root: { flexGrow: 1, height: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 8 },
  rootCompact: { paddingHorizontal: 7, gap: 6 },
  folder: { color: colors.yellow, fontFamily: type.mono, fontSize: 11 },
  project: { color: colors.ink, fontFamily: type.mono, fontSize: 14, fontWeight: '800' }, projectCompact: { fontSize: 13 }, transport: { color: colors.faint, fontFamily: type.mono, fontSize: 10 }, context: { color: colors.inkMuted, fontFamily: type.mono, fontSize: WORKSPACE_HEADER_IDENTITY_FONT_SIZE }, contextCompact: { fontSize: WORKSPACE_HEADER_IDENTITY_COMPACT_FONT_SIZE },
  spacer: { flex: 1 },
  identityRow: { flexDirection: 'row', alignItems: 'center' },
  // The account reads in the theme's brightest ink so it stands out in the muted model line.
  billing: { color: colors.inkBright, fontWeight: '700' },
  billingOffline: { color: colors.inkMuted, fontWeight: '400' },
});

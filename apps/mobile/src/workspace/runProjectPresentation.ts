import { isBackgroundRunId } from '../gateway/backgroundRunIdentity';
import type { SessionRunRegistry } from '../gateway/sessionRunRegistry';
import type { WorkspaceProject, WorkspaceRunPhase } from './workspaceTypes';

export function projectsWithRunPhases(projects: WorkspaceProject[], registry: SessionRunRegistry) {
  let changed = false;
  const next = projects.map((project) => {
    const runPhase = presentedRunPhase(project.sessionKey, registry);
    const state = projectState(runPhase);
    if (project.runPhase === runPhase && project.state === state) return project;
    changed = true;
    const { runPhase: _previousPhase, ...stableProject } = project;
    return { ...stableProject, state, ...(runPhase ? { runPhase } : {}) };
  });
  return changed ? next : projects;
}

/** The registry owns which run failed. A failed OpenClaw delivery, such as a
 * subagent completion notice or a cron run, is shown more quietly than a
 * failed prompt and clears when the next run replaces the registry phase. */
function presentedRunPhase(sessionKey: string, registry: SessionRunRegistry): WorkspaceRunPhase | undefined {
  const phase = registry.presentationPhaseFor(sessionKey);
  if (phase !== 'failed') return phase;
  // When the Gateway named a different last run, it is not provably background.
  return isBackgroundRunId(registry.failedRunFor(sessionKey)) && !registry.backgroundRingVetoed(sessionKey) ? 'background-failed' : phase;
}

/** Freshness and discovery witnesses track run state, not how a failure is
 * drawn, so the quieter background ring never triggers extra reads. */
export function runPhaseWitness(phase: WorkspaceRunPhase | undefined) {
  return phase === 'background-failed' ? 'failed' : phase ?? '';
}

/** A short reason on the red card itself, so it explains itself without
 * opening the conversation. The transcript receipt holds any Gateway detail. */
export function projectRunFailureMeta(phase: WorkspaceRunPhase | undefined) {
  return phase === 'background-failed' ? 'background delivery failed' : phase === 'failed' ? 'last run failed' : '';
}

// A yielded turn can have no active run while its command is still pending.
// Keep the wait out of run ownership, history freshness and unread receipts.
export function projectCardGlyph(project: WorkspaceProject) {
  return projectRunGlyph(project.runPhase) ?? (project.waitingForBackgroundProcess ? projectRunGlyph('waiting') : null);
}

export function projectRunLabel(phase: WorkspaceRunPhase | undefined) {
  return projectRunGlyph(phase)?.label ?? 'idle';
}

export function projectRunGlyph(phase: WorkspaceRunPhase | undefined) {
  if (phase === 'submitting' || phase === 'accepted' || phase === 'running' || phase === 'waiting') return { symbol: '●', label: 'running', tone: 'running' as const };
  if (phase === 'needs-user') return { symbol: '◆', label: 'needs approval', tone: 'needsUser' as const };
  if (phase === 'failed') return { symbol: '●', label: 'failed', tone: 'failed' as const };
  if (phase === 'background-failed') return { symbol: '○', label: 'background delivery failed', tone: 'backgroundFailed' as const };
  if (phase === 'uncertain') return { symbol: '?', label: 'connection uncertain', tone: 'uncertain' as const };
  return null;
}

function projectState(phase: WorkspaceRunPhase | undefined): WorkspaceProject['state'] {
  if (phase === 'submitting' || phase === 'accepted' || phase === 'running' || phase === 'waiting' || phase === 'needs-user' || phase === 'uncertain') return 'running';
  return phase === 'failed' || phase === 'background-failed' ? 'error' : 'idle';
}

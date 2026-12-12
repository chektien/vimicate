import type { WorkspaceProject } from './workspaceTypes';

/**
 * The rail's whole view of a Live Voice call: which thread it is bound to, that
 * thread's root and its name. Scalars only, read from the ordered registry
 * (folded threads are absent from the visible rail), so phase, captions and
 * the mic level never reach the rail. Empty strings mean no call.
 */
export type ProjectRailVoice = { sessionKey: string; rootKey: string; threadName: string };
export const NO_RAIL_VOICE: ProjectRailVoice = { sessionKey: '', rootKey: '', threadName: '' };

export function projectRailVoice(projects: readonly WorkspaceProject[], boundSessionKey: string | null): ProjectRailVoice {
  if (!boundSessionKey) return NO_RAIL_VOICE;
  const project = projects.find(candidate => candidate.sessionKey === boundSessionKey);
  return { sessionKey: boundSessionKey, rootKey: project?.rootSessionKey || boundSessionKey, threadName: project?.name ?? '' };
}

/**
 * A card's voice mark: null for none, '' when the call is in this card's own
 * thread, or the thread's name when this root is folded over the call's
 * thread, mirroring `pendingQuestionLabel(project, threadsFolded)`.
 */
export function projectRailVoiceMark(project: WorkspaceProject, threadsFolded: boolean, voice: ProjectRailVoice): string | null {
  if (!voice.sessionKey) return null;
  if (project.sessionKey === voice.sessionKey) return '';
  if (project.kind !== 'thread' && threadsFolded && voice.rootKey === project.sessionKey) return voice.threadName || 'thread';
  return null;
}

export function projectRailVoiceLabel(mark: string | null) {
  return mark === null ? '' : mark === '' ? 'Live Voice call' : `Live Voice call in thread ${mark}`;
}

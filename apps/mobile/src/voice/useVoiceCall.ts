import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { nativeVoiceAudio, type VoiceAudio } from '../../modules/vimicate-voice';
import type { OpenClawClient } from '../gateway/OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { clientTalkTransport } from './clientTalkTransport';
import { isActiveVoicePhase, VoiceCallOwner } from './voiceCallOwner';
import { voiceEndChime, voiceReadyCue } from './voiceReadyCue';

/** The thread a call is bound to while active, else null. Stable between frames. */
const boundSessionKey = (owner: VoiceCallOwner) => {
  const state = owner.getSnapshot();
  return isActiveVoicePhase(state.phase) || state.phase === 'ending' ? state.sessionKey : null;
};
/** The bound call's identity, so a replacement call in the same thread counts as a different call. */
const boundCallKey = (owner: VoiceCallOwner) => {
  const key = boundSessionKey(owner);
  return key === null ? null : `${owner.getSnapshot().callId}\u0000${key}`;
};

/**
 * Binds the app's one Live Voice owner to the shell. The shell re-renders only
 * when a call starts or ends; the call bar subscribes to live state itself.
 */
export function useVoiceCall({ client, status, projects, projectsReady, audio = nativeVoiceAudio }: {
  client: OpenClawClient | undefined;
  status: string;
  projects: readonly WorkspaceProject[];
  projectsReady: boolean;
  audio?: VoiceAudio;
}) {
  // Every owner of `audio` shares its one engine owner (`voiceAudioEngine`), so a replaced owner's late stop or end cue never touches a newer call.
  const owner = useMemo(() => client ? new VoiceCallOwner(clientTalkTransport(client), audio, undefined, { ready: voiceReadyCue(), end: voiceEndChime() }) : null, [client, audio]);
  const subscribe = useMemo(() => owner?.subscribe ?? (() => () => undefined), [owner]);
  const bound = useSyncExternalStore(subscribe, () => owner ? boundSessionKey(owner) : null);
  const boundCall = useSyncExternalStore(subscribe, () => owner ? boundCallKey(owner) : null);
  // A connection change retires the relay (a live call rejoins); the bound thread leaving a ready registry ends the call.
  useEffect(() => {
    owner?.observe({ threadPresent: key => !projectsReady || projects.some(project => project.sessionKey === key) });
  }, [owner, status, projects, projectsReady]);
  useEffect(() => owner?.watchConnection(), [owner]);
  // A call keeps going in the background and with the screen locked (background audio); the workspace
  // holds the Gateway connection open while it is live, and reconnects it for the call if it drops while away.
  // A torn-down shell (unmount, replaced client) is not a hang-up: the call ends without the end cue.
  useEffect(() => () => { void owner?.end('user', false); }, [owner]);
  return { owner, boundSessionKey: bound, boundCallKey: boundCall, available: audio.available };
}

export function voiceThreadLabel(project: WorkspaceProject | undefined) {
  if (!project) return 'thread';
  return project.kind === 'thread' && project.projectName ? `${project.projectName} › ${project.name}` : project.name;
}

/**
 * The thread-first short name the footer shows for a call in another thread:
 * `thread ‹ project`, mirroring `voiceThreadLabel`'s `project › thread`, so a
 * tail ellipsis drops the project and never the thread. Read from the live
 * registry, so a rename shows at once.
 */
export function voiceShortThreadLabel(project: WorkspaceProject | undefined) {
  if (!project) return 'thread';
  return project.kind === 'thread' && project.projectName ? `${project.name} ‹ ${project.projectName}` : project.name;
}

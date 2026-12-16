import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { useGatewayWorkspace } from '../gateway/useGatewayWorkspace';
import { launchGuardedBackgroundTask, guardedBackgroundTaskDetail } from '../async/guardedBackgroundTask';
import { useCommittedHandlers } from '../ui/useCommittedHandlers';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { projectRailVoice } from '../workspace/projectRailVoice';
import { VoiceStatusSegment } from './VoiceStatusSegment';
import { useVoiceNoticeLifetime } from './useVoiceNoticeLifetime';
import { parseVoiceCommand, VOICE_USAGE } from './voiceCommand';
import { useVoiceCall, voiceShortThreadLabel, voiceThreadLabel } from './useVoiceCall';

const noSubscription = () => () => undefined;

type Gateway = Pick<ReturnType<typeof useGatewayWorkspace>, 'voiceClient' | 'status' | 'projects' | 'projectsReady' | 'reconnect' | 'sending'>;
export type AppShellVoice = ReturnType<typeof useAppShellVoice>;

/**
 * Live Voice intents for the shell: the composer's voice slot, the footer segment and `:voice`. Spoken lines appear in the transcript.
 * Going to the call's thread uses the rail's own select handler, so it behaves exactly like choosing that thread in the rail.
 */
export function useAppShellVoice(gateway: Gateway, project: WorkspaceProject | undefined, setStatus: (status: string) => void,
  projectRail: { activate: (sessionKey: string) => void; orderedProjects: readonly WorkspaceProject[] }) {
  const showThread = projectRail.activate;
  const { owner, boundSessionKey, boundCallKey, available } = useVoiceCall({ client: gateway.voiceClient, status: gateway.status, projects: gateway.projects, projectsReady: gateway.projectsReady });
  const selected = project?.sessionKey ?? null;
  const run = (task: () => Promise<unknown>) => launchGuardedBackgroundTask(task, error => setStatus(guardedBackgroundTaskDetail(error, 'Live Voice failed')));
  // A run already going in the thread holds spoken requests until it finishes, so say so instead of going quiet.
  // Only the selected thread's run is observable, so leaving the thread or seeing that run end retires the hint for good.
  const [busyThread, setBusyThread] = useState<string | null>(null);
  useEffect(() => { if (busyThread !== null && (selected !== busyThread || !gateway.sending)) setBusyThread(null); }, [gateway.sending, busyThread, selected]);
  const busy = busyThread !== null && busyThread === boundSessionKey && busyThread === selected && gateway.sending;
  useVoiceNoticeLifetime(owner);
  const level = useMemo(() => owner ? { subscribe: owner.subscribeLevel, get: owner.getLevel } : undefined, [owner]);
  // Re-renders only when a call notice appears or clears, so the footer can make room for it.
  const noticeShown = useSyncExternalStore(owner?.subscribe ?? noSubscription, () => Boolean(owner && owner.getSnapshot().phase !== 'idle'));
  const boundProject = boundSessionKey === null ? undefined : gateway.projects.find(candidate => candidate.sessionKey === boundSessionKey);
  const elsewhere = boundSessionKey !== null && boundSessionKey !== selected ? voiceShortThreadLabel(boundProject) : null;
  const find = (sessionKey: string) => gateway.projects.find(candidate => candidate.sessionKey === sessionKey);
  // A restart waiting for its reconnect, and the thread it will start in. A start made meanwhile moves it, an end drops it.
  const waiting = useRef<{ sessionKey: string } | null>(null);
  const [restarting, setRestarting] = useState(false);
  const wait = (next: { sessionKey: string } | null) => { waiting.current = next; setRestarting(next !== null); if (next) setStatus(`Reconnecting to OpenClaw, then starting Live Voice in ${voiceThreadLabel(find(next.sessionKey))}…`); };
  useEffect(() => () => { waiting.current = null; }, [owner]);
  const start = () => {
    if (!owner || !project) return;
    if (waiting.current) { waiting.current.sessionKey = project.sessionKey; wait(waiting.current); return; }
    if (boundSessionKey !== project.sessionKey) setBusyThread(gateway.sending ? project.sessionKey : null);
    // Intent, not outcome: the replacement may still fail, and its result shows in the footer.
    if (boundSessionKey !== null && boundSessionKey !== project.sessionKey) setStatus(`Moving Live Voice to ${voiceThreadLabel(project)}…`);
    run(() => owner.start(project.sessionKey, voiceThreadLabel(project), project.sessionId));
  };
  const end = () => { if (owner) run(() => owner.end('user')); };
  /** Nothing can start in a removed thread, so its notice goes too. */
  const threadGone = (sessionKey: string) => {
    setStatus('Live Voice did not start because its thread is no longer available.');
    if (owner?.getSnapshot().sessionKey === sessionKey) owner.dismiss();
  };
  /** Starts in `sessionKey` as the registry has it now, whichever thread is visible. The new call replaces the notice. */
  const startIn = (sessionKey: string) => {
    const target = find(sessionKey);
    if (!owner || !target) { threadGone(sessionKey); return; }
    setBusyThread(sessionKey === selected && gateway.sending ? sessionKey : null);
    setStatus(`Starting Live Voice in ${voiceThreadLabel(target)}…`);
    run(() => owner.start(sessionKey, voiceThreadLabel(target), target.sessionId));
  };
  /**
   * Restarts a dropped call. An unfinished relay transition blocks every start on this connection and only retiring
   * the connection clears it, so a restart reconnects first while one remains (or while the connection is down).
   */
  const restart = (sessionKey: string) => {
    if (!owner || waiting.current) return;
    if (gateway.projectsReady && !find(sessionKey)) { threadGone(sessionKey); return; }
    if (!owner.reconnectStillNeeded() && gateway.voiceClient.status === 'connected') { startIn(sessionKey); return; }
    const mine = { sessionKey };
    wait(mine);
    run(async () => {
      let failure = '';
      try { await gateway.reconnect(); } catch (error) { failure = guardedBackgroundTaskDetail(error, ''); }
      if (waiting.current !== mine) return;
      wait(null);
      // A reconnect also gives way without connecting when the app leaves the screen. The offer stays either way.
      if (failure || gateway.voiceClient.status !== 'connected') { setStatus(`Live Voice did not start because OpenClaw did not reconnect. ${failure}`.trim()); return; }
      // The reconnect reloaded the threads, so the start goes through the latest render.
      calls.startIn(mine.sessionKey);
    });
  };
  // Memoised panes compare these by identity, so they change only with what they show.
  const calls = useCommittedHandlers({ start, end, startIn, restart });
  const callLabel = voiceThreadLabel(boundProject);
  const prompt = useMemo(() => owner && selected && available ? { liveHere: boundSessionKey === selected, liveElsewhere: boundSessionKey !== null && boundSessionKey !== selected, callKey: boundCallKey,
    callLabel, ...(level ? { level } : {}), start: calls.start, end: calls.end } : null, [available, boundCallKey, boundSessionKey, callLabel, calls, level, owner, selected]);
  const segment = useMemo(() => owner && noticeShown ? (compact: boolean) => <VoiceStatusSegment owner={owner} busy={busy} compact={compact} elsewhere={elsewhere}
    restarting={restarting} onShowCall={showThread} onRestart={calls.restart} /> : null, [busy, calls, elsewhere, noticeShown, owner, restarting, showThread]);
  const command = (input: string) => {
    const parsed = parseVoiceCommand(input);
    if (!parsed) return false;
    if (parsed.kind === 'usage') setStatus(VOICE_USAGE);
    else if (parsed.kind === 'end') {
      if (waiting.current) { wait(null); setStatus('Live Voice will not start.'); }
      else if (boundSessionKey) end();
      // An unwanted restart offer has no other way out: a tap starts the call.
      else if (owner?.getSnapshot().restartOffered) { owner.dismiss(); setStatus('Live Voice notice cleared.'); }
      else setStatus('No Live Voice call is on.');
    }
    else if (parsed.kind === 'show') {
      if (!boundSessionKey) setStatus('No Live Voice call is on.');
      else if (boundSessionKey === selected) setStatus('The Live Voice call is in this thread.');
      else showThread(boundSessionKey);
    }
    else if (!project) setStatus('Select a thread to start Live Voice.');
    else start();
    return true;
  };
  return {
    command,
    /** The thread an active or ending call is bound to; a scalar, so the shell never follows live call state. */
    boundSessionKey,
    /** The rail's scalar props for the call's thread, its root and its name; spread onto ProjectRail. */
    rail: railProps(projectRail.orderedProjects, boundSessionKey),
    // Binaries without the native audio module keep the plain Send slot; `:voice` still explains why.
    prompt,
    segment,
  };
}

function railProps(projects: readonly WorkspaceProject[], boundSessionKey: string | null) {
  const { sessionKey, rootKey, threadName } = projectRailVoice(projects, boundSessionKey);
  return { voiceSessionKey: sessionKey, voiceRootKey: rootKey, voiceThreadName: threadName };
}

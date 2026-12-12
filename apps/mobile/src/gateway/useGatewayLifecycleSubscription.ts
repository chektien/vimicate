import { startTransition, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { AppState } from 'react-native';
import { setWorkspacePersistenceActive } from '../storage/workspaceStore';
import { mediaScenePublicationAuthority } from '../transcript/mediaScenePublicationAuthority';
import type { WorkspaceProject, WorkspaceMessage } from '../workspace/workspaceTypes';
import { workspaceAttentionSignal } from '../workspace/workspaceAttention';
import type { ProjectRegistryRetryOwner } from '../workspace/projectRegistryRetry';
import type { OpenClawClient, GatewayStatus } from './OpenClawClient';
import { upsertLiveMessage, projectRegisteredGatewayEvent } from './gatewayEventProjection';
import { gatewayFrameSessionKey, refreshIntentForGatewayEvent } from './gatewayEvents';
import type { GatewayRefreshBatch } from './gatewayRefreshBatch';
import type { SceneSocketGrace } from './sceneSocketGrace';
import { HeldCallReconnect } from './heldCallReconnect';
import { type GatewayReconnectLadder, shouldReconnect } from './reconnectPolicy';
import { bindRunLifecycleSignal, noteTrackedLiveFrame, ownedRunLifecycleSignal, runLifecycleSignalForGatewayFrame } from './runLifecycleProjection';
import { hasRenderedAssistantFinalForRun, reconcileAuthoritativeActiveRunLifecycle } from './runCompletionMessage';
import { reconcileLiveRunTerminal } from './runCompletionPublication';
import type { ChatStreamAccumulator } from './chatStreamAccumulator';
import type { GatewayProfile } from './setupCode';
import { storeIssuedDeviceToken } from './issuedDeviceToken';
import { SharedPairingSync, type SharedPairingFailure } from './sharedPairingSync';
import { gatewayRefusedDeviceToken } from './gatewayRequestDelivery';
import type { SessionRunRegistry } from './sessionRunRegistry';
import { latestPresentationWindow } from './historyWindow';
import { liveMessagePublicationDelayMs, liveMessagePublicationMode, requiresImmediateLivePublication, suspendLiveMessagePublication, type LiveMessagePublicationBuffer, type LiveMessagePublicationTimers } from './liveMessagePublication';
import type { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { gatewayAllowsLivePublication, gatewayAppLifecycleAction, gatewayAppMountLifecycleAction } from './gatewayAppLifecycle';
import type { GatewayRestartNotice } from './gatewayBootIdentity';
import { delegatedFailureQualification } from './delegatedRunTruth';
import { answeredFailureAsCompletion } from './answeredRunFailure';
import { runHasExpiredApproval } from './approvalFinalization';
import type { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { guardedBackgroundTaskDetail } from '../async/guardedBackgroundTask';
import { scheduleSharedNarrationRefresh } from './sharedNarrationLiveRefresh';
import { gatewayFrameEndedWithoutReply, gatewayFrameHasSilentAssistant } from './gatewaySilentTerminal';
import { retainSilentTerminalRun } from './useGatewayRunMonitor';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { useGatewayHistory } from './useGatewayHistory';
import type { useGatewaySessionRefresh } from './useGatewaySessionRefresh';
import type { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';
import type { useGatewayQuestions } from './useGatewayQuestions';
import type { useProviderUsage } from './useProviderUsage';
import type { useWorkspaceActivityRecording } from './useWorkspaceActivityRecording';

type Ref<T> = MutableRefObject<T>;
type History = ReturnType<typeof useGatewayHistory>;

/** Workspace owners whose identity is stable for the hook's lifetime. */
type LifecycleOwners = {
  client: OpenClawClient;
  sceneSocket: Ref<SceneSocketGrace>;
  restartNotice: Ref<GatewayRestartNotice>;
  chatStreams: Ref<ChatStreamAccumulator>;
  appActive: Ref<boolean>;
  suspendedByBackground: Ref<boolean>;
  away: Ref<boolean>;
  scenePublicationAuthority: Ref<HistoryPublicationAuthority>;
  reconnectTimer: Ref<ReturnType<typeof setTimeout> | null>;
  reconnectLadder: Ref<GatewayReconnectLadder>;
  reconnectEnabled: Ref<boolean>;
  profileRef: Ref<GatewayProfile | null>;
  connectionTask: Ref<Promise<void> | null>;
  registryRetryOwner: Ref<ProjectRegistryRetryOwner>;
  refreshBatch: Ref<GatewayRefreshBatch>;
  livePublicationTimers: Ref<LiveMessagePublicationTimers>;
  narrationRefreshTimers: Ref<LiveMessagePublicationTimers>;
  pendingLiveMessages: Ref<LiveMessagePublicationBuffer>;
  runRegistry: Ref<SessionRunRegistry>;
  recoveryTasks: Ref<SessionRunMonitorOwners>;
  pendingFinalAnswers: Ref<PendingFinalAnswerRegistry>;
  silentTerminalRuns: Ref<Set<string>>;
  selectedRef: Ref<string>;
  messagesRef: Ref<WorkspaceMessage[]>;
  projectsRef: Ref<WorkspaceProject[]>;
  setStatus: Dispatch<SetStateAction<GatewayStatus>>;
  setDetail: Dispatch<SetStateAction<string>>;
  setProfile: Dispatch<SetStateAction<GatewayProfile | null>>;
};

/** Workspace actions that may change identity on any render, for example when the selected thread changes. */
type LifecycleHandlers = Pick<History, 'loadHistory' | 'sessionMessages' | 'updateSessionMessages' | 'refreshSharedNarration' | 'suspendHistoryPublication' | 'resumeHistoryPublication'>
  & Pick<ReturnType<typeof useGatewaySessionRefresh>, 'loadSessions' | 'retireSessionRefresh'>
  & Pick<ReturnType<typeof useGatewayFinalAnswerRecovery>, 'startFinalAnswerRecovery'>
  & Pick<ReturnType<typeof useWorkspaceActivityRecording>, 'recordAttention'>
  & {
    establishConnection: (target: GatewayProfile) => Promise<void>;
    resumeKeptConnection: () => Promise<void>;
    resumePersistedWorkspace: () => void;
    showRestartNotice: () => void;
    persistRuns: () => void;
    persistPendingFinalAnswers: () => void;
    publishSelectedRun: (sessionKey?: string) => void;
    questionEvent: ReturnType<typeof useGatewayQuestions>['event'];
    noteTurnEnded: ReturnType<typeof useProviderUsage>['noteTurnEnded'];
  };

export type GatewayLifecycleSubscriptionOptions = LifecycleOwners & LifecycleHandlers;

/**
 * Owns the client's status, event and device-token callbacks, the AppState
 * subscription and the Live Voice call watch for the life of one client.
 *
 * Handlers read the latest render's actions through a ref, so a thread switch
 * or ordinary traffic never resubscribes AppState, reruns the mount lifecycle
 * action, restarts the call watch or releases the kept scene socket. Only a
 * client change or unmount runs the cleanup.
 */
export function useGatewayLifecycleSubscription(options: GatewayLifecycleSubscriptionOptions) {
  const latest = useRef(options);
  latest.current = options;
  const { client } = options;
  useEffect(() => {
    // Owners are stable for the hook's lifetime; actions are read from `latest` when they run.
    const {
      sceneSocket, restartNotice, chatStreams, appActive, suspendedByBackground, away, scenePublicationAuthority,
      reconnectTimer, reconnectLadder, reconnectEnabled, profileRef, connectionTask, registryRetryOwner, refreshBatch,
      livePublicationTimers, narrationRefreshTimers, pendingLiveMessages, runRegistry, recoveryTasks, pendingFinalAnswers,
      silentTerminalRuns, selectedRef, messagesRef, projectsRef, setStatus, setDetail, setProfile,
    } = latest.current;
    const mountAction = gatewayAppMountLifecycleAction(AppState.currentState);
    appActive.current = mountAction === 'resume';
    suspendedByBackground.current = !appActive.current;
    setWorkspacePersistenceActive(appActive.current);
    if (appActive.current) latest.current.resumeHistoryPublication(); else latest.current.suspendHistoryPublication();
    if (appActive.current) scenePublicationAuthority.current.resume(); else scenePublicationAuthority.current.suspend();
    if (appActive.current) mediaScenePublicationAuthority.resume(); else mediaScenePublicationAuthority.suspend();
    const clearReconnectTimer = () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    };
    const scheduleReconnect = (immediate = false) => {
      if (reconnectTimer.current || !shouldReconnect(client.status, reconnectEnabled.current, appActive.current, Boolean(profileRef.current))) return;
      const delay = immediate ? 0 : reconnectLadder.current.delayMs();
      if (delay) setDetail(`reconnecting in ${Math.ceil(delay / 1000)}s`);
      reconnectTimer.current = setTimeout(() => {
        reconnectTimer.current = null;
        const target = profileRef.current;
        if (!target || !shouldReconnect(client.status, reconnectEnabled.current, appActive.current, true)) return;
        reconnectLadder.current.attempted();
        void latest.current.establishConnection(target).catch(() => undefined);
      }, delay);
    };
    // Away from the foreground only a live call's socket comes back, for the call alone.
    const heldReconnect = new HeldCallReconnect({
      held: () => suspendedByBackground.current && sceneSocket.current.holdsCall(),
      reconnect: async () => {
        const target = profileRef.current;
        if (!target || !reconnectEnabled.current) return;
        reconnectLadder.current.attempted();
        await client.connect(target);
      },
      delayMs: () => reconnectLadder.current.delayMs() ?? 30_000,
      adopt: () => sceneSocket.current.adopt(client),
      connected: () => reconnectLadder.current.connected(),
      release: () => client.disconnect(),
    });
    const sharedPairing = new SharedPairingSync({ current: () => profileRef.current, adopt: (profile) => { profileRef.current = profile; }, connection: client });
    const sharedPairingFailed: SharedPairingFailure = (record) => {
      if (gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) setDetail(`paired; ${record === 'shared' ? 'shared' : 'app'} Keychain update failed`);
    };
    // A refused token still waiting for its shared write may have been replaced by another surface;
    // a refused adoption gives the pending token back. Either way the profile in use changed.
    const deviceTokenRefused = () => {
      void sharedPairing.rejected().then((changed) => {
        if (!changed) return;
        away.current = true;
        if (!gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) return;
        away.current = false;
        setProfile(profileRef.current);
        clearReconnectTimer();
        scheduleReconnect(true);
      });
    };
    // The status React last showed, so a kept socket a call reconnected while away is shown as it is now.
    let publishedStatus: GatewayStatus = client.status;
    client.onStatus = (next, value, cause) => {
      if (next !== 'connected') latest.current.retireSessionRefresh();
      if (next === 'error' && gatewayRefusedDeviceToken(cause)) deviceTokenRefused();
      // In any scene: an adopted token is written once it connects, a background call's included.
      if (next === 'connected') sharedPairing.connected(sharedPairingFailed);
      console.info(`[vimicate.gateway] status=${next}`);
      restartNotice.current.observe(value);
      if (!gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) {
        if (next === 'disconnected' || next === 'error') reconnectLadder.current.dropped();
        heldReconnect.observe(next);
        return;
      }
      setStatus(next);
      publishedStatus = next;
      setDetail(value ?? next);
      latest.current.showRestartNotice();
      if (next === 'connected') {
        reconnectLadder.current.connected();
        clearReconnectTimer();
      } else if (next === 'connecting' || next === 'idle') clearReconnectTimer();
      else {
        reconnectLadder.current.dropped();
        scheduleReconnect();
      }
    };
    client.onEventError = () => {
      if (!gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) return;
      setDetail('live event could not be projected; canonical history will recover it');
    };
    client.onIssuedDeviceToken = (token, scopes) => {
      if (!profileRef.current) return;
      storeIssuedDeviceToken(profileRef.current, token, scopes, sharedPairing, sharedPairingFailed);
      away.current = true;
      if (!gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) return;
      away.current = false;
      setProfile(profileRef.current);
    };
    client.onEvent = (incoming) => {
      const frame = chatStreams.current.normalize(incoming); // before any early return: keep the deltaText baseline
      if (!gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) return;
      if (frame.event === 'question.requested' || frame.event === 'question.resolved') {
        if (latest.current.questionEvent(frame) && frame.event === 'question.requested') {
          // The accepted record supplies scope. Publish already-arrived rows in
          // the same priority lane as the question, never in a later transition.
          const sessionKey = gatewayFrameSessionKey(frame).trim();
          livePublicationTimers.current.cancel(sessionKey);
          const pending = pendingLiveMessages.current.drainSession(sessionKey);
          if (pending.length) latest.current.updateSessionMessages(sessionKey, current => latestPresentationWindow(pending
            .filter(message => message.role !== 'run' || !message.runId || runRegistry.current.ownsRun(sessionKey, message.runId))
            .reduce(upsertLiveMessage, current)));
        }
        return;
      }
      const attention = workspaceAttentionSignal(frame);
      if (attention) latest.current.recordAttention(attention);
      const rawLifecycle = noteTrackedLiveFrame(runRegistry.current, runLifecycleSignalForGatewayFrame(frame));
      const lifecycleMessages = rawLifecycle ? rawLifecycle.sessionKey === selectedRef.current ? messagesRef.current : latest.current.sessionMessages(rawLifecycle.sessionKey) : [];
      const delegatedFailure = rawLifecycle ? delegatedFailureQualification(rawLifecycle, lifecycleMessages) : null;
      const observedLifecycle = answeredFailureAsCompletion(delegatedFailure?.signal ?? rawLifecycle, lifecycleMessages);
      const lifecycle = ownedRunLifecycleSignal(bindRunLifecycleSignal(observedLifecycle, observedLifecycle ? runRegistry.current.runFor(observedLifecycle.sessionKey) : ''), runRegistry.current);
      const lifecycleChanged = Boolean(lifecycle && runRegistry.current.observePhase(lifecycle.sessionKey, lifecycle.phase, lifecycle.runId, lifecycle));
      if (lifecycleChanged && lifecycle) {
        latest.current.persistRuns();
        latest.current.publishSelectedRun(lifecycle.sessionKey);
        latest.current.updateSessionMessages(lifecycle.sessionKey, current => reconcileAuthoritativeActiveRunLifecycle(current, lifecycle.sessionKey, runRegistry.current.runFor(lifecycle.sessionKey)));
      }
      const rawProjection = projectRegisteredGatewayEvent(frame, projectsRef.current);
      const projection = delegatedFailure && rawProjection && (rawProjection.message.role === 'error' || rawProjection.message.role === 'run')
        ? { ...rawProjection, message: { ...rawProjection.message, role: 'run' as const, text: delegatedFailure.detail, state: 'streaming' as const } }
        : rawProjection;
      const silentTerminal = Boolean(lifecycle?.phase === 'completed' && gatewayFrameHasSilentAssistant(frame));
      if (silentTerminal && lifecycle?.runId) {
        retainSilentTerminalRun(silentTerminalRuns.current, recoveryTasks.current, lifecycle.sessionKey, lifecycle.runId);
        if (pendingFinalAnswers.current.settle(lifecycle.sessionKey, lifecycle.runId)) latest.current.persistPendingFinalAnswers();
      }
      if (projection?.message.runId && hasRenderedAssistantFinalForRun([projection.message], projection.message.runId) && pendingFinalAnswers.current.settle(projection.sessionKey, projection.message.runId)) latest.current.persistPendingFinalAnswers();
      const incompleteTerminal = Boolean(lifecycle?.phase === 'completed'
        && lifecycle.sessionKey === selectedRef.current
        && rawProjection?.message.role !== 'assistant'
        && runHasExpiredApproval(messagesRef.current, lifecycle.sessionKey, lifecycle.runId)
        && !hasRenderedAssistantFinalForRun(messagesRef.current, lifecycle.runId));
      if (incompleteTerminal && lifecycle) {
        runRegistry.current.markIncompleteRun(lifecycle.sessionKey, lifecycle.runId, lifecycle);
        latest.current.persistRuns();
        latest.current.publishSelectedRun(lifecycle.sessionKey);
      }
      const projectedMessage = projection ? client.decorateMessages([projection.message], projection.sessionKey)[0] ?? projection.message : null;
      // Read the narration action when the coalescing timer fires, not when it is scheduled.
      const refreshSharedNarration = (sessionKey: string) => latest.current.refreshSharedNarration(sessionKey);
      scheduleSharedNarrationRefresh(narrationRefreshTimers.current, projectedMessage, projection?.sessionKey ?? '', refreshSharedNarration, (error) => {
        if (gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) setDetail(guardedBackgroundTaskDetail(error, 'shared narration refresh failed'));
      });
      if (projectedMessage) pendingLiveMessages.current.enqueue(projectedMessage);
      const lifecycleHasRegisteredOwner = Boolean(lifecycle && projectsRef.current.some((project) => project.sessionKey === lifecycle.sessionKey));
      const terminalPhase = incompleteTerminal ? 'failed' as const : lifecycle && lifecycleHasRegisteredOwner && (lifecycle.phase === 'completed' || lifecycle.phase === 'failed') ? lifecycle.phase : null;
      const terminal = terminalPhase === 'completed';
      const terminalSessionKey = terminalPhase ? lifecycle!.sessionKey : '';
      const terminalRunId = terminalPhase ? lifecycle!.runId : '';
      const publicationSessionKey = projection?.sessionKey ?? (terminalPhase ? lifecycle!.sessionKey : '');
      const terminalLifecycle = Boolean(lifecycle && (lifecycle.phase === 'completed' || lifecycle.phase === 'failed'));
      if (terminalLifecycle) latest.current.noteTurnEnded(lifecycle!);
      const publicationMode = liveMessagePublicationMode(projectedMessage, Boolean(terminalPhase));
      const flushLiveMessages = (urgent = false) => {
        livePublicationTimers.current.cancel(publicationSessionKey);
        const ownedPending = pendingLiveMessages.current.drainSession(publicationSessionKey);
        if (!ownedPending.length && !terminalPhase) return;
        const publish = () => latest.current.updateSessionMessages(publicationSessionKey, (current) => {
          const ownedRows = ownedPending.filter(message => message.role !== 'run' || !message.runId || runRegistry.current.ownsRun(publicationSessionKey, message.runId));
          const next = ownedRows.reduce(upsertLiveMessage, current);
          return latestPresentationWindow(terminalPhase ? reconcileLiveRunTerminal(next, terminalSessionKey, terminalRunId, { phase: terminalPhase, incomplete: incompleteTerminal,
            unanswered: silentTerminal || gatewayFrameEndedWithoutReply(frame), ownsRun: runRegistry.current.ownsRun(terminalSessionKey, terminalRunId),
            elapsedMs: runRegistry.current.elapsedMsFor(terminalSessionKey, terminalRunId) }) : next);
        });
        if (urgent) publish(); else startTransition(publish);
      };
      if (publicationMode === 'flush') flushLiveMessages(Boolean(projectedMessage && requiresImmediateLivePublication(projectedMessage)));
      else if (publicationMode === 'schedule' && projectedMessage) livePublicationTimers.current.schedule(publicationSessionKey, liveMessagePublicationDelayMs(projectedMessage), () => flushLiveMessages(), () => {
        if (gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current)) setDetail('live transcript publication failed; canonical history will recover it');
      });
      if (terminal && !silentTerminal && !incompleteTerminal && rawProjection?.message.role !== 'assistant' && !hasRenderedAssistantFinalForRun(lifecycleMessages, terminalRunId)) {
        pendingFinalAnswers.current.register(terminalSessionKey, terminalRunId, undefined, gatewayFrameEndedWithoutReply(frame));
        latest.current.persistPendingFinalAnswers();
        latest.current.startFinalAnswerRecovery(terminalSessionKey, terminalRunId);
      }
      const intent = refreshIntentForGatewayEvent(frame, selectedRef.current);
      if (intent.detail && (!projectedMessage || terminal || lifecycleChanged || requiresImmediateLivePublication(projectedMessage))) setDetail(intent.detail);
      refreshBatch.current.schedule(intent, selectedRef.current, terminalLifecycle && lifecycle?.sessionKey === selectedRef.current, () => {
        const key = selectedRef.current;
        const plan = refreshBatch.current.take(key, Boolean(runRegistry.current.runFor(key)));
        if (plan.refreshHistory) void latest.current.loadHistory(key, 'preserve-review', plan.requiredHistorySessionKey === key);
        if (plan.refreshSessions) void latest.current.loadSessions(plan.refreshRegistry, '', false, plan.refreshHistory ? '' : plan.requiredHistorySessionKey);
      }, Boolean(runRegistry.current.runFor(selectedRef.current)));
    };
    const appStateSubscription = AppState.addEventListener('change', (next) => {
      appActive.current = next === 'active';
      setWorkspacePersistenceActive(appActive.current);
      const action = gatewayAppLifecycleAction(next, suspendedByBackground.current);
      if (action === 'suspend') {
        suspendedByBackground.current = true;
        scenePublicationAuthority.current.suspend();
        latest.current.suspendHistoryPublication();
        mediaScenePublicationAuthority.suspend();
        registryRetryOwner.current.suspend();
        clearReconnectTimer();
        refreshBatch.current.clear();
        suspendLiveMessagePublication(livePublicationTimers.current, narrationRefreshTimers.current, pendingLiveMessages.current);
        connectionTask.current = null;
        sceneSocket.current.suspend(next, client, () => client.disconnect());
        // A call whose socket was already down when the app left reconnects now.
        heldReconnect.observe(client.status);
      } else if (action === 'resume') {
        suspendedByBackground.current = false;
        heldReconnect.cancel();
        if (away.current) setProfile(profileRef.current);
        away.current = false;
        scenePublicationAuthority.current.resume();
        latest.current.resumeHistoryPublication();
        mediaScenePublicationAuthority.resume();
        latest.current.resumePersistedWorkspace();
        latest.current.showRestartNotice();
        const target = profileRef.current;
        const kept = sceneSocket.current.resume(client);
        if (kept && client.status !== publishedStatus) { publishedStatus = client.status; setStatus(client.status); setDetail(client.status); }
        if (kept) void latest.current.resumeKeptConnection().catch(() => undefined);
        else if (target && reconnectEnabled.current) void latest.current.establishConnection(target).catch(() => undefined);
      } else if (next === 'background') sceneSocket.current.releaseUnlessHeld();
      else if (appActive.current) scheduleReconnect(true);
      else clearReconnectTimer();
    });
    const stopLiveWatch = sceneSocket.current.watchCalls(client.talk, () => heldReconnect.callReleased());
    return () => {
      appStateSubscription.remove();
      stopLiveWatch();
      heldReconnect.cancel();
      sceneSocket.current.release();
      sharedPairing.dispose();
    };
  }, [client]);
}

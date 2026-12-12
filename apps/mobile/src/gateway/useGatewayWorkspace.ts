import { useGatewayProjectImage } from './useGatewayProjectImage';
import { useSelectedRunPublication } from './useSelectedRunPublication';
import { useStoppedRunNotices } from './useStoppedRunNotices';
 import { useGatewayQuestions } from './useGatewayQuestions'; import { useGatewayFileLocations } from './useGatewayFileLocations';
import { reconcileVisibleRunCompletion } from './runCompletionPublication'; import { ChatStreamAccumulator } from './chatStreamAccumulator';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { saveValue } from '../storage/workspaceStore';
import type { StarOverrides } from '../workspace/workspacePresentation';
import { offlineProjects, startupMessages, type WorkspaceMessage, type WorkspaceProject } from '../workspace/workspaceTypes';
import { OpenClawClient, type GatewayStatus } from './OpenClawClient';
import { GatewayRefreshBatch } from './gatewayRefreshBatch';
import { resumeAfterFailedProbe, SceneSocketGrace } from './sceneSocketGrace';
import { CanonicalHistoryFreshness, canonicalHistoryToken } from './canonicalHistoryFreshness';
import { type GatewayCommand } from './gatewayCommands'; import type { ModelChoice } from './modelMatching';
import { GatewayReconnectLadder } from './reconnectPolicy';
import { hasRenderedAssistantFinalForRun } from './runCompletionMessage';
import { parseSetupCode, type GatewayProfile } from './setupCode';
import { detachSharedPairing, reattachSharedPairing } from './sharedPairing';
import { useGatewayHistory } from './useGatewayHistory';
import { SessionRunRegistry } from './sessionRunRegistry';
import { useGatewaySubmission } from './useGatewaySubmission';
import { useGatewayConversationInputs } from './useGatewayConversationInputs';
import { shouldResetHistoryForSelection } from './sessionHistoryCache';
import { flushBufferedLiveMessages, LiveMessagePublicationBuffer, LiveMessagePublicationTimers } from './liveMessagePublication';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { gatewayAllowsLivePublication } from './gatewayAppLifecycle';
import { GatewayRestartNotice } from './gatewayBootIdentity'; import { useWorkspaceActivityRecording } from './useWorkspaceActivityRecording';
import { WorkspaceActivityLedger } from '../workspace/workspaceActivityLedger';
import { WorkspaceAttentionLedger } from '../workspace/workspaceAttention';
import { runHasExpiredApproval } from './approvalFinalization';
import { useGatewayPendingApprovals } from './useGatewayPendingApprovals';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { useGatewayApprovalDecision } from './useGatewayApprovalDecision';
import { useGatewayMessageRecovery } from './useGatewayMessageRecovery';
import { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';
import { useProviderUsage } from './useProviderUsage'; import { useHostHealth } from './useHostHealth'; import { useGatewayStarToggle } from './useGatewayStarToggle';
import { useAcpChildIdentities } from './useAcpChildIdentities';
import { useGatewayProjectFileReads } from './useGatewayProjectFileReads';
import { resetLocalDeviceIdentityIfSimulator } from './deviceIdentity';
import { sessionOwnsDetailPublication } from './sessionPublicationOwnership';
import { launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { ACTIVE_RUNS_KEY, LEGACY_LAB_PROFILE_KEY, PENDING_FINAL_ANSWERS_KEY, PROFILE_KEY, SELECTED_SESSION_KEY, WORKSPACE_ATTENTION_KEY } from './gatewayWorkspaceStorageKeys';
import { acknowledgeSelectedSessionRead } from './sessionReadAcknowledgement';
import { useSelectedSessionRunTruth } from './useSelectedSessionRunTruth';
import { useTranscriptRunTruth } from './useTranscriptRunTruth';
import { useGatewayRunMonitor } from './useGatewayRunMonitor';
import { ProjectRegistryRetryOwner } from '../workspace/projectRegistryRetry';
import { useGatewaySessionRefresh } from './useGatewaySessionRefresh';
import { gatewaySessionGeneration } from './registrySessionIdentity';
import { serializedPersistedWorkspaceSelection } from './persistedWorkspaceSelection';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { useGatewayPersistedStartup } from './useGatewayPersistedStartup';
import { useGatewayCommands } from './useGatewayCommands';
import { GatewayModelCatalog } from './gatewayModelCatalog';
import { useGatewayAbort } from './useGatewayAbort';
import { useGatewayThreadRegistryMutation } from './useGatewayThreadRegistryMutation';
import { useGatewayWorkspaceUnmount } from './useGatewayWorkspaceUnmount';
import { useGatewayLifecycleSubscription } from './useGatewayLifecycleSubscription';

function persistWorkspaceSelection(sessionKey: string, projectID: string) {
  launchGuardedBackgroundTask(() => saveValue(SELECTED_SESSION_KEY, serializedPersistedWorkspaceSelection(sessionKey, projectID)));
}

export function useGatewayWorkspace({ restorePersisted = true }: { restorePersisted?: boolean } = {}) {
  const client = useMemo(() => new OpenClawClient(), []);
  const refreshBatch = useRef(new GatewayRefreshBatch()); const sceneSocket = useRef(new SceneSocketGrace());
  const livePublicationTimers = useRef(new LiveMessagePublicationTimers());
  const narrationRefreshTimers = useRef(new LiveMessagePublicationTimers());
  const pendingLiveMessages = useRef(new LiveMessagePublicationBuffer());
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectLadder = useRef(new GatewayReconnectLadder());
  const reconnectEnabled = useRef(false);
  const appActive = useRef(AppState.currentState === 'active');
  const suspendedByBackground = useRef(false);
  const scenePublicationAuthority = useRef(new HistoryPublicationAuthority(appActive.current));
  const profileRef = useRef<GatewayProfile | null>(null); const away = useRef(false);
  const connectionTask = useRef<Promise<void> | null>(null);
  const recoveryTasks = useRef(new SessionRunMonitorOwners());
  const finalAnswerRecoveryTasks = useRef(new SessionRunMonitorOwners());
  const pendingFinalAnswers = useRef(new PendingFinalAnswerRegistry());
  const silentTerminalRuns = useRef(new Set<string>());
  const runRegistry = useRef(new SessionRunRegistry());
  const registrySnapshot = useRef<Record<string, unknown> | null>(null);
  const registryRetryOwner = useRef(new ProjectRegistryRetryOwner());
  const starOverrides = useRef<StarOverrides>({});
  const activityLedger = useRef(new WorkspaceActivityLedger());
  const attentionLedger = useRef(new WorkspaceAttentionLedger());
  const selectedRef = useRef('');
  const selectedProjectIDRef = useRef('');
  const [profile, setProfile] = useState<GatewayProfile | null>(null);
  const [status, setStatus] = useState<GatewayStatus>('idle');
  const [detail, setDetail] = useState('offline');
  const [projects, setProjects] = useState<WorkspaceProject[]>(offlineProjects); const [projectsReady, setProjectsReady] = useState(false);
  const projectsRef = useRef(projects); projectsRef.current = projects;
  const historyFreshness = useRef(new CanonicalHistoryFreshness());
  historyFreshness.current.tokenFor = key => canonicalHistoryToken(client.sessionEventRevision(key), projectsRef.current.find(project => project.sessionKey === key), registrySnapshot.current);
  const [selectedKey, setSelectedKey] = useState(offlineProjects[0]?.sessionKey ?? '');
  const providerUsage = useProviderUsage(client, profile, status, scenePublicationAuthority, selectedKey);
  const hostHealth = useHostHealth(client, status, scenePublicationAuthority);
  const [commands, setCommands] = useState<GatewayCommand[]>([]); const [modelChoices, setModelChoices] = useState<ModelChoice[]>([]);
  const [modelCatalog] = useState(() => new GatewayModelCatalog(client, scenePublicationAuthority, setModelChoices));
  const modelCommandOwners = useMemo(() => ({ billingEndpoint: profile?.endpoint, catalog: modelCatalog }), [modelCatalog, profile?.endpoint]);
  const [sending, setSending] = useState(false); const chatStreams = useRef(new ChatStreamAccumulator()); useEffect(() => { if (status !== 'connected') chatStreams.current.clear(); }, [status]);
  const questionProjectionContext = useRef<() => WorkspaceMessage[]>(() => []);
  const retainedQuestionContext = useCallback(() => questionProjectionContext.current(), []);
  const observeApprovals = useCallback((key: string, rows: WorkspaceMessage[]) => { runRegistry.current.approvals.observe(key, rows); }, []);
  const { latestHistoryRecovery, historyLoading, subscribeLatestHistory, hasNewerHistory, messages: rawMessages, latestMessages: rawLatestMessages, messageSessionKey, updateSessionMessages, preparePromptSubmission, rejectPromptSubmission, sessionMessages, visibleSessionMessages, loadingOlder, canLoadOlder, historyProblem, configureArchive, resetHistory, ownsSession, loadHistory, loadOlderHistory, loadNewerHistory, retryHistory, restoreLatestHistory, refreshSharedNarration, suspendHistoryPublication, resumeHistoryPublication } = useGatewayHistory(client, selectedRef, setDetail, selectedKey, appActive.current, historyFreshness.current, observeApprovals, retainedQuestionContext);
  const messages = useStoppedRunNotices(rawMessages, runRegistry.current); const latestMessages = useStoppedRunNotices(rawLatestMessages, runRegistry.current);
  const { recordLocalInteraction, recordAttention, recordQuestionActivity } = useWorkspaceActivityRecording({ activityLedger, attentionLedger, selectedRef, setProjects });
  const messagesRef = useRef(messages); messagesRef.current = messages;
  const hasPublishedFinalForRun = useCallback((sessionKey: string, runId: string) => (messageSessionKey === sessionKey && hasRenderedAssistantFinalForRun(messagesRef.current, runId)) || hasRenderedAssistantFinalForRun(sessionMessages(sessionKey), runId), [messageSessionKey, sessionMessages]);
  const publishSelectedRun = useSelectedRunPublication(runRegistry, selectedRef, setSending, setProjects);
  useEffect(() => {
    let revision = runRegistry.current.approvals.revision;
    return subscribeLatestHistory(() => {
      const next = runRegistry.current.approvals.revision;
      if (next !== revision) { revision = next; publishSelectedRun(); }
    });
  }, [publishSelectedRun, subscribeLatestHistory]);
  const { asyncSubmit, asyncQuestions, queuedPrompts } = useGatewayConversationInputs(client, status, profile?.endpoint ?? '', scenePublicationAuthority, runRegistry, selectedKey, projects, messages, latestMessages, publishSelectedRun, { client, selectedSessionKey: messageSessionKey, projects, subscribe: subscribeLatestHistory, sessionMessages });
  questionProjectionContext.current = asyncQuestions.projectionContext;
  // Displayed rows: question counts, then a spawned ACP child's harness model once resolved.
  const questions = useGatewayQuestions(client, status, scenePublicationAuthority, messages, messageSessionKey, projects, recordQuestionActivity, asyncQuestions.pendingCounts, asyncQuestions.deliveryCounts);
  const displayedProjects = useAcpChildIdentities(client, status, scenePublicationAuthority, profile?.endpoint ?? '', selectedKey, questions.projects);
  const persistRuns = useCallback(() => { launchGuardedBackgroundTask(() => saveValue(ACTIVE_RUNS_KEY, JSON.stringify(runRegistry.current.snapshot()))); }, []);
  const persistPendingFinalAnswers = useCallback(() => { launchGuardedBackgroundTask(() => saveValue(PENDING_FINAL_ANSWERS_KEY, pendingFinalAnswers.current.serialized())); }, []);
  useTranscriptRunTruth({ messageSessionKey, visibleMessages: messages, runRegistry, sessionMessages, persistRuns, publishSelectedRun });
  const settleVisibleCompletion = useCallback((sessionKey: string, runId: string, awaitingFinal = false) => {
    if (!sessionKey || selectedRef.current !== sessionKey) return;
    const incomplete = runHasExpiredApproval(messagesRef.current, sessionKey, runId)
      && !hasRenderedAssistantFinalForRun(messagesRef.current, runId);
    if (incomplete) {
      runRegistry.current.markIncompleteRun(sessionKey, runId);
      persistRuns(); publishSelectedRun(sessionKey);
    }
    updateSessionMessages(sessionKey, current => reconcileVisibleRunCompletion(current, sessionKey, runId, {
      incomplete, awaitingFinal, ownsRun: runRegistry.current.ownsRun(sessionKey, runId), elapsedMs: runRegistry.current.elapsedMsFor(sessionKey, runId),
    }));
  }, [persistRuns, publishSelectedRun, updateSessionMessages]);
  const { startFinalAnswerRecovery, recoverPendingFinalAnswers } = useGatewayFinalAnswerRecovery({ client, selectedRef, runRegistry, pendingFinalAnswers, recoveryTasks: finalAnswerRecoveryTasks, hasPublishedFinalForRun, loadHistory, updateSessionMessages, persistPendingFinalAnswers, persistRuns, publishSelectedRun, setDetail, scenePublicationAuthority, projectsRef });
  const refreshRunTruth = useSelectedSessionRunTruth(client, runRegistry, persistRuns, publishSelectedRun, scenePublicationAuthority);
  const { loadSessions, retireSessionRefresh } = useGatewaySessionRefresh({ client, scenePublicationAuthority, runRegistry, attentionLedger, activityLedger, starOverrides, registrySnapshot, registryRetryOwner, appActive, suspendedByBackground, selectedRef, selectedProjectIDRef, projectsRef, setProjects, setProjectsReady, setSelectedKey, setDetail, recordLocalInteraction, persistRuns, persistWorkspaceSelection, publishSelectedRun, refreshRunTruth, configureArchive, resetHistory, ownsSession, loadHistory, visibleSessionMessages, updateSessionMessages });
  const loadCommands = useGatewayCommands(client, scenePublicationAuthority, setCommands, modelCatalog, setDetail);
  const loadPendingApprovals = useGatewayPendingApprovals({ client, scenePublicationAuthority, selectedRef, messagesRef, runRegistry, persistRuns, publishSelectedRun, updateSessionMessages, setDetail });
  const { startRunMonitor, recoverActiveRuns } = useGatewayRunMonitor({ client, selectedRef, runRegistry, recoveryTasks, pendingFinalAnswers, silentTerminalRuns, hasPublishedFinalForRun, loadHistory, updateSessionMessages, persistPendingFinalAnswers, persistRuns, publishSelectedRun, settleVisibleCompletion, startFinalAnswerRecovery, setDetail, scenePublicationAuthority });
  const establishConnection = useCallback(async (target: GatewayProfile) => {
    if (!scenePublicationAuthority.current.isActive) return;
    const activityRevision = scenePublicationAuthority.current.capture();
    profileRef.current = target;
    reconnectEnabled.current = true;
    if (connectionTask.current) return connectionTask.current;
    const task = (async () => {
      await client.connect(target);
      if (!scenePublicationAuthority.current.owns(activityRevision)) return;
      await loadSessions(true, '', false, true);
      if (!scenePublicationAuthority.current.owns(activityRevision)) return;
      await Promise.all([loadCommands(), loadPendingApprovals()]);
      if (!scenePublicationAuthority.current.owns(activityRevision)) return;
      recoverActiveRuns();
      recoverPendingFinalAnswers();
    })();
    connectionTask.current = task;
    try { await task; }
    finally { if (connectionTask.current === task) connectionTask.current = null; }
  }, [client, loadCommands, loadPendingApprovals, loadSessions, recoverActiveRuns, recoverPendingFinalAnswers]);
  // Probe and hydrate on resume. Refs stabilize this subscription.
  const hydrateQuestions = useRef(questions.hydrate); hydrateQuestions.current = questions.hydrate;
  const discoverQuestions = useRef(asyncQuestions.discover); discoverQuestions.current = asyncQuestions.discover;
  const resumeKeptConnection = useCallback(async () => {
    if (!scenePublicationAuthority.current.isActive) return;
    const activityRevision = scenePublicationAuthority.current.capture(); const connection = client.connectionRevision;
    try { await client.request('health', undefined, 5000); }
    catch {
      if (!scenePublicationAuthority.current.owns(activityRevision)) return;
      const outcome = resumeAfterFailedProbe(client, connection);
      if (outcome === 'stale') return;
      if (outcome === 'reconnect') {
        connectionTask.current = null; client.disconnect();
        const target = profileRef.current;
        if (target && reconnectEnabled.current) await establishConnection(target);
        return;
      }
    }
    if (!scenePublicationAuthority.current.owns(activityRevision)) return;
    await loadSessions(true, '', false, true);
    if (!scenePublicationAuthority.current.owns(activityRevision)) return;
    void loadCommands(); // Completion data never delays run recovery; loadCommands settles every read itself.
    await Promise.all([loadPendingApprovals(), hydrateQuestions.current()]); discoverQuestions.current();
    if (scenePublicationAuthority.current.owns(activityRevision)) { recoverActiveRuns(); recoverPendingFinalAnswers(); }
  }, [client, establishConnection, loadCommands, loadPendingApprovals, loadSessions, recoverActiveRuns, recoverPendingFinalAnswers]);

  const canPublishScene = useCallback(() => gatewayAllowsLivePublication(appActive.current, suspendedByBackground.current), []);
  const restartNotice = useRef(new GatewayRestartNotice(client));
  const showRestartNotice = useCallback(() => restartNotice.current.show(selectedRef.current, canPublishScene(), updateSessionMessages, setDetail), [canPublishScene, updateSessionMessages]);
  const resumePersistedWorkspace = useGatewayPersistedStartup({ enabled: restorePersisted, canPublish: canPublishScene, runRegistry, starOverrides, activityLedger, attentionLedger, pendingFinalAnswers, setProjects, selectedRef, selectedProjectIDRef, setSelectedKey, profileRef, reconnectEnabled, setProfile, setDetail, establishConnection });
  useEffect(() => {
    selectedRef.current = selectedKey; showRestartNotice();
  }, [selectedKey, showRestartNotice]);
  useGatewayLifecycleSubscription({ client, sceneSocket, restartNotice, chatStreams, appActive, suspendedByBackground, away, scenePublicationAuthority, reconnectTimer, reconnectLadder, reconnectEnabled, profileRef, connectionTask, registryRetryOwner, refreshBatch,
    livePublicationTimers, narrationRefreshTimers, pendingLiveMessages, runRegistry, recoveryTasks, pendingFinalAnswers, silentTerminalRuns, selectedRef, messagesRef, projectsRef, setStatus, setDetail, setProfile,
    loadHistory, sessionMessages, updateSessionMessages, refreshSharedNarration, suspendHistoryPublication, resumeHistoryPublication, loadSessions, retireSessionRefresh, startFinalAnswerRecovery, recordAttention,
    establishConnection, resumeKeptConnection, resumePersistedWorkspace, showRestartNotice, persistRuns, persistPendingFinalAnswers, publishSelectedRun, questionEvent: questions.event, noteTurnEnded: providerUsage.noteTurnEnded });
  useGatewayWorkspaceUnmount({ client, scenePublicationAuthority, reconnectEnabled, registryRetryOwner, refreshBatch, reconnectTimer, livePublicationTimers, narrationRefreshTimers, pendingLiveMessages, suspendHistoryPublication });
  const pair = useCallback(async (raw: string) => {
    const parsed = parseSetupCode(raw);
    if (!parsed) throw new Error('Use an OpenClaw setup code, WSS URL, or private-network WS address.');
    retireSessionRefresh(); questions.clear(); asyncQuestions.clear(); registryRetryOwner.current.suspend(); registrySnapshot.current = null; setProjectsReady(false); reconnectLadder.current.reset();
    profileRef.current = parsed; reconnectEnabled.current = true;
    setProfile(parsed);
    await reattachSharedPairing();
    await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(parsed), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
    setDetail('profile saved');
    return parsed;
  }, [retireSessionRefresh]);

  const connect = useCallback(async (override?: GatewayProfile) => {
    const target = override ?? profile;
    if (!target) throw new Error('Pair a gateway first.'); reconnectLadder.current.reset();
    await establishConnection(target);
  }, [establishConnection, profile]);

  const forget = useCallback(async () => {
    registryRetryOwner.current.suspend(); reconnectLadder.current.reset();
    reconnectEnabled.current = false; profileRef.current = null; runRegistry.current.clear(); persistRuns(); recoveryTasks.current.clear(); finalAnswerRecoveryTasks.current.clear(); pendingFinalAnswers.current.restore(null); persistPendingFinalAnswers();
    if (reconnectTimer.current) { clearTimeout(reconnectTimer.current); reconnectTimer.current = null; }
    client.disconnect(); restartNotice.current.forget(); questions.clear(); asyncQuestions.clear();
    await SecureStore.deleteItemAsync(PROFILE_KEY);
    await SecureStore.deleteItemAsync(LEGACY_LAB_PROFILE_KEY);
    await resetLocalDeviceIdentityIfSimulator();
    await detachSharedPairing();
    const offlineKey = offlineProjects[0]?.sessionKey ?? '';
    registrySnapshot.current = null; resetHistory(offlineProjects[0], null, startupMessages);
    const offlineProjectID = offlineProjects[0]?.id ?? ''; selectedRef.current = offlineKey; selectedProjectIDRef.current = offlineProjectID; setSelectedKey(offlineKey);
    persistWorkspaceSelection(offlineKey, offlineProjectID);
    setProfile(null); setProjectsReady(false); setProjects(offlineProjects); setStatus('idle'); setDetail('offline'); setSending(false);
  }, [client, persistPendingFinalAnswers, persistRuns, resetHistory]);
  const selectProject = useCallback((sessionKey: string) => {
    if (!scenePublicationAuthority.current.isActive) return;
    const activityRevision = scenePublicationAuthority.current.capture();
    const connectionRevision = client.connectionRevision;
    const shouldReset = shouldResetHistoryForSelection(selectedRef.current, sessionKey);
    livePublicationTimers.current.cancelAll(); flushBufferedLiveMessages(pendingLiveMessages.current, updateSessionMessages);
    narrationRefreshTimers.current.cancelAll();
    const readProject = projects.find((project) => project.sessionKey === sessionKey);
    const readGeneration = JSON.stringify(gatewaySessionGeneration(readProject, registrySnapshot.current));
    const ownsReadGeneration = () => readGeneration === JSON.stringify(gatewaySessionGeneration(projectsRef.current.find(project => project.sessionKey === sessionKey), registrySnapshot.current));
    const selectedProjectID = readProject?.id ?? ''; selectedRef.current = sessionKey; selectedProjectIDRef.current = selectedProjectID; setSelectedKey(sessionKey); publishSelectedRun(sessionKey);
    acknowledgeSelectedSessionRead(client, readProject, () => scenePublicationAuthority.current.owns(activityRevision) && client.connectionRevision === connectionRevision && selectedRef.current === sessionKey && ownsReadGeneration(), () => loadSessions(), () => setDetail('read acknowledgement failed; reopen thread to retry'));
    attentionLedger.current.clearUnread(sessionKey); launchGuardedBackgroundTask(() => saveValue(WORKSPACE_ATTENTION_KEY, attentionLedger.current.serialized()));
    setProjects((current) => current.map((project) => project.sessionKey === sessionKey && project.unread ? { ...project, unread: false } : project));
    const historyPresentation = shouldReset ? resetHistory(readProject, registrySnapshot.current) ?? 'reveal-current' : 'reveal-current';
    persistWorkspaceSelection(sessionKey, selectedProjectID);
    if (client.status === 'connected') {
      void refreshRunTruth(sessionKey, false, ownsReadGeneration).catch((error: unknown) => {
        if (scenePublicationAuthority.current.owns(activityRevision) && client.connectionRevision === connectionRevision && sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail(error instanceof Error ? error.message : 'run state refresh failed');
      });
      if (shouldReset) void (async () => {
        await loadHistory(sessionKey, historyPresentation, false, true);
        if (!scenePublicationAuthority.current.owns(activityRevision) || selectedRef.current !== sessionKey) return;
        await loadPendingApprovals(sessionKey);
        if (scenePublicationAuthority.current.owns(activityRevision) && selectedRef.current === sessionKey) recoverPendingFinalAnswers();
      })().catch((error: unknown) => {
        if (scenePublicationAuthority.current.owns(activityRevision) && client.connectionRevision === connectionRevision && sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail(error instanceof Error ? error.message : 'session subscription failed');
      });
    }
  }, [client, loadHistory, loadPendingApprovals, loadSessions, projects, publishSelectedRun, recoverPendingFinalAnswers, refreshRunTruth, resetHistory, updateSessionMessages]);
  const toggleStar = useGatewayStarToggle(projects, starOverrides, setProjects);

  const reconnect = useCallback(async () => { const target = profileRef.current; if (!target) throw new Error('No paired Gateway is saved.'); reconnectLadder.current.reset(); client.disconnect(); connectionTask.current = null; await establishConnection(target); }, [client, establishConnection]);

  const acceptThreadRegistryMutation = useGatewayThreadRegistryMutation({ projectsRef, registrySnapshot, selectedRef, selectedProjectIDRef, activityLedger, attentionLedger, starOverrides, runRegistry, setProjects, setProjectsReady, setSelectedKey, resetHistory, publishSelectedRun });

  const decideApproval = useGatewayApprovalDecision({ client, selectedRef, runRegistry, updateSessionMessages, loadPendingApprovals, persistRuns, publishSelectedRun, setDetail, scenePublicationAuthority });
  const submit = useGatewaySubmission({ client, status, commands, projects, messages, selectedRef, registrySnapshot, runRegistry, setDetail, updateSessionMessages, preparePromptSubmission, publishSelectedRun, persistRuns, loadHistory, loadPendingApprovals, decideApproval, loadSessions, acceptThreadRegistryMutation, startRunMonitor, reconnect, repair: forget, recordLocalInteraction, scenePublicationAuthority, queuedPrompts, rejectPromptSubmission, models: modelCommandOwners });

  asyncSubmit.current = submit; const abort = useGatewayAbort(client, selectedRef, runRegistry, scenePublicationAuthority, setDetail, publishSelectedRun);

  const fileLocations = useGatewayFileLocations(client); const recoverMessage = useGatewayMessageRecovery({ client, selectedRef, messagesRef, messageSessionKey, projectsRef, updateSessionMessages, setDetail, scenePublicationAuthority });
  const fileReads = useGatewayProjectFileReads(client);
  const refresh = useCallback(() => Promise.all([loadSessions(true, '', true), providerUsage.refresh()]).then(() => { discoverQuestions.current(); }), [loadSessions, providerUsage]);
  const resolveProjectImage = useGatewayProjectImage(client, projectsRef);
  return { latestHistoryRecovery, resolveProjectImage, historyLoading, queuedPrompts, asyncQuestions, questions: questions.ui, questionNotice: questions.notice, ...fileLocations, hasNewerHistory, resolveArtifact: client.resolveArtifact, ...fileReads, profile, status, detail, projects: displayedProjects, projectsReady, selectedKey, voiceClient: client, latestMessages, messages: questions.messages, messageSessionKey, commands, modelChoices, sending, loadingOlder, canLoadOlder, historyProblem, providerUsage: providerUsage.state, refreshProviderUsage: providerUsage.refresh, hostHealth, pair, connect, forget, selectProject, toggleStar, submit, abort, decideApproval, recoverMessage, loadOlderHistory, loadNewerHistory, retryHistory, restoreLatestHistory, refresh };
}

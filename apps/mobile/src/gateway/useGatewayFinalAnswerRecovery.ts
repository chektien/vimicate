import { useCallback, type SetStateAction } from 'react';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import type { OpenClawClient } from './OpenClawClient';
import { completedRunMessage, hasRenderedAssistantFinalForRun, reconcileOwnedPendingFinal, reconcileCompletedRunMessage } from './runCompletionMessage';
import type { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import type { SessionRunRegistry } from './sessionRunRegistry';
import { FINAL_ANSWER_RECOVERY_DELAYS_MS, FINAL_ANSWER_STEADY_RECOVERY_DELAYS_MS, SILENT_RUN_RECOVERY_DELAYS_MS, steadyFinalAnswerRecoveryDelayMs, type PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { sessionOwnsDetailPublication } from './sessionPublicationOwnership';
import { guardedBackgroundTaskDetail, launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { pollForFinalAnswer } from './finalAnswerRecoveryPolling';
import { PendingFinalTrails, withRecoveredFinal } from './pendingFinalTrail';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { LatestHistoryPresentation } from './latestHistoryLoading';
import type { LatestHistoryVouch } from './latestHistoryProof';
import { historyProofReaderFor } from './historyProof';
import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';
import { FinalRecoveryProofGate } from './finalRecoveryProofGate';

type FinalAnswerRecoveryDependencies = {
  client: OpenClawClient;
  selectedRef: { current: string };
  runRegistry: { current: SessionRunRegistry };
  pendingFinalAnswers: { current: PendingFinalAnswerRegistry };
  recoveryTasks: { current: SessionRunMonitorOwners };
  hasPublishedFinalForRun: (sessionKey: string, runId: string) => boolean;
  loadHistory: (sessionKey: string, presentation?: LatestHistoryPresentation, requireFreshSnapshot?: boolean, reuseUnchanged?: boolean, origin?: HistoryReadOrigin,
    vouch?: LatestHistoryVouch) => Promise<WorkspaceMessage[] | undefined>;
  updateSessionMessages: (sessionKey: string, action: SetStateAction<WorkspaceMessage[]>) => void;
  persistPendingFinalAnswers: () => void;
  persistRuns: () => void;
  publishSelectedRun: (sessionKey?: string) => void;
  setDetail: (detail: string) => void;
  scenePublicationAuthority: { current: HistoryPublicationAuthority };
  /** Projects by session: a found final's relative paths resolve against its project folder. */
  projectsRef?: { current: readonly WorkspaceProject[] } | undefined;
};

export function useGatewayFinalAnswerRecovery(dependencies: FinalAnswerRecoveryDependencies) {
  const { client, selectedRef, runRegistry, pendingFinalAnswers, recoveryTasks, hasPublishedFinalForRun, loadHistory, updateSessionMessages, persistPendingFinalAnswers, persistRuns, publishSelectedRun, setDetail, scenePublicationAuthority, projectsRef } = dependencies;
  const startFinalAnswerRecovery = useCallback((sessionKey: string, runId: string) => {
    if (!sessionKey || !runId || !scenePublicationAuthority.current.isActive || !pendingFinalAnswers.current.owns(sessionKey, runId)) return;
    const activityRevision = scenePublicationAuthority.current.capture();
    // Pending runs are independent durable facts, but all consume the same
    // session history. One session ticket owns one timer and request cadence;
    // new pending runs join it without multiplying it and restart its decay.
    const recoveryKey = sessionKey;
    const owner = recoveryTasks.current.claim(recoveryKey, sessionKey, scenePublicationAuthority.current.signal); if (!owner) return;
    const pendingRuns = () => pendingFinalAnswers.current.entries().filter(pending => pending.sessionKey === sessionKey);
    const ownsTask = () => scenePublicationAuthority.current.owns(activityRevision)
      && recoveryTasks.current.owns(recoveryKey, owner);
    launchGuardedBackgroundTask(async () => {
      try {
        const stillOwnsRecovery = () => client.status === 'connected'
          && ownsTask()
          && selectedRef.current === sessionKey
          && pendingRuns().length > 0;
        // An obligation that ends without an answer takes its stale notice with it.
        const endQuietly = (runId: string) => {
          pendingFinalAnswers.current.settle(sessionKey, runId); persistPendingFinalAnswers();
          updateSessionMessages(sessionKey, current => reconcileOwnedPendingFinal(current, sessionKey, runId, false));
          persistRuns(); publishSelectedRun(sessionKey);
        };
        const silentOnly = () => pendingRuns().some(pending => pending.silent) && pendingRuns().every(pending => pending.exhausted || pending.silent);
        let short = false; let joined = false; let steady = false; const looked = new Set<string>();
        const project = () => projectsRef?.current.find(entry => entry.sessionKey === sessionKey);
        const trails = new PendingFinalTrails(sessionKey, () => project()?.path ?? '');
        const proofs = new FinalRecoveryProofGate(historyProofReaderFor(client), sessionKey, () => project()?.sessionId, () => project()?.state === 'running');
        const poll = () => pollForFinalAnswer({
          // Obligations whose fast path already ran on an earlier launch check
          // once promptly, then join the steady cadence instead of repeating it.
          fastDelaysMs: short ? SILENT_RUN_RECOVERY_DELAYS_MS
            : pendingRuns().every(pending => pending.exhausted) ? FINAL_ANSWER_RECOVERY_DELAYS_MS.slice(0, 1) : FINAL_ANSWER_RECOVERY_DELAYS_MS,
          // The decay count lives in memory only, so a probe never writes SQLite.
          steadyDelayMs: () => steadyFinalAnswerRecoveryDelayMs(pendingFinalAnswers.current.steadyProbes(sessionKey)),
          steadySliceMs: FINAL_ANSWER_STEADY_RECOVERY_DELAYS_MS[0],
          onSteadyProbe: () => pendingFinalAnswers.current.noteSteadyProbe(sessionKey),
          wait: (milliseconds) => recoveryTasks.current.wait(recoveryKey, owner, milliseconds),
          shouldContinue: () => !joined && stillOwnsRecovery(),
          // An unresolved final may land without any event, so every poll reads the source.
          load: async () => {
            const asked = pendingRuns().filter(pending => pending.silent).map(pending => pending.runId);
            // An unchanged Gateway proof since a check that read all this one would (BUG-337) skips its reads.
            // A silent run must have had its own look before any check is skipped.
            const scope = FinalRecoveryProofGate.scope(steady, pendingRuns(), trails.placed()), lookedAll = asked.every(runId => looked.has(runId));
            const proof = await proofs.before(scope, lookedAll);
            if (!stillOwnsRecovery()) return undefined;
            if (lookedAll && proofs.unchanged(proof, scope)) return { latest: [], found: new Map<string, WorkspaceMessage>() };
            // A steady check reads each placed run's turn where it is, so a final pushed out of the newest
            // window is still found. The fast ladder, and silent or unplaced runs, read the newest window.
            const anchored = await trails.read(client, steady ? pendingRuns() : [], stillOwnsRecovery);
            if (!anchored) return undefined;
            // A found final also takes one newest-window read, which publishes it when it is still there.
            const readNewest = !steady || anchored.newest || anchored.found.size > 0;
            // Only a page requested for a run after it ended is a look at that run, so it cannot join an older request.
            // Recovery reads never act on a reveal the reader armed, so a mounted review stays mounted.
            // With a proof, the page must start after it (never join an older request), so the proof can vouch for it.
            // The latest owner reports whether its page was requested after the proof and read without a lookback problem.
            const vouch: LatestHistoryVouch = { proof };
            const page = !readNewest ? undefined : proof ? await loadHistory(sessionKey, 'keep-review', true, false, 'finalRecovery', vouch)
              : await loadHistory(sessionKey, 'keep-review', asked.length > 0, false, 'finalRecovery');
            proofs.settle(proof, scope, anchored.complete && (!readNewest || (page !== undefined && vouch.read === true)));
            if (page) {
              for (const runId of asked) looked.add(runId);
              for (const placed of trails.learn(page, pendingRuns())) {
                if (pendingFinalAnswers.current.notePrompt(sessionKey, placed.runId, placed.promptMessageId)) persistPendingFinalAnswers();
              }
            }
            return { latest: page ?? [], found: anchored.found };
          },
          isFinal: ({ latest, found }) => {
            for (const pending of pendingRuns()) {
              const pendingRunId = pending.runId;
              const final = found.get(pendingRunId);
              const settled = Boolean(final) || hasRenderedAssistantFinalForRun(latest, pendingRunId);
              if (!settled && !hasPublishedFinalForRun(sessionKey, pendingRunId)) {
                // A silent run the fast path never reached has now had its look.
                if (pending.silent && steady && looked.has(pendingRunId)) endQuietly(pendingRunId);
                continue;
              }
              pendingFinalAnswers.current.settle(sessionKey, pendingRunId); persistPendingFinalAnswers();
              // A final found outside the newest window joins the transcript at its own position.
              // Like any live update, it reaches only the latest tail while a review is mounted.
              if (final && !hasRenderedAssistantFinalForRun(latest, pendingRunId) && !latest.some(row => row.id === final.id)) {
                updateSessionMessages(sessionKey, current => withRecoveredFinal(current, final, sessionKey, pendingRunId));
              }
              // An older final cannot replace the session's newer lifecycle.
              if (runRegistry.current.ownsRun(sessionKey, pendingRunId)) runRegistry.current.observePhase(sessionKey, 'completed', pendingRunId);
              updateSessionMessages(sessionKey, current => reconcileCompletedRunMessage(current, completedRunMessage(sessionKey, pendingRunId, runRegistry.current.elapsedMsFor(sessionKey, pendingRunId))));
              persistRuns(); publishSelectedRun(sessionKey);
              if (sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail('delayed final answer recovered');
            }
            return pendingRuns().length === 0;
          },
          onFastPathExhausted: () => {
            if (!stillOwnsRecovery()) return;
            for (const entry of pendingRuns()) if (entry.silent && looked.has(entry.runId)) endQuietly(entry.runId);
            const pending = pendingRuns();
            // A run that joined a silent run's short look still gets its own full ladder.
            // So does a silent run whose short look returned no page.
            if (short && pending.some(entry => !entry.exhausted)) { joined = true; return; }
            steady = true;
            for (const entry of pending) if (!entry.silent) pendingFinalAnswers.current.markExhausted(sessionKey, entry.runId);
            persistPendingFinalAnswers();
            // Only the tracked run owns a pending notice. Quiet older facts
            // continue to be checked by this same session poll.
            const tracked = pending.find(entry => !entry.silent && runRegistry.current.ownsRun(sessionKey, entry.runId));
            if (!tracked) return;
            updateSessionMessages(sessionKey, (current) => reconcileOwnedPendingFinal(current, sessionKey, tracked.runId, runRegistry.current.ownsRun(sessionKey, tracked.runId)));
            persistRuns(); publishSelectedRun(sessionKey);
            if (sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail('final answer delayed; continuing source confirmation');
          },
          onLoadFailure: (error) => {
            if (stillOwnsRecovery() && sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail(guardedBackgroundTaskDetail(error, 'final answer history retry failed; continuing confirmation'));
          },
        });
        short = silentOnly();
        do { joined = false; await poll(); short = false; } while (joined && stillOwnsRecovery());
      } catch (error) {
        if (ownsTask() && sessionOwnsDetailPublication(sessionKey, selectedRef.current)) setDetail(guardedBackgroundTaskDetail(error, 'final answer recovery failed; run state retained'));
      } finally {
        recoveryTasks.current.release(recoveryKey, owner);
      }
    });
  }, [client, hasPublishedFinalForRun, loadHistory, pendingFinalAnswers, persistPendingFinalAnswers, persistRuns, projectsRef, publishSelectedRun, recoveryTasks, runRegistry, scenePublicationAuthority, selectedRef, setDetail, updateSessionMessages]);

  const recoverPendingFinalAnswers = useCallback(() => {
    const pending = pendingFinalAnswers.current.entries().find(entry => entry.sessionKey === selectedRef.current);
    if (pending) startFinalAnswerRecovery(pending.sessionKey, pending.runId);
  }, [pendingFinalAnswers, selectedRef, startFinalAnswerRecovery]);

  return { startFinalAnswerRecovery, recoverPendingFinalAnswers };
}

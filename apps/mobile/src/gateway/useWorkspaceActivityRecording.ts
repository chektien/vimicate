import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { saveValuePaced } from '../storage/pacedValues';
import type { WorkspaceActivityLedger } from '../workspace/workspaceActivityLedger';
import { acceptWorkspaceAttention, type WorkspaceAttentionLedger, type WorkspaceAttentionSignal } from '../workspace/workspaceAttention';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { WORKSPACE_ACTIVITY_KEY, WORKSPACE_ATTENTION_KEY } from './gatewayWorkspaceStorageKeys';
import type { QuestionActivity } from './useGatewayQuestions';

type ActivityRecordingInput = {
  activityLedger: MutableRefObject<WorkspaceActivityLedger>;
  attentionLedger: MutableRefObject<WorkspaceAttentionLedger>;
  selectedRef: MutableRefObject<string>;
  setProjects: Dispatch<SetStateAction<WorkspaceProject[]>>;
};

/** Records thread activity and attention in their ledgers, persists them and
 * stamps the affected project row's recency and unread state. */
export function useWorkspaceActivityRecording({ activityLedger, attentionLedger, selectedRef, setProjects }: ActivityRecordingInput) {
  const recordLocalInteraction = useCallback((sessionKey: string, timestamp = Date.now(), unread = false, source: 'activity' | 'compatibility' = 'activity') => {
    const activityAt = source === 'compatibility' ? activityLedger.current.recordCompatibility(sessionKey, timestamp) : activityLedger.current.record(sessionKey, timestamp); if (activityAt === undefined) return;
    setProjects((current) => current.map((project) => {
      if (project.sessionKey !== sessionKey) return project;
      const { updatedAt: _previousClock, ...stableProject } = project;
      return { ...stableProject, ...(activityAt ? { updatedAt: activityAt } : {}), ...(unread ? { unread: true } : {}) };
    }));
    saveValuePaced(WORKSPACE_ACTIVITY_KEY, () => activityLedger.current.serialized());
  }, [activityLedger, setProjects]);
  const recordAttention = useCallback((signal: WorkspaceAttentionSignal, options?: { recencyOnly?: boolean }) => {
    const acceptance = acceptWorkspaceAttention(attentionLedger.current, signal, selectedRef.current, options);
    if (!acceptance.accepted) return;
    recordLocalInteraction(signal.sessionKey, signal.occurredAt, acceptance.unread);
    saveValuePaced(WORKSPACE_ATTENTION_KEY, () => attentionLedger.current.serialized());
  }, [attentionLedger, recordLocalInteraction, selectedRef]);
  const recordThreadRead = useCallback((sessionKey: string) => {
    attentionLedger.current.clearUnread(sessionKey);
    saveValuePaced(WORKSPACE_ATTENTION_KEY, () => attentionLedger.current.serialized());
  }, [attentionLedger]);
  const recordQuestionActivity = useCallback<QuestionActivity>((record, phase) => recordAttention({
    sessionKey: record.sessionKey, identity: `question.${phase}\u0000${record.sessionKey}\u0000${record.id}\u0000${record.createdAtMs}`,
    occurredAt: phase === 'requested' ? record.createdAtMs : Date.now(),
  }, { recencyOnly: true }), [recordAttention]);
  return { recordLocalInteraction, recordAttention, recordThreadRead, recordQuestionActivity };
}

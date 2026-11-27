import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { colors, space, type } from '../theme/tokens';
import type { QueuedPromptState } from '../gateway/queuedPromptOwner';
import { useQueuedPromptActions } from './QueuedPromptContext';
import type { QueuedPromptView } from '../gateway/useGatewayQueuedPrompts';
const labels: Record<QueuedPromptState, string> = {
  preparing: 'Queue acceptance is not confirmed yet. Do not send another copy.', accepted: 'Message accepted. Checking whether it is queued or has started. Do not resend.',
  queued: 'Message saved in the queue. Runs automatically after the current task. No need to resend.', consumed: 'Message picked up by the assistant. Check the response below before sending again.',
  interrupted: 'Queued message interrupted. It will not retry automatically. Check this conversation before deciding whether to send it again.',
  cancelled: 'Queued message cancelled. It will not run. Send it again only if you still want it.',
  unknown: 'Queue delivery unconfirmed. Check status before sending again. No automatic resend will be attempted.',
};
// Server-only custody is observed, not owned, so it never promises a run or a retry.
function statusText(queued: QueuedPromptView) {
  if (!queued.readOnly) return labels[queued.state];
  if (queued.state === 'queued') return 'Message saved in the server queue. Waiting for the assistant to pick it up. Check status, and do not resend.';
  if (queued.state === 'unknown') return 'Message saved. Current queue status is unconfirmed. Reconnect or check status before sending another copy.';
  if (queued.state === 'released') return 'Message is no longer waiting in the server queue. Check the conversation below before sending it again.';
  return labels[queued.state];
}
export function TranscriptQueuedPrompt({ message }: { message: WorkspaceMessage }) {
  const actions = useQueuedPromptActions(); const queued = actions?.view(message);
  const pendingConfirmation = useRef<symbol | null>(null);
  const latest = useRef({ actions, message }); latest.current = { actions, message };
  useEffect(() => () => { pendingConfirmation.current = null; },
    [queued?.runId, queued?.predecessorRunId, queued?.sessionKey, queued?.sessionId, queued?.canRunNow]);
  // A live region is Android-only, so VoiceOver hears a changed outcome
  // through an announcement. The detail present at mount is not announced.
  const announcedDetail = useRef(queued?.detail);
  useEffect(() => {
    const detail = queued?.detail;
    if (detail && detail !== announcedDetail.current) AccessibilityInfo.announceForAccessibility(detail);
    announcedDetail.current = detail;
  }, [queued?.detail]);
  if (!actions || !queued) return null;
  const confirmStop = () => {
    if (!queued.canRunNow || pendingConfirmation.current) return;
    const token = Symbol('queued-stop'); pendingConfirmation.current = token;
    const dismiss = () => { if (pendingConfirmation.current === token) pendingConfirmation.current = null; };
    Alert.alert('Stop the current task?',
      'Your queued message will run next. The current task will be interrupted and will not resume automatically. A self-scheduling task may not schedule its next run.',
      [
        { text: 'Keep queued', style: 'cancel', isPreferred: true, onPress: dismiss },
        { text: 'Stop task & run next', style: 'destructive', onPress: () => {
          if (pendingConfirmation.current !== token) return;
          dismiss();
          const current = latest.current; const fresh = current.actions?.view(current.message);
          if (!fresh?.canRunNow || fresh.runId !== queued.runId || fresh.predecessorRunId !== queued.predecessorRunId
            || fresh.sessionKey !== queued.sessionKey || fresh.sessionId !== queued.sessionId) return;
          void current.actions?.runNow(queued.runId);
        } },
      ], { cancelable: true, onDismiss: dismiss });
  };
  return <View style={styles.root} accessibilityLabel="Queued message status">
    <Text accessibilityLiveRegion="polite" style={styles.status}>{statusText(queued)}</Text>
    {queued.canRunNow ? <Text style={styles.status}>The current task keeps running. Reply "interrupt" to stop it and run queued messages next.</Text> : null}
    {queued.detail ? <Text accessibilityLiveRegion="polite" style={styles.status}>{queued.detail}</Text> : null}
    {actions.storageError ? <Text accessibilityRole="alert" style={styles.status}>{actions.storageError}</Text> : null}
    <View style={styles.actions}>
      {queued.canCancel ? <Pressable accessibilityRole="button" accessibilityLabel="Cancel queued message" style={styles.button} onPress={() => { void actions.cancel(queued.runId); }}><Text style={styles.action}>Cancel</Text></Pressable> : null}
      {queued.canRunNow ? <Pressable accessibilityRole="button" accessibilityLabel="Stop current task and run queued message next" style={styles.button} onPress={confirmStop}><Text style={styles.action}>Stop task &amp; run next…</Text></Pressable> : null}
      {['preparing', 'accepted', 'unknown'].includes(queued.state) || queued.readOnly && queued.state === 'queued' ? <Pressable accessibilityRole="button" accessibilityLabel="Check queued message status" style={styles.button} onPress={() => { void actions.refresh(true); }}><Text style={styles.action}>Check status</Text></Pressable> : null}
    </View>
    {queued.busy ? <Text style={styles.status}>Checking queue…</Text> : null}
  </View>;
}
// Existing transcript palette/type/spacing. 44pt is the product's touch-target minimum.
const styles = StyleSheet.create({
  root: { gap: space.xs, paddingTop: space.xs },
  status: { color: colors.inkMuted, fontFamily: type.mono, fontSize: type.sizeSm, lineHeight: space.lg },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
  button: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  action: { color: colors.activeAccent, fontFamily: type.mono, fontSize: type.sizeSm, lineHeight: space.lg },
});

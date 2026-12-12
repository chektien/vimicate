import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { assistantAttachmentSnapshot } from './assistantAttachmentSnapshot';
import { cumulativeNarrationText, sameNarrationIdentity } from './narrationTextConvergence';
import { isPendingFinalFooter, isWitnessedRunEnd } from './runCompletionMessage';

/** Chat frames are cumulative. A delayed frame that is a shorter prefix of
 * the text already received takes nothing back. */
export function isStaleCumulativePrefix(received: string, incoming: string) {
  return received.length > incoming.length && received.startsWith(incoming);
}

/** Preserve monotonic cumulative assistant publication without text dedupe. */
export function convergedLiveMessage(previous: WorkspaceMessage, incoming: WorkspaceMessage) {
  if (previous.id !== incoming.id) return incoming;
  // A run's witnessed end, with or without a reason, is final. A late start,
  // fallback or other phase of the same run cannot reopen it, since run ids
  // are never reused.
  if (isWitnessedRunEnd(previous) && incoming.state === 'streaming'
    && previous.runId === incoming.runId && previous.sessionKey === incoming.sessionKey) return previous;
  if (previous.sessionKey === incoming.sessionKey && previous.approval?.id === incoming.approval?.id
    && previous.approval?.resolved && incoming.approval && !incoming.approval.resolved) return previous;
  if (previous.role !== 'assistant' || incoming.role !== 'assistant') {
    const converged = { ...previous, ...incoming, text: cumulativeNarrationText(incoming, previous) };
    if (previous.approval && incoming.approval && !incoming.runId && previous.runId) converged.runId = previous.runId;
    // A shared-narration hydration can win the race just before the original
    // untimestamped live item is flushed. Keep the host-recorded source time
    // and durable authority so the late frame cannot erase the coordinate that
    // interleaves it with optimistic steering prompts.
    if (previous.timestamp && (!incoming.timestamp || previous.source === 'history' && incoming.source === 'live'
      && sameNarrationIdentity(previous, incoming))) converged.timestamp = previous.timestamp;
    if (previous.source === 'history' && incoming.source === 'live') converged.source = 'history';
    // An end names its own generation or none. A sessionless end never takes
    // the generation of the start it replaces, since nothing proves they share it.
    // A sessionless repeat of an end already witnessed for this run, or of the
    // pending-final footer that carries that end's time, keeps the end's time
    // and generation, since run ids are never reused. The shared row id already
    // names the run. An abort on either frame still stands.
    if (isWitnessedRunEnd(incoming) && !incoming.transcriptSessionId) {
      const repeat = (isWitnessedRunEnd(previous) || isPendingFinalFooter(previous) && Boolean(previous.timestamp))
        && previous.sessionKey === incoming.sessionKey;
      if (!repeat) delete converged.transcriptSessionId;
      else if (previous.timestamp) converged.timestamp = previous.timestamp;
    }
    return converged;
  }
  const previousText = previous.text;
  const incomingText = incoming.text;
  const regressesCumulativePrefix = incoming.state === 'streaming' && isStaleCumulativePrefix(previousText, incomingText);
  const regressesRawEnvelope = regressesCumulativePrefix && previous.chatCumulativeText
    && incoming.chatCumulativeText && isStaleCumulativePrefix(previous.chatCumulativeText, incoming.chatCumulativeText);
  const text = regressesCumulativePrefix ? previousText : incomingText;
  // Gateway chat frames are cumulative snapshots, not attachment deltas. An
  // explicit media list therefore replaces the previous attempt instead of
  // accumulating obsolete ImageGen cards forever. Text-only streaming frames
  // may omit the field, so they retain the last explicit snapshot. A terminal
  // frame is authoritative even when it intentionally clears all media.
  const attachments = assistantAttachmentSnapshot(previous, incoming);
  const converged: WorkspaceMessage = {
    ...previous,
    ...incoming,
    text,
    ...(regressesRawEnvelope ? { chatCumulativeText: previous.chatCumulativeText } : {}),
    // Retain the first host time even when published text is a cropped tail.
    ...(previous.timestamp && incoming.text.includes(previous.text)
      ? { timestamp: previous.timestamp } : {}),
  };
  if (attachments.length) converged.attachments = attachments;
  else delete converged.attachments;
  return converged;
}

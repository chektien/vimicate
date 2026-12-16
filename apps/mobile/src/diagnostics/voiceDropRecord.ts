import { recordRuntimeEvent } from './runtimeEventLedger';
import type { VoiceUplinkCounts } from './voiceUplinkLedger';

/**
 * One line for a relay that was lost, failed or gave up, kept with the runtime events so it survives a restart
 * beside the foreground and background marks. Ends the user or a move caused are not drops. Fixed words and
 * numbers only: no message, text, session key or id.
 */
export function voiceDropDetail(call: VoiceUplinkCounts): string | null {
  const { outcome } = call;
  if (outcome === null) return null;
  const why = outcome.kind === 'failed' ? `failed:${outcome.category}` : outcome.kind === 'lost' ? `lost:${outcome.cause}`
    : outcome.kind === 'rejoin-failed' || outcome.kind === 'disconnected' || outcome.kind === 'gateway-closed' || outcome.kind === 'interrupted' ? outcome.kind : null;
  if (why === null) return null;
  const secs = (ms: number) => `${(ms / 1_000).toFixed(1)}s`;
  return `${why} in=${call.outcomePhase ?? 'unknown'}${call.rejoinAttempt ? ` rejoin=${call.rejoinAttempt}` : ''} after=${secs(call.outcomeAfterMs ?? 0)} unanswered=${call.unanswered} oldest=${secs(call.oldestUnansweredMs)}`
    + ` maxAck=${secs(call.maxAckMs)} maxGap=${secs(call.maxArrivalGapMs)} appStall=${secs(call.maxAppStallMs)}`;
}

/** The call ran out of rejoin attempts after its last relay. */
export const recordVoiceGaveUp = () => recordRuntimeEvent('voice', 'gave-up rejoining');

export function recordVoiceDrop(call: VoiceUplinkCounts) {
  const detail = voiceDropDetail(call);
  if (detail) recordRuntimeEvent('voice', detail);
}

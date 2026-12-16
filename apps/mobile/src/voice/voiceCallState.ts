import type { VoiceCaption } from './voiceCaption';
import { emptyCaption } from './voiceCaption';
import type { VoiceEndReason, VoicePhase } from './voiceCallMessages';

/** The Live Voice bar's whole state, as `VoiceCallOwner` publishes it. */
export type VoiceCallState = Readonly<{
  phase: VoicePhase;
  sessionKey: string | null;
  /** The owner-issued identity of the call this state describes, new for every call; 0 before any. */
  callId: number;
  threadLabel: string;
  /** Why the call ended or failed, in words the bar shows. */
  message: string;
  /** Why an ended call ended, for the bar's short cue; null for any other phase. */
  endReason: VoiceEndReason | null;
  permissionDenied: boolean;
  user: VoiceCaption;
  assistant: VoiceCaption;
  notice: string;
  audioRoute: string;
  /** What happens to spoken requests, from the Gateway's enforced route. */
  workLine: string;
  delegates: boolean;
  /** An earlier relay transition stayed unresolved, or the Gateway had no room; retiring the connection clears it. */
  reconnectSuggested: boolean;
  /** The call dropped and gave up, could not start behind one that did, or ended for silence: the bar offers to restart it in `sessionKey`. */
  restartOffered: boolean;
}>;

// Causes only: the footer adds what a tap does and the thread it starts in (`voiceStatusSegment`).
export const PREVIOUS_CALL_CLOSING = "The last Live Voice call hasn't finished closing on the Gateway.";
export const GATEWAY_FULL = "OpenClaw hasn't finished closing earlier Live Voice calls, so it has no room for a new one yet.";
/** Replaces either of the above once the unfinished call has settled, so restarting needs no reconnect. */
export const PREVIOUS_CALL_CLOSED = 'The last Live Voice call has finished closing.';
/** The route read got no answer, which says nothing about the thread or the plugin. */
export const ROUTE_UNANSWERED = 'OpenClaw is slow to answer. Try Live Voice again.';
/** OpenClaw answered the route read with a refusal, so trying again changes nothing. */
export const ROUTE_DENIED = "OpenClaw refused the voice check for this thread. This device may lack access, or the Gateway's Vimicate plugin may be missing or out of date.";
export const ACTIVE_VOICE_PHASES: readonly VoicePhase[] = ['requesting-permission', 'connecting', 'listening', 'thinking', 'replying', 'held', 'rejoining'];
export const INITIAL_VOICE_CALL: VoiceCallState = { phase: 'idle', sessionKey: null, callId: 0, threadLabel: '', message: '', endReason: null, permissionDenied: false,
  user: emptyCaption, assistant: emptyCaption, notice: '', audioRoute: '', workLine: '', delegates: false, reconnectSuggested: false, restartOffered: false };

export const isActiveVoicePhase = (phase: VoicePhase) => ACTIVE_VOICE_PHASES.includes(phase);
export const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message.trim() ? error.message.slice(0, 300) : fallback;

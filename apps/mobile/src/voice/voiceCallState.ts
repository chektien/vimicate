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
  /** An earlier relay transition stayed unresolved; only retiring the connection clears it. */
  reconnectSuggested: boolean;
}>;

export const PREVIOUS_CALL_CLOSING = "The previous Live Voice call hasn't finished closing on the Gateway. Reconnect to OpenClaw to clear it (text chat reconnects too), or try again later.";
export const GATEWAY_CLOSED_DRAINING = "OpenClaw ended the previous Live Voice call and can't confirm it has finished closing. Reconnect to OpenClaw to start another (text chat reconnects too).";
export const ACTIVE_VOICE_PHASES: readonly VoicePhase[] = ['requesting-permission', 'connecting', 'listening', 'thinking', 'replying', 'held', 'rejoining'];
export const INITIAL_VOICE_CALL: VoiceCallState = { phase: 'idle', sessionKey: null, callId: 0, threadLabel: '', message: '', endReason: null, permissionDenied: false,
  user: emptyCaption, assistant: emptyCaption, notice: '', audioRoute: '', workLine: '', delegates: false, reconnectSuggested: false };

export const isActiveVoicePhase = (phase: VoicePhase) => ACTIVE_VOICE_PHASES.includes(phase);
export const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message.trim() ? error.message.slice(0, 300) : fallback;

/** `rejoining` is a live call between relays after a transient loss; `held` is a live call paused while other audio has the session. */
export type VoicePhase = 'idle' | 'requesting-permission' | 'connecting' | 'listening' | 'thinking' | 'replying' | 'held' | 'rejoining' | 'ending' | 'ended' | 'failed';
/** `rejoin-failed` ends a call that lost its relay and used up its rejoin budget, `idle` one nobody spoke in (`VoiceIdleClock`). */
export type VoiceEndReason = 'user' | 'switched' | 'disconnected' | 'thread-removed' | 'interrupted' | 'gateway-closed' | 'rejoin-failed' | 'idle';
/** Ends that offer to start the call again, so the notice stays until it is tapped or replaced. */
export const endOffersRestart = (reason: VoiceEndReason) => reason === 'rejoin-failed' || reason === 'idle';
/** What took a live call's relay away; the call then rejoins on the same thread. */
export type VoiceLossCause = 'disconnected' | 'gateway-closed' | 'gateway-error' | 'append-failed';

/**
 * Which step failed, as a fixed word for `:diagnostics voice`. The words never
 * carry the failure's own message, which can hold Gateway or provider text.
 */
export type VoiceFailureCategory =
  | 'audio-unavailable' | 'mic-permission' | 'not-connected' | 'route-refused' | 'route-unanswered' | 'previous-call-closing'
  | 'create-failed' | 'no-capacity' | 'create-timeout' | 'relay-unusable' | 'closed-before-ready' | 'ready-timeout'
  | 'mic-start' | 'append-failed' | 'gateway-error' | 'engine-stopped' | 'playback-stalled';

/**
 * How a call ended, recorded once per call. `superseded` is a start that a
 * newer start replaced before it was live; the newer call has its own entry.
 * `lost` is a relay that went away while its call rejoins in a new relay.
 */
export type VoiceCallOutcome = { kind: VoiceEndReason | 'superseded' } | { kind: 'failed'; category: VoiceFailureCategory } | { kind: 'lost'; cause: VoiceLossCause };

const HANDED_OFF = 'Work it already handed off continues in the thread.';

export function voiceEndMessage(reason: VoiceEndReason): string {
  switch (reason) {
    case 'user': return `Call ended. ${HANDED_OFF}`;
    case 'switched': return `Call ended to start one in another thread. ${HANDED_OFF}`;
    case 'disconnected': return 'The connection to OpenClaw dropped, so the call ended. Start it again to continue.';
    case 'thread-removed': return 'Call ended because its thread is no longer available.';
    case 'interrupted': return `Call ended because other audio, such as a phone call, kept the microphone too long. ${HANDED_OFF}`;
    case 'gateway-closed': return 'OpenClaw ended the call.';
    case 'rejoin-failed': return `Live Voice lost its connection and could not rejoin, so the call ended. ${HANDED_OFF}`;
    case 'idle': return 'Live Voice ended after 15 minutes with no speech.';
  }
}

/** The ended chip's short cause, at most 7 characters, so the compact chip keeps it at its usual width up to about 1.9x text. */
export function voiceEndCue(reason: VoiceEndReason): string {
  switch (reason) {
    case 'user': return 'hung up';
    case 'switched': return 'moved';
    case 'disconnected': return 'dropped';
    case 'thread-removed': return 'removed';
    case 'interrupted': return 'cut off';
    case 'gateway-closed': return 'closed';
    case 'rejoin-failed': return 'lost';
    case 'idle': return 'quiet';
  }
}

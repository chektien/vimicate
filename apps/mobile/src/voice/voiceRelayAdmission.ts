import type { VoiceAudio } from '../../modules/vimicate-voice';
import { parseTalkRelaySession, talkCapacityRefused, talkCreateParams, talkOutcomeUnknown, talkRelayIdentity, type TalkTransport } from './talkTransport';
import type { VoiceCallLine } from './voiceCallLine';
import type { VoiceFailureCategory } from './voiceCallMessages';
import { errorText, GATEWAY_FULL, PREVIOUS_CALL_CLOSING, ROUTE_DENIED, ROUTE_UNANSWERED, type VoiceCallState } from './voiceCallState';
import { CREATE_TIMEOUT_MS, LATE_CREATE_WINDOW_MS, TIMED_OUT, type VoiceRelayControl } from './voiceRelayControl';
import type { VoiceRelaySession } from './voiceRelaySession';
import { voiceStartDecision } from './voiceRoute';

/** One relay of a call: `line` is the user's call it serves, which may outlive it and rejoin in another. */
export type VoiceCallRelay = { session: VoiceRelaySession; revision: number; intent: number; line: VoiceCallLine; admitting?: boolean };

/** What admission needs from the call owner; every step that ends the attempt goes back through it. */
export interface VoiceAdmissionHost {
  /** The relay still carries the newest intent and has not retired. */
  owns(call: VoiceCallRelay): boolean;
  /** Its connection is still the live one it was created on. */
  authorityHolds(call: VoiceCallRelay): boolean;
  /** A superseded start retires its own relay. */
  abandon(call: VoiceCallRelay): void;
  fail(call: VoiceCallRelay, category: VoiceFailureCategory, message: string, permissionDenied?: boolean, reconnectSuggested?: boolean): void;
  connectionLost(call: VoiceCallRelay): void;
  publish(patch: Partial<VoiceCallState>): void;
}

/**
 * Admits one relay of a call, first or rejoining, the same way: microphone permission, the connection,
 * the enforced route for the exact thread generation, admission past earlier relays' closes, then
 * `talk.session.create`. Each await is followed by an ownership check, so a superseded start abandons at
 * its next step and closes any relay it created. On success the relay is bound and waits for ready.
 */
export async function admitVoiceRelay(call: VoiceCallRelay, audio: VoiceAudio, transport: TalkTransport, relays: VoiceRelayControl, host: VoiceAdmissionHost) {
  const { sessionKey, expectedSessionId } = call.line;
  if (!audio.available) { host.fail(call, 'audio-unavailable', 'Live Voice needs a newer Vimicate build.'); return; }
  try {
    let permission = await audio.permission();
    if (permission === 'undetermined' && host.owns(call)) permission = await audio.requestPermission();
    if (!host.owns(call)) return host.abandon(call);
    if (permission !== 'granted') { host.fail(call, 'mic-permission', 'Microphone access is off for Vimicate. Turn it on in Settings to use Live Voice.', true); return; }
  } catch (error) { host.fail(call, 'mic-permission', errorText(error, 'Vimicate could not check microphone access.')); return; }
  if (!transport.connected()) { host.fail(call, 'not-connected', 'Connect to OpenClaw to start Live Voice.'); return; }
  if (!host.authorityHolds(call)) { host.connectionLost(call); return; }
  // A rejoin keeps showing it is rejoining.
  if (!call.line.live) host.publish({ phase: 'connecting' });
  const read = await relays.readRoute(sessionKey);
  if (!host.owns(call)) return host.abandon(call);
  // Not a refusal: a live call tries again within its rejoin budget.
  if (read.kind === 'unanswered') { host.fail(call, 'route-unanswered', ROUTE_UNANSWERED); return; }
  if (read.kind === 'denied') { host.fail(call, 'route-refused', ROUTE_DENIED); return; }
  const decision = voiceStartDecision(read, expectedSessionId);
  if (!decision.allowed) { host.fail(call, 'route-refused', decision.message); return; }
  host.publish({ workLine: decision.workLine, delegates: decision.delegates });
  call.admitting = true;
  await relays.prepareAdmission();
  call.admitting = false;
  if (!host.owns(call)) return host.abandon(call);
  // Decided from the guard as it is now, after the await: a close confirmed meanwhile admits, and a
  // failure is never published with a Reconnect it no longer needs. Only terminal evidence admits.
  if (!relays.transitions.admitsCreate()) { host.fail(call, 'previous-call-closing', PREVIOUS_CALL_CLOSING, false, true); return; }
  // Connection authority is rechecked immediately before the create leaves.
  if (!host.authorityHolds(call)) { host.connectionLost(call); return; }
  call.session.attach();
  const token = relays.transitions.beginCreate();
  const create = transport.requestOwned('talk.session.create', talkCreateParams(sessionKey), LATE_CREATE_WINDOW_MS, late => relays.lateCreate(late, call.revision, token));
  let payload: unknown;
  try {
    payload = await relays.deadline(create, CREATE_TIMEOUT_MS);
  } catch (error) {
    // No room yet: a live call tries again within its rejoin budget, and a fresh start offers the reconnect that makes room.
    if (talkCapacityRefused(error)) {
      relays.transitions.refuseCreate(token);
      host.fail(call, 'no-capacity', GATEWAY_FULL, false, true);
      return;
    }
    // An unknown outcome stays unresolved until a late answer or the connection retires.
    if (!talkOutcomeUnknown(error)) relays.transitions.settleCreate(token);
    host.fail(call, 'create-failed', errorText(error, 'OpenClaw could not start Live Voice.'));
    return;
  }
  if (payload === TIMED_OUT) {
    relays.followCreate(create, call.revision, token);
    host.fail(call, 'create-timeout', 'OpenClaw did not start Live Voice in time.');
    return;
  }
  const relaySessionId = talkRelayIdentity(payload);
  if (!host.owns(call)) {
    // Ended or superseded while the relay was created: close it, keeping any accepted work.
    if (relaySessionId && host.authorityHolds(call)) void relays.closeRelay(relaySessionId);
    if (relaySessionId) relays.transitions.acceptCreate(token);
    return host.abandon(call);
  }
  if (!host.authorityHolds(call)) { host.connectionLost(call); return; }
  // A success without a usable relay id may still have opened a relay nobody can close: it stays
  // unresolved until the connection retires.
  if (!relaySessionId) { host.fail(call, 'relay-unusable', 'OpenClaw did not start a voice relay.'); return; }
  relays.transitions.acceptCreate(token);
  // From here the call owns the relay; every way it ends closes it through the transitions.
  call.session.identify(relaySessionId);
  try { parseTalkRelaySession(payload); } catch (error) { host.fail(call, 'relay-unusable', errorText(error, 'OpenClaw started an unusable voice relay.')); return; }
  call.session.bind();
}

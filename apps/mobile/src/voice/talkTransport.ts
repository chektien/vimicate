import type { ConsultRunSignal } from '../gateway/consultRunSignal';
import type { LateResponse } from '../gateway/gatewayTalkChannel';
export type { ConsultRunSignal, LateResponse };

/**
 * The narrow Gateway port a Live Voice call uses: one authenticated operator
 * connection, its revision, its capabilities and `talk.event` frames, plus
 * the consult runs the call hands to its thread, read from ordinary run
 * frames after their normal dispatch.
 */
export interface TalkTransport {
  connectionRevision(): number;
  connected(): boolean;
  supportsCloseDisposition(): boolean;
  request<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<T>;
  /**
   * A relay create or close whose outcome stays owned past the RPC deadline:
   * when it is unknown then, a later answer (positive or a refusal) is handed
   * to `late` instead of being dropped, while the same socket lives.
   */
  requestOwned(method: OwnedTalkMethod, params: Record<string, unknown>, timeoutMs: number, late: (response: LateResponse) => void): Promise<unknown>;
  subscribeTalkEvents(listener: (payload: unknown) => void): () => void;
  /** Consult runs on `sessionKey` only, with an `end` recovered from the Gateway when a terminal frame was lost. */
  subscribeConsultRuns(sessionKey: string, listener: (signal: ConsultRunSignal) => void): () => void;
  /** Told when the connection's socket retires, whatever the UI is doing (it may be in the background). */
  subscribeConnectionRetired?(listener: () => void): () => void;
}

export type OwnedTalkMethod = 'talk.session.create' | 'talk.session.close';

export type TalkRelaySession = { relaySessionId: string; model: string | null };

const PCM16_24K = (audio: Record<string, unknown>) => audio.inputEncoding === 'pcm16' && audio.outputEncoding === 'pcm16'
  && audio.inputSampleRateHz === 24_000 && audio.outputSampleRateHz === 24_000;

/** The relay a `talk.session.create` result names, read before anything else so a bad result can still be closed. */
export function talkRelayIdentity(payload: unknown): string | null {
  const raw = payload !== null && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  return typeof raw.relaySessionId === 'string' && raw.relaySessionId.trim() && raw.relaySessionId.length <= 256 ? raw.relaySessionId : null;
}

/** Validates `talk.session.create`. The app only speaks 24 kHz PCM16 both ways. */
export function parseTalkRelaySession(payload: unknown): TalkRelaySession {
  const relaySessionId = talkRelayIdentity(payload);
  if (!relaySessionId) throw new Error('OpenClaw did not start a voice relay.');
  const raw = payload as Record<string, unknown>;
  const audio = raw.audio !== null && typeof raw.audio === 'object' ? raw.audio as Record<string, unknown> : {};
  if (!PCM16_24K(audio)) throw new Error('OpenClaw offered a voice audio format Vimicate does not support.');
  return { relaySessionId, model: typeof raw.model === 'string' && raw.model.length <= 128 ? raw.model : null };
}

export const TALK_CLOSE_DISPOSITION_CAPABILITY = 'talk-session-close-disposition';

export function talkCreateParams(sessionKey: string) {
  return { sessionKey, mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult' };
}

/** Detach keeps accepted agent work running so its answer lands in the thread. */
export function talkCloseParams(relaySessionId: string, detach: boolean) {
  return detach ? { sessionId: relaySessionId, disposition: 'detach' } : { sessionId: relaySessionId };
}

/**
 * Whether a failed request's outcome is unknown: it was written to the socket
 * and no answer came (deadline or lost transport). An explicit Gateway answer
 * (it carries a code) or a request that never left the app is definitive.
 */
export function talkOutcomeUnknown(error: unknown) {
  const failure = error as { reachedGateway?: unknown; gatewayCode?: unknown } | null;
  return error instanceof Error && failure?.reachedGateway === true && typeof failure.gatewayCode !== 'string';
}

/**
 * The Gateway's explicit refusal of a create for want of room: the connection (two relays) or the whole Gateway holds
 * all it may, draining relays included. OpenClaw 2026.12.11 checks this before it opens any provider session
 * (`assertTalkRelaySessionCapacity`), so a refused create left nothing to close and may be sent again.
 */
export const talkCapacityRefused = (error: unknown) => error instanceof Error && (error as Error & { gatewayDetailCode?: unknown }).gatewayDetailCode === 'TALK_SESSION_CAPACITY';

/**
 * The Gateway's explicit answer that a relay is no longer in its lookup: it is
 * closing or closed (OpenClaw 2026.11.11 removes it from lookup at the start of
 * its close), so it can stream no more audio, though it may still hold capacity
 * while it drains. Only the exact forms OpenClaw sends count; a longer message
 * that merely contains the phrase (a wrapped cause) does not.
 */
export function talkRelayAlreadyClosing(refusal: { code?: unknown; message?: unknown } | null | undefined) {
  return refusal?.code === 'UNAVAILABLE' && UNKNOWN_RELAY_MESSAGES.has(String(refusal.message));
}
const UNKNOWN_RELAY_MESSAGES = new Set(['Unknown Talk session', 'Error: Unknown Talk session']);

/** A timely refusal's code and message, as the client's request error carries them. */
export function talkRefusal(error: unknown) {
  const failure = error instanceof Error ? error as Error & { gatewayCode?: unknown } : null;
  return failure ? { code: failure.gatewayCode, message: failure.message } : null;
}

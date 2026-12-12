/**
 * Runtime validation of untrusted Gateway `talk.event` payloads. Every event
 * names its relay session; events for any other relay are never routed. Text
 * and audio are bounded so a malformed frame cannot grow app memory.
 *
 * `turnId` is the relay turn from the canonical `talkEvent`. GPT-Live runs
 * its consults on the Gateway's native sideband, so no tool call or result
 * reaches this client for them (live probes, OpenClaw 2026.11.11); a consult
 * is read from its run on the call's session instead (`consultRunSignal`).
 */
export type TalkEvent =
  | { type: 'ready' }
  | { type: 'audio'; turnId: string | null; audioBase64: string }
  | { type: 'audioDone'; turnId: string | null }
  | { type: 'clear'; turnId: string | null; cancelled: boolean }
  | { type: 'mark'; markName: string }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string; final: boolean; turnId: string | null }
  | { type: 'toolCall'; name: string; turnId: string | null }
  | { type: 'error'; message: string }
  | { type: 'close'; reason: string | null };

export type ScopedTalkEvent = { relaySessionId: string; event: TalkEvent };

const MAX_ID = 256;
const MAX_TEXT = 4_000;
// About 10 s of 24 kHz PCM16 per chunk, far above what the relay sends.
const MAX_AUDIO_BASE64 = 700_000;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const id = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_ID ? value : null;
const bounded = (value: unknown, limit = MAX_TEXT) => typeof value === 'string' ? value.slice(0, limit) : null;

/** The relay session an event belongs to and its typed content, or null when malformed. */
export function parseTalkEvent(payload: unknown): ScopedTalkEvent | null {
  const raw = record(payload);
  const relaySessionId = id(raw?.relaySessionId);
  if (!raw || !relaySessionId) return null;
  const canonical = record(raw.talkEvent);
  const turnId = id(canonical?.turnId);
  const event = ((): TalkEvent | null => {
    switch (raw.type) {
      case 'ready': return { type: 'ready' };
      case 'audio': {
        const audio = raw.audioBase64;
        return typeof audio === 'string' && audio.length > 0 && audio.length <= MAX_AUDIO_BASE64 && audio.length % 4 === 0 && BASE64.test(audio)
          ? { type: 'audio', turnId, audioBase64: audio } : null;
      }
      case 'audioDone': return { type: 'audioDone', turnId };
      case 'clear': return { type: 'clear', turnId, cancelled: canonical?.type === 'turn.cancelled' };
      case 'mark': { const markName = id(raw.markName); return markName ? { type: 'mark', markName } : null; }
      case 'transcript': {
        const text = bounded(raw.text);
        return (raw.role === 'user' || raw.role === 'assistant') && text !== null
          ? { type: 'transcript', role: raw.role, text, final: raw.final === true, turnId } : null;
      }
      case 'toolCall': { const name = id(raw.name); return name ? { type: 'toolCall', name, turnId } : null; }
      case 'error': return { type: 'error', message: bounded(raw.message, 300)?.trim() || 'Live Voice failed.' };
      case 'close': return { type: 'close', reason: bounded(raw.reason, 120) };
      default: return null;
    }
  })();
  return event ? { relaySessionId, event } : null;
}

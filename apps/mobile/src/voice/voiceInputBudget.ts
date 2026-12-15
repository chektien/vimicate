import { beginVoiceUplinkCall } from '../diagnostics/voiceUplinkLedger';

/**
 * Microphone append budget. At most 3 s of audio may be in flight to the
 * relay; frames past it are dropped with one "repeat the last part" notice
 * rather than ending the call. An append unanswered for 30 s, or refused,
 * means the relay is gone and ends the call. Each call's frames, drops and
 * confirmation times go to the uplink ledger for `:diagnostics voice`.
 */
export const MAX_IN_FLIGHT_AUDIO_MS = 3_000;
export const APPEND_LIVENESS_MS = 30_000;
const BYTES_PER_MS = 24_000 * 2 / 1000;

export type VoiceInputNotice = 'behind' | 'recovered';
type Uplink = ReturnType<typeof beginVoiceUplinkCall>;

export class VoiceInputBudget {
  private inFlightBytes = 0;
  private behind = false;
  private retired = false;
  /** Appends issued so far; each answer names its own number to `delivered`. */
  private sent = 0;
  private readonly uplink: Uplink;

  constructor(private readonly options: {
    append: (audioBase64: string, timestampMs: number) => Promise<unknown>;
    notice: (notice: VoiceInputNotice) => void;
    failed: (error: unknown) => void;
    /** The Gateway acknowledged append number `index`: captured audio got through. */
    delivered?: (index: number) => void;
    uplink?: Uplink;
  }) { this.uplink = options.uplink ?? beginVoiceUplinkCall(); }

  get pendingMs() { return Math.round(this.inFlightBytes / BYTES_PER_MS); }
  get issued() { return this.sent; }

  send(audioBase64: string, timestampMs: number) {
    if (this.retired) return;
    this.uplink.call.frame(timestampMs);
    const bytes = Math.floor(audioBase64.length * 3 / 4);
    if (this.inFlightBytes + bytes > MAX_IN_FLIGHT_AUDIO_MS * BYTES_PER_MS) {
      this.uplink.call.dropped(!this.behind);
      if (!this.behind) { this.behind = true; this.options.notice('behind'); }
      return;
    }
    this.inFlightBytes += bytes;
    const index = ++this.sent;
    const issuedAt = this.uplink.call.sent(this.pendingMs);
    // OpenAI rejects a later truncate whose audio_end_ms is fractional, which kills the session.
    this.options.append(audioBase64, Math.round(timestampMs)).then(() => {
      if (this.retired) return;
      this.uplink.call.acked(issuedAt);
      this.inFlightBytes -= bytes;
      if (this.behind) { this.behind = false; this.options.notice('recovered'); }
      this.options.delivered?.(index);
    }, error => {
      if (this.retired) return;
      this.retired = true;
      this.uplink.end();
      this.options.failed(error);
    });
  }

  /** Uplink evidence only: the engine started capturing, or rebuilt its graph. */
  captureStarted() { this.uplink.call.captureStarted(); }
  engineRestarted() { this.uplink.call.engineRestarted(); }

  retire() { this.retired = true; this.inFlightBytes = 0; this.uplink.end(); }
}

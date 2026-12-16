import type { VoiceCallOutcome, VoicePhase } from '../voice/voiceCallMessages';
import { sgtTimestamp } from './latestFatalDiagnostic';

/** The engine hands JavaScript one 40 ms microphone frame at a time. */
export const VOICE_FRAME_MS = 40;
/** No frame reaching JavaScript for longer than this is listed as an arrival gap. */
export const ARRIVAL_GAP_MS = 250;
/** An append whose answer the app saw later than this was held up on the way. */
export const SLOW_ACK_MS = 1_000;
/** Rows kept: each relay of a call is a row, so a call that rejoined shows its losses and attempts beside it. */
const CALL_LIMIT = 6;

export type VoiceUplinkCounts = {
  /** Wall clock, for the row's timestamp only. */
  startedAt: number; endedAt: number | null;
  /** Monotonic time from call start to the uplink's end, or to now while it runs. */
  elapsedMs: number;
  frames: number; sent: number; dropped: number; behind: number;
  acked: number; slowAcks: number; maxAckMs: number; maxInFlightMs: number;
  /** Appends with no answer when the outcome was recorded, and how long the oldest had waited; 0 until then. */
  unanswered: number; oldestUnansweredMs: number;
  /** The latest a one-second timer ran in this relay: how long JavaScript, or the whole app, was not running. */
  maxAppStallMs: number;
  arrivalGaps: number; maxArrivalGapMs: number; maxLagMs: number; lateNowMs: number;
  /** null until a frame arrives, and stays null (unknown) if a frame arrived before capture start was acknowledged. */
  restarts: number; firstFrameMs: number | null; sinceLastFrameMs: number;
  /** Consult run signals the call saw for its own thread, and the time it spent in each phase. */
  consultStarts: number; consultEnds: number; consultRecovered: number; listeningMs: number; thinkingMs: number; replyingMs: number;
  /** Watchdog resets of reply audio, and of the ready cue alone, that went unplayed past their length plus the stall window. */
  playbackResets: number; cueResets: number;
  /** How the call ended and the phase it was in then (null when that was unknown); null until recorded. */
  outcome: VoiceCallOutcome | null; outcomePhase: VoicePhase | null;
  /** Monotonic time from call start to the outcome, taken when it was recorded; null until then. */
  outcomeAfterMs: number | null;
  /** Which rejoin attempt of a live call this relay was (0 for a call's first relay), and whether the call gave up rejoining after it. */
  rejoinAttempt: number; rejoinGaveUp: boolean;
  /** The call ended for silence between relays, after this one had gone. */
  endedIdle: boolean;
  /** Holds for other audio (a call, Siri, an alarm) while this relay was the call's latest, and holds it resumed from. */
  holds: number; resumes: number;
  /** Reply audio cut short by a playback bound, cut-short replies after which the voice was heard again, and silence skipped to catch up. */
  replyOverflows: number; replyRecoveries: number; silenceSkippedMs: number;
  /** Ready cues queued for this relay (a replay after a retired cue counts again), ones heard, and ones retired unplayed. */
  cueQueued: number; cuePlayed: number; cueLost: number;
  /** What the end cue did when the call ended on this relay: null when the end needs none (a move, rejoin or superseded start). */
  endCue: VoiceEndCueResult | null;
};

/**
 * `played` on its completion, `timeout` when the bounded wait ran out, `cut` when a new call stopped it first, `lost` when an
 * interruption, rebuild or native stop dropped it, `skipped` with no engine to play it.
 */
export type VoiceEndCueResult = 'played' | 'timeout' | 'cut' | 'lost' | 'skipped';

/**
 * One call's microphone uplink, in counts and timings only. Frame timestamps
 * count delivered samples from the call's start, across engine rebuilds, so
 * `now - timestamp` is how far behind the app's clock a frame reached
 * JavaScript. Lag is the peak of that above the best value seen so far, and
 * late is where the last frame stood against the best. No cause is inferred: a busy JavaScript thread or
 * bridge, and audio the engine never delivered (a rebuild included), both
 * raise it, and only native capture timing could tell them apart. Rebuilds
 * are counted from the engine's restart notice. No audio, text, session key or
 * id is retained.
 */
export class VoiceUplinkCall {
  readonly counts: VoiceUplinkCounts;
  private lastArrival: number | null = null;
  private captureAt: number | null = null;
  private minOffset: number | null = null;
  private lastOffset = 0;
  private phase: { name: 'listening' | 'thinking' | 'replying'; since: number } | null = null;
  private readonly startedMono: number;
  /** Issue times of appends not answered yet, oldest first; the in-flight budget bounds them. */
  private waiting: number[] = [];

  constructor(private readonly monotonic: () => number, wall: number) {
    this.startedMono = monotonic();
    this.counts = { startedAt: wall, endedAt: null, elapsedMs: 0, frames: 0, sent: 0, dropped: 0, behind: 0, acked: 0, slowAcks: 0, maxAckMs: 0, maxInFlightMs: 0, unanswered: 0, oldestUnansweredMs: 0, maxAppStallMs: 0, arrivalGaps: 0, maxArrivalGapMs: 0, maxLagMs: 0, lateNowMs: 0, restarts: 0, firstFrameMs: null, sinceLastFrameMs: 0, consultStarts: 0, consultEnds: 0, consultRecovered: 0, listeningMs: 0, thinkingMs: 0, replyingMs: 0, playbackResets: 0, cueResets: 0, outcome: null, outcomePhase: null, outcomeAfterMs: null, rejoinAttempt: 0, rejoinGaveUp: false, endedIdle: false, holds: 0, resumes: 0, replyOverflows: 0, replyRecoveries: 0, silenceSkippedMs: 0, cueQueued: 0, cuePlayed: 0, cueLost: 0, endCue: null };
  }

  /**
   * How the call ended. The first outcome wins, and it is kept even when the uplink has already
   * stopped counting (a refused append ends the uplink before the call fails).
   */
  recordOutcome(outcome: VoiceCallOutcome, phase: VoicePhase | null) {
    if (this.counts.outcome !== null) return;
    this.counts.outcome = outcome.kind === 'failed' ? { kind: 'failed', category: outcome.category } : outcome.kind === 'lost' ? { kind: 'lost', cause: outcome.cause } : { kind: outcome.kind };
    this.counts.outcomePhase = phase;
    this.counts.outcomeAfterMs = this.monotonic() - this.startedMono;
    this.counts.unanswered = this.waiting.length;
    this.counts.oldestUnansweredMs = this.waiting.length ? this.monotonic() - this.waiting[0]! : 0;
    this.waiting = [];
  }

  /** A one-second timer ran this late. */
  appStalled(ms: number) { this.counts.maxAppStallMs = Math.max(this.counts.maxAppStallMs, ms); }

  /** The engine started capturing; idle time before the first frame counts from here. */
  captureStarted() { if (this.captureAt === null && this.counts.endedAt === null) this.captureAt = this.monotonic(); }

  /** The engine rebuilt its graph. Its sample count carries on, so any silence shows as lateness and gaps. */
  engineRestarted() { if (this.counts.endedAt === null) this.counts.restarts += 1; }

  /** A frame from the engine, before the budget decides. */
  frame(timestampMs: number) {
    const now = this.monotonic(); const counts = this.counts;
    counts.frames += 1;
    // A first frame before capture start was acknowledged leaves the time to it unknown (null).
    if (counts.frames === 1 && this.captureAt !== null) counts.firstFrameMs = now - this.captureAt;
    if (this.lastArrival !== null) {
      const gap = now - this.lastArrival;
      if (gap > ARRIVAL_GAP_MS) { counts.arrivalGaps += 1; counts.maxArrivalGapMs = Math.max(counts.maxArrivalGapMs, gap); }
    }
    const offset = now - timestampMs;
    if (this.minOffset === null || offset < this.minOffset) this.minOffset = offset;
    counts.maxLagMs = Math.max(counts.maxLagMs, offset - this.minOffset);
    this.lastOffset = offset; this.lastArrival = now;
  }

  /** A consult run signal for the call's own thread. */
  consult(kind: 'start' | 'end', recovered = false) {
    if (this.counts.endedAt !== null) return;
    if (kind === 'start') this.counts.consultStarts += 1; else if (recovered) this.counts.consultRecovered += 1; else this.counts.consultEnds += 1;
  }

  playbackReset() { if (this.counts.endedAt === null) this.counts.playbackResets += 1; }
  /** Call continuity marks. They describe the call around this relay, so they count after the uplink ended too. */
  rejoinAttempt(attempt: number) { this.counts.rejoinAttempt = attempt; }
  rejoinGaveUp() { this.counts.rejoinGaveUp = true; }
  endedIdle() { this.counts.endedIdle = true; }
  held() { this.counts.holds += 1; }
  /** After a hold the engine restarts its clock, so lag and gaps measure from the resumed capture, not across the hold. */
  resumed() { this.counts.resumes += 1; this.minOffset = null; this.lastArrival = null; }
  cueReset() { if (this.counts.endedAt === null) this.counts.cueResets += 1; }
  replyOverflow() { if (this.counts.endedAt === null) this.counts.replyOverflows += 1; }
  replyRecovered() { if (this.counts.endedAt === null) this.counts.replyRecoveries += 1; }
  silenceSkipped(ms: number) { if (this.counts.endedAt === null) this.counts.silenceSkippedMs += ms; }
  /** Cue facts describe the relay's playback, so like continuity marks they count whenever they happen. */
  readyCue(fact: 'queued' | 'played' | 'lost') { if (fact === 'queued') this.counts.cueQueued += 1; else if (fact === 'played') this.counts.cuePlayed += 1; else this.counts.cueLost += 1; }
  endCue(result: VoiceEndCueResult) { if (this.counts.endCue === null) this.counts.endCue = result; }

  /** The call's phase now; time is credited to the phase it leaves. */
  showPhase(name: 'listening' | 'thinking' | 'replying') {
    if (this.counts.endedAt !== null || this.phase?.name === name) return;
    this.closePhase(this.counts);
    this.phase = { name, since: this.monotonic() };
  }

  /** The append is being issued now. Returns its start time for `acked`. */
  sent(inFlightMs: number) {
    this.counts.sent += 1; this.counts.maxInFlightMs = Math.max(this.counts.maxInFlightMs, inFlightMs);
    const at = this.monotonic();
    if (this.counts.outcome === null) this.waiting.push(at);
    return at;
  }

  /** `episode` is true for the first drop since the budget last had room. */
  dropped(episode: boolean) { this.counts.dropped += 1; if (episode) this.counts.behind += 1; }

  /** Issue to answer as the app saw it, so it includes JavaScript scheduling as well as the socket. */
  acked(sentAt: number) {
    this.answered(sentAt);
    const ms = this.monotonic() - sentAt; const counts = this.counts;
    counts.acked += 1; counts.maxAckMs = Math.max(counts.maxAckMs, ms);
    if (ms > SLOW_ACK_MS) counts.slowAcks += 1;
  }

  /** An append is no longer waited for: answered, or given up on while the call goes on. */
  answered(sentAt: number) { const index = this.waiting.indexOf(sentAt); if (index >= 0) this.waiting.splice(index, 1); }

  end(wall: number) {
    if (this.counts.endedAt !== null) return;
    Object.assign(this.counts, this.live());
    this.closePhase(this.counts); this.phase = null;
    this.counts.endedAt = wall;
    this.counts.elapsedMs = this.monotonic() - this.startedMono;
  }

  /** A copy, with idle and late-now measured now while the call runs. */
  read(): VoiceUplinkCounts {
    if (this.counts.endedAt !== null) return { ...this.counts };
    const copy = { ...this.counts, ...this.live(), elapsedMs: this.monotonic() - this.startedMono };
    this.closePhase(copy, false);
    return copy;
  }

  /** Credits the shown phase's time so far to `into`; `restart` begins its next stretch now. */
  private closePhase(into: VoiceUplinkCounts, restart = true) {
    if (!this.phase) return;
    const now = this.monotonic();
    into[`${this.phase.name}Ms`] += now - this.phase.since;
    if (restart) this.phase.since = now;
  }

  private live() {
    const since = this.lastArrival ?? this.captureAt;
    return { sinceLastFrameMs: since === null ? 0 : this.monotonic() - since, lateNowMs: this.minOffset === null ? 0 : this.lastOffset - this.minOffset };
  }
}

/** Process-wide, the last few calls of this launch. */
export class VoiceUplinkLedger {
  private calls: VoiceUplinkCall[] = [];
  constructor(private readonly monotonic: () => number = () => globalThis.performance?.now?.() ?? Date.now(), private readonly wall: () => number = Date.now) {}

  begin() {
    const call = new VoiceUplinkCall(this.monotonic, this.wall());
    this.calls.push(call);
    if (this.calls.length > CALL_LIMIT) this.calls.shift();
    return { call, end: () => call.end(this.wall()) };
  }

  snapshot() { return { capturedAt: this.wall(), calls: this.calls.map(call => call.read()).reverse() }; }
}

const ledger = new VoiceUplinkLedger();
export const beginVoiceUplinkCall = () => ledger.begin();
export const voiceUplinkSnapshot = () => ledger.snapshot();

/** `end=` names how the call ended, `in=` its phase then and `after=` the time from call start; `unrecorded` marks an ended call with no outcome. */
function outcomeText(call: VoiceUplinkCounts) {
  if (call.outcome === null) return call.endedAt === null ? 'end=active' : 'end=unrecorded';
  const kind = call.outcome.kind === 'failed' ? `failed:${call.outcome.category}` : call.outcome.kind === 'lost' ? `lost:${call.outcome.cause}` : call.outcome.kind;
  const after = call.outcomeAfterMs === null ? 'unknown' : `${(call.outcomeAfterMs / 1_000).toFixed(1)} s`;
  return `end=${kind} in=${call.outcomePhase ?? 'unknown'} after=${after}`;
}

/** Only a relay that ended with appends unanswered, or whose JavaScript stopped running, gets this part. */
function stallText(call: VoiceUplinkCounts) {
  const parts = [call.unanswered ? `unanswered=${call.unanswered} oldest=${Math.round(call.oldestUnansweredMs)} ms` : '', call.maxAppStallMs > ARRIVAL_GAP_MS ? `appStall=${Math.round(call.maxAppStallMs)} ms` : ''].filter(Boolean);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

/** Only a relay whose reply audio was cut short or caught up gets this part. */
function replyAudioText(call: VoiceUplinkCounts) {
  if (!call.replyOverflows && !call.silenceSkippedMs) return '';
  return ` | overflows=${call.replyOverflows} recovered=${call.replyRecoveries} skipped=${(call.silenceSkippedMs / 1_000).toFixed(1)} s`;
}

/** Only a relay that queued a cue or ended a call gets this part. */
function cueText(call: VoiceUplinkCounts) {
  const parts = [call.cueQueued || call.cueLost ? `ready=${call.cuePlayed}/${call.cueQueued} lost=${call.cueLost}` : '', call.endCue ? `end=${call.endCue}` : ''].filter(Boolean);
  return parts.length ? ` | cues ${parts.join(' ')}` : '';
}

/** Only a relay with continuity events gets this part, so ordinary rows read as before. */
function continuityText(call: VoiceUplinkCounts) {
  const parts = [call.rejoinAttempt ? `rejoin=${call.rejoinAttempt}` : '', call.rejoinGaveUp ? 'gave-up' : '', call.endedIdle ? 'idle-ended' : '', call.holds || call.resumes ? `holds=${call.holds} resumed=${call.resumes}` : ''].filter(Boolean);
  return parts.length ? ` | ${parts.join(' ')}` : '';
}

export function voiceUplinkText(snapshot: { capturedAt: number; calls: VoiceUplinkCounts[] }) {
  const header = `Live Voice uplink, last ${CALL_LIMIT} relays of this launch, newest first`;
  const scope = `Frames are ${VOICE_FRAME_MS} ms and their timestamps count delivered samples. lag is the most a frame reached JavaScript behind its audio time, above the best seen so far, and late is where the last frame stood against the best. No cause is inferred: a busy JavaScript thread or bridge and audio the engine never delivered both raise them. A gap is no frame for over ${ARRIVAL_GAP_MS} ms, first is capture start to the first frame (unknown if a frame came before the start was acknowledged), and idle is the time since the last frame (or since capture start). restarts counts engine rebuilds. consults are the start, end and recovered-end signals seen for the call's own thread, and the phase times are how long the call spent in each phase, whether or not the footer showed it. resets count reply audio the watchdog cleared after it went unconfirmed past its length plus 3 s (watchdog resets, not proof nothing played); cueResets the same for the ready cue alone. dropped frames hit the 3 s in-flight budget. ack is issue to answer as the app saw it, including JavaScript scheduling, and slow is over ${SLOW_ACK_MS / 1_000} s. unanswered counts appends with no answer when the relay ended and oldest how long the first of them had waited; appStall is the latest a one-second timer ran, so a long one means JavaScript or the whole app was not running and none means the app ran while answers were missing. end is how the call ended: a reason (user, switched, disconnected, thread-removed, interrupted, gateway-closed, idle for 15 minutes with no speech, or superseded for a start replaced before it was live) or failed with the step that failed, never its message; in is the phase it was in then and after the time from call start to that outcome, on the monotonic clock; the call's length is that same time once there is an outcome, else the time to now or to the uplink's end (the timestamp alone is wall time); unrecorded is an ended call with no recorded outcome. Each relay is a row: lost:<cause> (disconnected, gateway-closed, gateway-error, append-failed) is a live call's relay that went away while the call rejoins, rejoin=N marks the Nth rejoin attempt's relay, rejoin-failed ends a call that used up its attempts and gave-up marks the relay after which it did. idle-ended marks the last relay of a call that ended for silence between relays. holds counts holds for other audio (a phone call, Siri, an alarm) and resumed those the call came back from. overflows counts replies cut short because queued reply audio reached its bound, recovered those after which the voice was heard again (a pause, clear, response end or new turn, then audible audio), and skipped the silence dropped while playback was behind the live stream. cues ready=P/Q counts ready cues heard of those queued (one per readiness, replayed when a clear, overflow, turn change or rebuild retired it unplayed) and lost those retired unplayed; end= is the end cue on the relay that ended the call: played, timeout (not confirmed within its bound, the microphone released anyway), cut (a new call started first), lost (an interruption, rebuild or native stop dropped it) or skipped (no engine to play it). No audio, text or id is recorded.`;
  const ms = (value: number) => `${Math.round(value)} ms`;
  const secs = (value: number) => `${(value / 1_000).toFixed(1)} s`;
  const rows = snapshot.calls.map(call => {
    // Once an outcome exists the length is the call's, to that outcome, not to the uplink's later teardown.
    const seconds = Math.round((call.outcomeAfterMs ?? call.elapsedMs) / 1_000);
    return `${sgtTimestamp(call.startedAt)} ${seconds} s${call.endedAt === null ? ' (active)' : ''} | ${outcomeText(call)} | frames=${call.frames} sent=${call.sent} dropped=${call.dropped} behind=${call.behind}`
      + ` | lag=${ms(call.maxLagMs)} late=${ms(call.lateNowMs)} gaps=${call.arrivalGaps} maxGap=${ms(call.maxArrivalGapMs)} first=${call.firstFrameMs !== null ? ms(call.firstFrameMs) : call.frames ? 'unknown' : 'none'} idle=${ms(call.sinceLastFrameMs)}${call.restarts ? ` restarts=${call.restarts}` : ''}`
      + ` | consults start=${call.consultStarts} end=${call.consultEnds} recovered=${call.consultRecovered} | listening=${secs(call.listeningMs)} thinking=${secs(call.thinkingMs)} replying=${secs(call.replyingMs)} | resets=${call.playbackResets} cueResets=${call.cueResets}`
      + ` | acks=${call.acked} slow=${call.slowAcks} maxAck=${ms(call.maxAckMs)} maxInFlight=${ms(call.maxInFlightMs)}`
      + stallText(call)
      + replyAudioText(call)
      + continuityText(call)
      + cueText(call);
  });
  return [header, scope, ...(rows.length ? rows : ['(no Live Voice call in this launch)'])].join('\n');
}

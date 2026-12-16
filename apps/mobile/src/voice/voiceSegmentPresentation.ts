import type { VoiceCallState } from './voiceCallOwner';
import { voiceEndCue } from './voiceCallMessages';

export const VOICE_BUSY_NOTE = 'This thread is busy with another run, so spoken requests wait until it finishes.';
export type VoiceSegmentAction = 'details' | 'show' | 'settings' | 'restart' | 'dismiss';
/**
 * `thread`, `status` and `message` render as separately truncated parts, so a
 * long thread name can never hide the status or its action cue. An empty
 * `compactStatus` drops the status from the collapsed compact chip. `confirm` is
 * the cue shown once a failure has been expanded to its full reason.
 * `elsewhere` marks an active call bound to a thread other than the visible one.
 * `minBudget` is the least width the collapsed chip may take, so its status stays whole at large text.
 */
export type VoiceSegment = { thread: string; status: string; compactStatus?: string; minBudget?: number; message: string; tone: 'live' | 'warning' | 'muted'; label: string; hint: string; action: VoiceSegmentAction; details: string; confirm?: string; elsewhere?: true };

/** The collapsed compact chip for a call elsewhere may grow to this width, past the same-thread budget, to name the thread. */
export const ELSEWHERE_COMPACT_BUDGET = 150;
export const ELSEWHERE_CHIP_PADDING = 6;
// The footer is 10 pt Menlo, whose advance is 0.602 em. Its text follows the system text size (no pane scale applies).
const FOOTER_CHAR_PT = 6.02;
/** Points the footer needs to show `text` whole at `fontScale`, with one character of slack for the glyph's fallback font. */
export const footerTextWidth = (text: string, fontScale = 1) => Math.ceil((text.length + 1) * FOOTER_CHAR_PT * fontScale);

/** The collapsed footer's usual widths; a status that must stay whole may widen the chip past them. */
export const FOOTER_BUDGET = 230, COMPACT_FOOTER_BUDGET = 116;
/** The first of `cues`, longest first, that fits `budget` after `prefix` at this text size, else the last. */
const fittingCue = (cues: readonly string[], prefix: string, budget: number, fontScale: number) => cues.find(cue => footerTextWidth(prefix + cue, fontScale) <= budget) ?? cues.at(-1)!;

/** Whether `≋ thread · status` fits the compact chip at `fontScale`; when it does not, the phase gives way so the name stays. */
export const elsewhereCompactFits = (thread: string, status: string, fontScale = 1) =>
  `≋ ${thread} · ${status}`.length * FOOTER_CHAR_PT * fontScale <= ELSEWHERE_COMPACT_BUDGET - 2 * ELSEWHERE_CHIP_PADDING;

const PHASE: Partial<Record<VoiceCallState['phase'], string>> = {
  'requesting-permission': 'mic permission', connecting: 'connecting', listening: 'listening', thinking: 'thinking', replying: 'replying', held: 'on hold', rejoining: 'rejoining', ending: 'ending',
};
/** VoiceOver hears who is talking in full; the collapsed footer stays one word. Phase changes are not announced. */
const SPOKEN: Partial<Record<VoiceCallState['phase'], string>> = {
  'requesting-permission': 'asking for microphone access', listening: 'listening to you', replying: 'assistant replying',
  held: 'on hold while other audio plays', rejoining: 'rejoining after a dropped connection',
};

/**
 * The footer's Live Voice segment. There is no call panel: what was said appears
 * in the transcript and the composer's slot is the hang-up, so this segment owns
 * the call's status and recovery. It always names the call's thread, so it stays
 * meaningful after switching threads. An active call's tap expands its route
 * details. A failure's first tap reveals its full reason and its second acts
 * and clears, so nothing is cleared unread; an ended notice clears on one tap.
 * A dropped call that gave up, or one that ended for silence, says it restarts Live Voice, so one tap does that;
 * `restarting` is that restart waiting for its reconnect, when a tap does nothing.
 *
 * `elsewhere` is the live call thread's short, thread-first name when the
 * visible thread is another one, else null. An active call then reads as
 * elsewhere, named for its own thread, and its tap goes to that thread.
 * Ended and failed notices act the same in every thread. `fontScale` is the
 * system text size, which the compact chip's fit accounts for.
 */
export function voiceStatusSegment(state: Pick<VoiceCallState, 'phase' | 'threadLabel' | 'message' | 'notice' | 'workLine' | 'delegates' | 'reconnectSuggested' | 'restartOffered' | 'permissionDenied'> & { audioRoute?: string; endReason?: VoiceCallState['endReason'] }, busy = false, compact = false, elsewhere: string | null = null, fontScale = 1, restarting = false): VoiceSegment | null {
  const thread = state.threadLabel || 'thread';
  if (state.phase === 'idle') return null;
  if (state.restartOffered && (state.phase === 'ended' || state.phase === 'failed')) {
    const reconnects = state.reconnectSuggested;
    const status = restarting ? 'reconnecting' : fittingCue(reconnects ? ['restart voice, reconnect chat', 'restart voice'] : ['tap to restart voice', 'restart voice'], '≋ … · ', FOOTER_BUDGET, fontScale);
    const compactStatus = restarting ? 'reconnecting' : fittingCue(['restart voice', 'restart'], '≋ ', COMPACT_FOOTER_BUDGET, fontScale);
    const tap = `Tap to start Live Voice in ${thread}.`;
    // The end of a long message is clipped, so what else a tap does comes first.
    const message = restarting ? '' : reconnects ? `Text chat reconnects too. ${tap} ${state.message}` : `${state.message} ${tap}`;
    return { thread, status, compactStatus, minBudget: footerTextWidth(compact ? `≋ ${compactStatus}` : `≋ … · ${status}`, fontScale), message, tone: 'warning',
      label: `Live Voice in ${thread}. ${message || 'Reconnecting to OpenClaw.'}`, hint: restarting ? 'Live Voice starts once OpenClaw is back' : 'Start Live Voice', action: 'restart', details: message };
  }
  if (state.phase === 'ended') {
    // The cause stays on screen: its short cue is the status, so the compact chip keeps it once the reason text gives way.
    // At large text the chip widens to keep that status whole; the thread (at its least) and the reason give way first.
    const message = state.message || 'Live Voice ended.';
    const cue = state.endReason ? voiceEndCue(state.endReason) : '';
    const status = cue ? `ended · ${cue}` : 'ended';
    const minBudget = footerTextWidth(compact ? `≋ ${cue || status}` : `≋ … · ${status}`, fontScale);
    return { thread, status, ...(cue ? { compactStatus: cue } : {}), minBudget, message, tone: 'muted', label: `Live Voice in ${thread}. ${message}`, hint: 'Dismiss', action: 'dismiss', details: message };
  }
  if (state.phase === 'failed') {
    const message = state.message || 'Live Voice stopped.';
    const action: VoiceSegmentAction = state.permissionDenied ? 'settings' : 'dismiss';
    const verb = action === 'settings' ? 'for Settings' : 'to dismiss';
    const hint = action === 'settings' ? "Open Vimicate's settings to allow the microphone, and clear this notice" : 'Dismiss this notice';
    return { thread, status: `tap ${verb}`, message, tone: 'warning', label: `Live Voice in ${thread}. ${message}`, hint, action, details: message, confirm: `tap again ${verb}` };
  }
  const route = state.workLine || 'Checking where voice work runs.';
  // A talk-only route runs nothing, so it must not promise queued work.
  const waiting = busy && state.delegates;
  const talkOnly = !state.delegates && Boolean(state.workLine);
  // Collapsed cues stay short; the full explanation lives in the expanded details.
  // The collapsed compact footer paints only the flag that matters, or else the phase.
  // Expanded details and the accessibility label keep both.
  const flag = talkOnly ? 'talk only' : waiting ? compact ? 'busy' : 'thread busy' : '';
  const phase = PHASE[state.phase] ?? state.phase;
  const status = [phase, flag].filter(Boolean).join(' · ');
  const spoken = [SPOKEN[state.phase] ?? phase, flag].filter(Boolean).join(', ');
  const compactStatus = compact ? flag || phase : undefined;
  // The audio route carries the capture format, so a device report shows what the microphone delivered.
  const details = [route, state.audioRoute ? `Audio ${state.audioRoute}.` : '', waiting ? VOICE_BUSY_NOTE : '', state.notice].filter(Boolean).join(' ');
  const tone = talkOnly ? 'warning' : 'live';
  // An ending call is already leaving; only a live one offers the jump.
  if (elsewhere !== null && state.phase !== 'ending') {
    const chipStatus = compactStatus !== undefined && !elsewhereCompactFits(elsewhere, compactStatus, fontScale) ? '' : compactStatus;
    return { thread: elsewhere, status, ...(chipStatus !== undefined ? { compactStatus: chipStatus } : {}), message: state.notice, tone, elsewhere: true,
      label: `Live Voice call in another thread, ${elsewhere}, ${spoken}${state.notice ? `, ${state.notice}` : ''}`, hint: "Go to the call's thread", action: 'show', details };
  }
  return { thread, status, ...(compactStatus ? { compactStatus } : {}), message: state.notice, tone, label: `Live Voice in ${thread}, ${spoken}${state.notice ? `, ${state.notice}` : ''}`,
    hint: 'Show or hide where voice work runs', action: 'details', details };
}

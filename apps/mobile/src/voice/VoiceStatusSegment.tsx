import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Linking, Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { colors, type } from '../theme/tokens';
import type { VoiceCallOwner } from './voiceCallOwner';
import { COMPACT_FOOTER_BUDGET as COMPACT_BUDGET, ELSEWHERE_CHIP_PADDING, ELSEWHERE_COMPACT_BUDGET, FOOTER_BUDGET as BUDGET, voiceStatusSegment } from './voiceSegmentPresentation';

/**
 * Footer segment for the Live Voice call. Only this component follows live call
 * state, so captions and phase changes never re-render the shell. The pressable
 * is keyed to the call and the action it shows, not the phase, which changes
 * several times per exchange; so a touch begun on one notice cannot finish on
 * another call's, and expanded details belong to that notice. The ended-notice
 * expiry and failure announcements live in the shell, keyed to the call, so
 * they do not restart when the footer remounts.
 *
 * `elsewhere` is the call thread's short name while another thread is visible.
 * The segment then reads as a filled chip, like the mode pill, and its tap
 * goes to the call's thread through `onShowCall`; details stay reachable as an
 * accessibility action. A restart goes to `onRestart` with the call's own thread,
 * whichever thread is visible. Its notice stays until the new call replaces it, so
 * a restart that fails can be tapped again; `restarting` is one still reconnecting.
 */
export function VoiceStatusSegment({ owner, busy, compact = false, elsewhere = null, restarting = false, onRestart, onShowCall }: { owner: VoiceCallOwner; busy: boolean; compact?: boolean; elsewhere?: string | null; restarting?: boolean; onRestart: (sessionKey: string) => void; onShowCall: (sessionKey: string) => void }) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // A release can reach a handler rendered before the visible thread changed, so it rereads the latest facts.
  // Footer text follows the system text size, so the compact chip's fit does too.
  const { fontScale, width } = useWindowDimensions();
  // A wide footer (iPad) has room to name the thread in full and still keep quota and host load in view.
  const wide = !compact && width >= WIDE_FOOTER_MIN_WIDTH;
  const latest = useRef({ elsewhere, busy, compact, fontScale });
  useLayoutEffect(() => { latest.current = { elsewhere, busy, compact, fontScale }; });
  const segment = voiceStatusSegment(state, busy, compact, elsewhere, fontScale, restarting);
  if (!segment) return null;
  const key = `${state.callId}:${segment.action}`;
  // Route details stay open for the whole call; a failure's reveal belongs to that failure.
  const detailsKey = `${state.callId}:details`;
  const expansion = segment.action === 'details' || segment.action === 'show' ? detailsKey : key;
  const expanded = expandedKey === expansion;
  const shownCall = state.callId;
  const current = () => {
    const now = owner.getSnapshot(), facts = latest.current;
    return now.callId === shownCall && voiceStatusSegment(now, facts.busy, facts.compact, facts.elsewhere, facts.fontScale)?.action === segment.action ? now : null;
  };
  const press = () => {
    // Act only on the notice still showing, for the thread still visible.
    const now = current();
    if (!now) return;
    if (segment.action === 'show') { if (now.sessionKey) onShowCall(now.sessionKey); return; }
    if (segment.action === 'restart') { if (now.sessionKey) onRestart(now.sessionKey); return; }
    if (segment.action === 'details') { setExpandedKey(expanded ? null : expansion); return; }
    if (segment.confirm && !expanded) { setExpandedKey(expansion); return; }
    if (segment.action === 'settings') void Linking.openSettings();
    owner.dismiss();
  };
  const elsewhereShown = segment.elsewhere === true;
  const tone = elsewhereShown ? styles.chipText : segment.tone === 'warning' ? styles.warning : segment.tone === 'muted' ? styles.muted : styles.live;
  // The footer is one scrolling line, so an embedded line break must not hide the rest of a reason.
  const message = (expanded ? segment.details : segment.message).replace(/\s+/g, ' ').trim();
  // The compact footer keeps quota and host load in view, so its collapsed same-thread segment drops the thread (still in the label).
  // Elsewhere the thread is the point, so it stays and the phase gives way first.
  const glyphOnly = compact && !expanded && !elsewhereShown;
  const status = expanded && segment.confirm ? segment.confirm : compact && !expanded && segment.compactStatus !== undefined ? segment.compactStatus : segment.status;
  const accessibilityLabel = expanded && (segment.action === 'details' || segment.action === 'show') ? `${segment.label}. ${segment.details}` : segment.label;
  return (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityHint={segment.confirm && !expanded ? 'Show the full reason' : segment.hint} accessibilityState={segment.action === 'details' || segment.confirm ? { expanded } : undefined}
      accessibilityActions={elsewhereShown ? [{ name: 'activate' }, { name: 'details', label: expanded ? 'Hide call details' : 'Show call details' }] : undefined}
      onAccessibilityAction={elsewhereShown ? ({ nativeEvent }) => { if (nativeEvent.actionName === 'details') setExpandedKey(expanded ? null : detailsKey); else press(); } : undefined}
      hitSlop={6} onPress={press}
      style={[styles.control, elsewhereShown && styles.chip, !expanded && (elsewhereShown ? compact ? styles.budgetElsewhereCompact : wide ? styles.budgetWide : styles.budget : compact ? styles.budgetCompact : wide ? styles.budgetWide : styles.budget),
        // At large text a status that must stay whole (an ended call's cause) widens the collapsed chip past its budget.
        !expanded && !elsewhereShown && segment.minBudget !== undefined && segment.minBudget > (compact ? COMPACT_BUDGET : wide ? WIDE_BUDGET : BUDGET) && { maxWidth: segment.minBudget }]}>
      <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.text, tone, elsewhereShown ? styles.elsewhereThread : styles.thread, wide && styles.threadWide]}>{glyphOnly ? '≋' : `≋ ${segment.thread}`}</Text>
      {status ? <Text numberOfLines={1} style={[styles.text, tone, styles.status]}>{glyphOnly ? ' ' : ' · '}{status}</Text> : null}
      {message ? <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.text, tone, !expanded && (elsewhereShown ? styles.elsewhereMessage : styles.message)]}> · {message}</Text> : null}
    </Pressable>
  );
}

/** Window width from which the regular footer gives the segment its wide budget. */
export const WIDE_FOOTER_MIN_WIDTH = 900;
const WIDE_BUDGET = 400;

const styles = StyleSheet.create({
  control: { flexShrink: 0, flexDirection: 'row', alignItems: 'center' },
  // One collapsed budget keeps host health and quota on screen. The status or cue
  // never shrinks; the thread and message give way, each with its own ellipsis.
  budget: { maxWidth: BUDGET, overflow: 'hidden' },
  budgetCompact: { maxWidth: COMPACT_BUDGET, overflow: 'hidden' },
  budgetWide: { maxWidth: WIDE_BUDGET, overflow: 'hidden' },
  // Elsewhere the compact chip may grow to name the thread; the presentation drops the phase when the name needs the room, then the name ellipsizes.
  budgetElsewhereCompact: { maxWidth: ELSEWHERE_COMPACT_BUDGET, overflow: 'hidden' },
  text: { fontFamily: type.mono, fontSize: 10 },
  status: { flexShrink: 0 },
  thread: { flexShrink: 1, minWidth: 8, maxWidth: 120 },
  threadWide: { maxWidth: 240 },
  message: { flexShrink: 2, minWidth: 0 },
  // Elsewhere a notice gives way before the name.
  elsewhereThread: { flexShrink: 1, minWidth: 24 },
  elsewhereMessage: { flexShrink: 1000, minWidth: 0 },
  chip: { paddingHorizontal: ELSEWHERE_CHIP_PADDING, paddingVertical: 2, backgroundColor: colors.blue },
  chipText: { color: colors.canvas, fontWeight: '800' },
  live: { color: colors.blue },
  warning: { color: colors.orange },
  muted: { color: colors.faint },
});

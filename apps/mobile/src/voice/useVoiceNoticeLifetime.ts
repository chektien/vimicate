import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { VoiceCallOwner } from './voiceCallOwner';

/** An ended call's notice clears itself after this long; a failure or an offer to restart stays until tapped or replaced. */
export const VOICE_ENDED_NOTICE_MS = 8000;
/** A live call's passing notice (audio behind, caught up, reply cut short) clears itself after this long, so it never holds the footer. */
export const VOICE_CALL_NOTICE_MS = 6000;

/**
 * Notice lifetimes belong to the call, not to whichever footer is mounted: the
 * ended notice expires once per call, a live call's passing notice after
 * `VOICE_CALL_NOTICE_MS` (restarted when it changes), and a failure is announced to VoiceOver
 * once per call and message. Reading the owner directly never re-renders the shell.
 */
export function useVoiceNoticeLifetime(owner: VoiceCallOwner | null) {
  useEffect(() => {
    if (!owner) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    let shownNotice = '';
    let endedCall: number | null = null;
    let announced = '';
    let readyCall: number | null = null;
    const watch = () => {
      const state = owner.getSnapshot();
      if (state.phase !== 'ended' || state.restartOffered) { clearTimeout(timer); endedCall = null; }
      else if (endedCall !== state.callId) {
        clearTimeout(timer);
        const call = state.callId;
        endedCall = call;
        timer = setTimeout(() => { const now = owner.getSnapshot(); if (now.phase === 'ended' && now.callId === call) owner.dismiss(); }, VOICE_ENDED_NOTICE_MS);
      }
      const notice = state.notice ? `${state.callId}\u0000${state.notice}` : '';
      if (notice !== shownNotice) {
        clearTimeout(noticeTimer); shownNotice = notice;
        const call = state.callId, text = state.notice;
        if (notice) noticeTimer = setTimeout(() => owner.clearNotice(call, text), VOICE_CALL_NOTICE_MS);
      }
      // VoiceOver hears once per call that it is ready, alongside the ready chime.
      if ((state.phase === 'listening' || state.phase === 'thinking' || state.phase === 'replying') && readyCall !== state.callId) {
        readyCall = state.callId;
        AccessibilityInfo.announceForAccessibility('Live Voice is listening');
      }
      const failure = state.phase === 'failed' ? `${state.callId}\u0000${state.message}` : '';
      if (failure && failure !== announced && state.message) AccessibilityInfo.announceForAccessibility(state.message);
      announced = failure;
    };
    watch();
    const unsubscribe = owner.subscribe(watch);
    return () => { unsubscribe(); clearTimeout(timer); clearTimeout(noticeTimer); };
  }, [owner]);
}

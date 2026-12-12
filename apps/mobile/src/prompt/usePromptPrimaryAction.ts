import { useEffect, useRef, useState } from 'react';

/** Live Voice intents for the composer's primary slot, or null when Live Voice is unavailable. */
/** `callKey` identifies the bound call itself, so it changes even when a replacement call binds the same thread. `callLabel` names its thread. `level` feeds the hang-up's mic meter. */
export type PromptVoiceControl = { liveHere: boolean; liveElsewhere: boolean; callKey: string | null; callLabel?: string; level?: { subscribe: (listener: () => void) => () => void; get: () => number }; start: () => void; end: () => void };
export type PromptPrimaryAction = 'send' | 'voice-start' | 'voice-end';

/** After a slot tap the thread's slot is held this long, so a repeated tap cannot flip into the next action. */
export const SEND_HOLD_MS = 1500;

/**
 * The composer's right-hand slot is shared by Send and Live Voice, as in the
 * Codex and ChatGPT apps. There is no call panel. During a call, in its own
 * thread or any other, a draft (text or an attachment) means Send to the
 * visible thread, and an empty draft shows the call's hang-up, named for its
 * thread. A Send hold keeps Send showing, so the slot does not flip to the
 * hang-up right after sending. Without a call a draft means Send and an empty
 * draft offers to start a call when no run is active. Stop run stays a
 * separate button left of the slot and never moves, so a repeated tap never
 * aborts. A held Send shows a disabled Send. A held voice tap locks whatever
 * follows, Send included, so a repeat cannot cancel its own connecting call,
 * restart a hung-up one or send the draft.
 */
export function promptPrimaryAction({ hasDraft, sending, blocked, held, voice }: { hasDraft: boolean; sending: boolean; blocked: boolean; held: PromptPrimaryAction | null; voice: PromptVoiceControl | null }): { action: PromptPrimaryAction; locked: boolean } {
  const voiceHeld = held === 'voice-start' || held === 'voice-end';
  if (voice?.liveHere || voice?.liveElsewhere) return hasDraft || held === 'send' ? { action: 'send', locked: voiceHeld } : { action: 'voice-end', locked: held !== null };
  if (hasDraft || blocked || held === 'send' || !voice) return { action: 'send', locked: voiceHeld };
  return { action: sending ? 'send' : 'voice-start', locked: held !== null };
}

/**
 * Owns the per-thread holds and their timers. `meaning` names what a tap would
 * do: the action, the thread and, for voice, the call it would end or replace.
 * Keying the slot by it remounts the button whenever that changes, which drops
 * any gesture begun under the old meaning, including one dragged out and back.
 */
export function usePromptPrimaryAction({ sessionKey, ...input }: { sessionKey: string; hasDraft: boolean; sending: boolean; blocked: boolean; voice: PromptVoiceControl | null }) {
  const [holds, setHolds] = useState<Readonly<Record<string, PromptPrimaryAction>>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const owned = timers.current;
    return () => { owned.forEach(clearTimeout); owned.clear(); };
  }, []);
  const hold = (scope: string, action: PromptPrimaryAction) => {
    clearTimeout(timers.current.get(scope));
    timers.current.set(scope, setTimeout(() => {
      timers.current.delete(scope);
      setHolds(({ [scope]: _released, ...rest }) => rest);
    }, SEND_HOLD_MS));
    setHolds(current => ({ ...current, [scope]: action }));
  };
  const primary = promptPrimaryAction({ ...input, held: holds[sessionKey] ?? null });
  const call = primary.action === 'send' ? '' : input.voice?.callKey ?? '';
  return {
    ...primary,
    meaning: [primary.action, sessionKey, call].join('\u0000'),
    /** Holds this thread's slot for the action actually tapped, then runs it. */
    press: (action: PromptPrimaryAction, run: () => void) => { hold(sessionKey, action); run(); },
  };
}

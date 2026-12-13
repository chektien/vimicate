// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const native = vi.hoisted(() => ({ openSettings: vi.fn(async () => undefined), announce: vi.fn(), presses: [] as Array<() => void>, fontScale: 1, width: 402, actions: [] as Array<(event: { nativeEvent: { actionName: string } }) => void> }));
/** The collapsed width budget a style array resolves to, so tests can read it from the DOM. */
const maxWidth = (style: unknown): number | undefined => Array.isArray(style) ? style.reduce<number | undefined>((width, part) => maxWidth(part) ?? width, undefined) : (style ? (style as { maxWidth?: number }).maxWidth : undefined);
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  AccessibilityInfo: { announceForAccessibility: native.announce }, Linking: { openSettings: native.openSettings },
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityHint, accessibilityState, onAccessibilityAction, style }: { children?: React.ReactNode; onPress: () => void; accessibilityLabel: string; accessibilityHint?: string; accessibilityState?: { expanded?: boolean }; onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void; style?: unknown }) => {
    native.presses.push(onPress); if (onAccessibilityAction) native.actions.push(onAccessibilityAction);
    return <button aria-label={accessibilityLabel} title={accessibilityHint} aria-expanded={accessibilityState?.expanded} data-max-width={maxWidth(style)} onClick={onPress}>{children}</button>;
  },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: native.width, height: 874, scale: 3, fontScale: native.fontScale }),
}));
const call = vi.hoisted(() => ({ bound: null as string | null, owner: null as unknown }));
vi.mock('./useVoiceCall', () => ({
  useVoiceCall: () => ({ owner: call.owner, boundSessionKey: call.bound, boundCallKey: call.bound && `1\u0000${call.bound}`, available: true }),
  voiceThreadLabel: (project?: { name: string }) => project ? `P › ${project.name}` : 'thread',
  voiceShortThreadLabel: (project?: { name: string }) => project ? `${project.name} ‹ P` : 'thread',
}));
import { VoiceStatusSegment } from './VoiceStatusSegment';
import { VOICE_CALL_NOTICE_MS, VOICE_ENDED_NOTICE_MS } from './useVoiceNoticeLifetime';
import { elsewhereCompactFits, footerTextWidth, VOICE_BUSY_NOTE, voiceStatusSegment } from './voiceSegmentPresentation';
import { voiceEndCue, voiceEndMessage } from './voiceCallMessages';
import { useAppShellVoice } from './useAppShellVoice';
import type { VoiceCallOwner, VoiceCallState } from './voiceCallOwner';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

const A = 'agent:main:thread-a', B = 'agent:main:thread-b';
const route = 'Work runs on claude-opus-5-5 · anthropic (claude-cli).';
const live = { phase: 'listening', threadLabel: 'P › A', message: '', notice: '', workLine: route, delegates: true, reconnectSuggested: false, permissionDenied: false } as const;

describe('voiceStatusSegment', () => {
  it('names the thread and status while a call is on, with route details to expand', () => {
    expect(voiceStatusSegment({ ...live, phase: 'idle' })).toBeNull();
    expect(voiceStatusSegment(live)).toMatchObject({ thread: 'P › A', status: 'listening', message: '', tone: 'live', action: 'details', details: route });
    expect(voiceStatusSegment({ ...live, phase: 'connecting', workLine: '' })).toMatchObject({ status: 'connecting', details: 'Checking where voice work runs.' });
    expect(voiceStatusSegment({ ...live, phase: 'requesting-permission' })).toMatchObject({ status: 'mic permission' });
    expect(voiceStatusSegment(live, true, true)).toMatchObject({ status: 'listening · busy', compactStatus: 'busy', details: `${route} ${VOICE_BUSY_NOTE}` });
    expect(voiceStatusSegment(live, false, true)).toMatchObject({ status: 'listening', compactStatus: 'listening' });
    expect(voiceStatusSegment({ ...live, phase: 'connecting', delegates: false, workLine: 'Requests will not run.' }, true, true)).toMatchObject({ status: 'connecting · talk only', compactStatus: 'talk only' });
    expect(voiceStatusSegment(live, true)).toMatchObject({ status: 'listening · thread busy', details: `${route} ${VOICE_BUSY_NOTE}` });
    expect(voiceStatusSegment({ ...live, delegates: false, workLine: 'Requests will not run.' }, true)).toMatchObject({ status: 'listening · talk only', tone: 'warning' });
  });

  it('shows a call on hold for other audio and a call rejoining as live calls, never as ended', () => {
    expect(voiceStatusSegment({ ...live, phase: 'held' })).toMatchObject({ status: 'on hold', tone: 'live', action: 'details', label: 'Live Voice in P › A, on hold while other audio plays' });
    expect(voiceStatusSegment({ ...live, phase: 'rejoining' }, false, true)).toMatchObject({ status: 'rejoining', compactStatus: 'rejoining', tone: 'live', action: 'details' });
    expect(voiceStatusSegment({ ...live, phase: 'rejoining' }, false, false, 'A ‹ P')).toMatchObject({ status: 'rejoining', elsewhere: true, action: 'show' });
    expect(voiceEndMessage('disconnected')).not.toMatch(/doesn't reconnect/u);
  });

  it('adds the audio route and capture format to the expanded details', () => {
    expect(voiceStatusSegment({ ...live, audioRoute: 'built-in-mic>speaker 48kHz 3ch vp' })).toMatchObject({ details: `${route} Audio built-in-mic>speaker 48kHz 3ch vp.` });
  });

  it('keeps the action cue in its own part, apart from the thread and the message', () => {
    const long = 'Microphone access is off for Vimicate. Turn it on in Settings to use Live Voice.';
    const thread = 'marketing-site › launch website copy';
    expect(voiceStatusSegment({ ...live, threadLabel: thread, phase: 'failed', message: long, permissionDenied: true }))
      .toMatchObject({ thread, status: 'tap for Settings', confirm: 'tap again for Settings', message: long, action: 'settings', label: `Live Voice in ${thread}. ${long}` });
    expect(voiceStatusSegment({ ...live, phase: 'failed', message: 'Stuck.', reconnectSuggested: true })).toMatchObject({ status: 'tap to reconnect', action: 'reconnect' });
    expect(voiceStatusSegment({ ...live, phase: 'failed', message: 'Connect first.' })).toMatchObject({ status: 'tap to dismiss', action: 'dismiss' });
    expect(voiceStatusSegment({ ...live, phase: 'ended', message: 'Live Voice ended.' })).toMatchObject({ thread: 'P › A', status: 'ended', message: 'Live Voice ended.', tone: 'muted', action: 'dismiss' });
  });

  it('shows why a call ended on the chip itself, with a short cue the compact footer keeps', () => {
    const lost = voiceEndMessage('disconnected');
    expect(voiceStatusSegment({ ...live, phase: 'ended', message: lost, endReason: 'disconnected' }))
      .toMatchObject({ status: 'ended · dropped', compactStatus: 'dropped', message: lost, details: lost, label: `Live Voice in P › A. ${lost}`, action: 'dismiss' });
    for (const reason of ['user', 'switched', 'disconnected', 'thread-removed', 'interrupted', 'gateway-closed', 'rejoin-failed'] as const) {
      const cue = voiceEndCue(reason);
      expect(cue.length, reason).toBeLessThanOrEqual(7);
      // Up to Larger Text (1.4x) the cue fits the compact chip's usual 116 pt, glyph and slack included.
      expect(footerTextWidth(`≋ ${cue}`, 1.4), reason).toBeLessThanOrEqual(116);
      expect(voiceStatusSegment({ ...live, phase: 'ended', message: voiceEndMessage(reason), endReason: reason }, false, true)?.compactStatus).toBe(cue);
    }
  });
});

describe('voiceStatusSegment in another thread', () => {
  it('names the call thread first and offers to go there while the call is live', () => {
    expect(voiceStatusSegment({ ...live, phase: 'replying' }, false, false, 'A ‹ P')).toMatchObject({ thread: 'A ‹ P', status: 'replying', elsewhere: true, action: 'show',
      label: 'Live Voice call in another thread, A ‹ P, assistant replying', hint: "Go to the call's thread", details: route });
    expect(voiceStatusSegment(live, false, true, 'A ‹ P')).toMatchObject({ thread: 'A ‹ P', compactStatus: 'listening', action: 'show' });
    expect(voiceStatusSegment({ ...live, phase: 'connecting' }, false, false, 'A ‹ P')).toMatchObject({ action: 'show', status: 'connecting' });
    // A name that needs the compact chip's room keeps it and the phase gives way; wide layouts keep both.
    expect(voiceStatusSegment({ ...live, phase: 'replying' }, false, true, 'emails ‹ notes')).toMatchObject({ thread: 'emails ‹ notes', status: 'replying', compactStatus: '' });
    expect(voiceStatusSegment({ ...live, phase: 'replying' }, false, false, 'emails ‹ notes')).not.toHaveProperty('compactStatus');
    expect(elsewhereCompactFits('A ‹ P', 'listening')).toBe(true);
    expect(elsewhereCompactFits('emails ‹ notes', 'replying')).toBe(false);
    // Larger system text: a short name that fits at the default size gives up the phase.
    expect(elsewhereCompactFits('A ‹ P', 'listening', 1.4)).toBe(false);
    expect(voiceStatusSegment(live, false, true, 'A ‹ P', 1.4)).toMatchObject({ thread: 'A ‹ P', compactStatus: '' });
  });

  it('keeps ended, failed and ending notices as they are in every thread', () => {
    for (const phase of ['ended', 'failed', 'ending'] as const) {
      const here = voiceStatusSegment({ ...live, phase, message: 'Stopped.' });
      expect(voiceStatusSegment({ ...live, phase, message: 'Stopped.' }, false, false, 'A ‹ P')).toEqual(here);
    }
  });
});

function fakeOwner(patch: Partial<VoiceCallState> = {}) {
  const listeners = new Set<() => void>();
  let state = { ...live, sessionKey: A, callId: 1, user: { text: '' }, assistant: { text: '' }, audioRoute: '', ...patch } as unknown as VoiceCallState;
  const owner = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => state, start: vi.fn(async () => undefined), end: vi.fn(async () => undefined), reconnectStillNeeded: vi.fn(() => true),
    set: (next: Partial<VoiceCallState>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); },
    /** Moves the call on without notifying, as when a release arrives before React re-renders. */
    advanceUnseen: (next: Partial<VoiceCallState>) => { state = { ...state, ...next }; },
    dismiss: vi.fn(() => owner.set({ phase: 'idle', message: '' })),
    clearNotice: vi.fn((callId: number, notice: string) => { if (state.callId === callId && state.notice === notice) owner.set({ notice: '' }); }),
  };
  return owner;
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); document.body.append(container); root = createRoot(container); native.openSettings.mockClear(); native.announce.mockClear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); call.bound = null; call.owner = null; native.fontScale = 1; native.width = 402; });
const button = () => container.querySelector('button');

describe('VoiceStatusSegment', () => {
  const renderWith = (owner: ReturnType<typeof fakeOwner>, reconnect = vi.fn()) => act(async () => root.render(<VoiceStatusSegment owner={owner as unknown as VoiceCallOwner} busy={false} onReconnect={reconnect} onShowCall={vi.fn()} />));
  const renderElsewhere = (owner: ReturnType<typeof fakeOwner>, elsewhere: string | null, show: (key: string) => void, compact = false) =>
    act(async () => root.render(<VoiceStatusSegment owner={owner as unknown as VoiceCallOwner} busy={false} compact={compact} elsewhere={elsewhere} onReconnect={vi.fn()} onShowCall={show} />));

  it('keeps one pressable across phase changes of the same call, so a touch survives a reply starting', async () => {
    const owner = fakeOwner();
    await renderWith(owner);
    const first = button()!;
    await act(async () => owner.set({ phase: 'replying' }));
    await act(async () => owner.set({ phase: 'thinking' }));
    expect(first.isConnected).toBe(true);
    expect(first.textContent).toBe('≋ P › A · thinking');
  });

  it('gives the regular footer a wider budget and thread on a wide window, never the compact one', async () => {
    const owner = fakeOwner({ phase: 'replying', threadLabel: 'Vimicate › Q&A review draft' });
    native.width = 1180;
    await renderElsewhere(owner, null, vi.fn());
    expect(button()!.dataset.maxWidth).toBe('400');
    await renderElsewhere(owner, 'Vimicate › Q&A review draft', vi.fn());
    expect(button()!.dataset.maxWidth).toBe('400');
    await renderElsewhere(owner, null, vi.fn(), true);
    expect(button()!.dataset.maxWidth).toBe('116');
    native.width = 402;
    await renderElsewhere(owner, null, vi.fn());
    expect(button()!.dataset.maxWidth).toBe('230');
  });

  it('reads as a named chip elsewhere in both layouts, the compact one within its larger budget', async () => {
    const owner = fakeOwner({ phase: 'replying' });
    await renderElsewhere(owner, 'A ‹ P', vi.fn());
    expect(button()!.textContent).toBe('≋ A ‹ P · replying');
    expect(button()!.dataset.maxWidth).toBe('230');
    await renderElsewhere(owner, 'A ‹ P', vi.fn(), true);
    expect(button()!.textContent).toBe('≋ A ‹ P · replying');
    expect(button()!.dataset.maxWidth).toBe('150');
    await renderElsewhere(owner, 'emails ‹ notes', vi.fn(), true);
    expect(button()!.textContent).toBe('≋ emails ‹ notes');
    expect(button()!.getAttribute('aria-label')).toBe('Live Voice call in another thread, emails ‹ notes, assistant replying');
    native.fontScale = 1.6; // Larger Text
    await renderElsewhere(owner, 'A ‹ P', vi.fn(), true);
    expect(button()!.textContent).toBe('≋ A ‹ P');
    native.fontScale = 1;
    await renderElsewhere(owner, null, vi.fn(), true);
    expect(button()!.textContent).toBe('≋ replying');
    expect(button()!.dataset.maxWidth).toBe('116');
  });

  it('paints why a call ended on the chip, the compact one keeping the short cue', async () => {
    const lost = voiceEndMessage('disconnected');
    const owner = fakeOwner({ phase: 'ended', message: lost, endReason: 'disconnected' });
    await renderElsewhere(owner, 'B ‹ P', vi.fn());
    expect(button()!.textContent).toBe(`≋ P › A · ended · dropped · ${lost}`);
    expect(button()!.dataset.maxWidth).toBe('230');
    await renderElsewhere(owner, 'B ‹ P', vi.fn(), true);
    expect(button()!.textContent).toBe(`≋ dropped · ${lost}`);
    expect(button()!.dataset.maxWidth).toBe('116');
    expect(button()!.getAttribute('title')).toBe('Dismiss');
  });

  it('keeps an ended call\'s cause whole at large text, widening the collapsed chip only when it must', async () => {
    for (const fontScale of [1, 1.4, 2, 3.1]) {
      native.fontScale = fontScale;
      for (const reason of ['user', 'switched', 'disconnected', 'thread-removed', 'interrupted', 'gateway-closed', 'rejoin-failed'] as const) {
        const cue = voiceEndCue(reason);
        const owner = fakeOwner({ phase: 'ended', message: voiceEndMessage(reason), endReason: reason });
        await renderElsewhere(owner, null, vi.fn(), true);
        const compactWidth = Number(button()!.dataset.maxWidth);
        expect(button()!.textContent, `${reason} ${fontScale}x`).toContain(`≋ ${cue}`);
        // The glyph and cue fit the chip's width at this text size (6.02 pt a character at 10 pt, scaled).
        expect(compactWidth, `${reason} ${fontScale}x`).toBeGreaterThanOrEqual(`≋ ${cue}`.length * 6.02 * fontScale);
        expect(compactWidth, `${reason} ${fontScale}x`).toBe(Math.max(116, footerTextWidth(`≋ ${cue}`, fontScale)));
        await renderElsewhere(owner, null, vi.fn());
        const regularWidth = Number(button()!.dataset.maxWidth);
        expect(regularWidth, `${reason} ${fontScale}x`).toBeGreaterThanOrEqual(`≋ … · ended · ${cue}`.length * 6.02 * fontScale);
        expect(regularWidth, `${reason} ${fontScale}x`).toBe(Math.max(230, footerTextWidth(`≋ … · ended · ${cue}`, fontScale)));
      }
    }
    // A live call's chip keeps its usual budget at any size.
    native.fontScale = 3.1;
    await renderElsewhere(fakeOwner(), null, vi.fn(), true);
    expect(button()!.dataset.maxWidth).toBe('116');
  });

  it('goes to the call thread on tap elsewhere, never on a release that lands after that thread became visible', async () => {
    const owner = fakeOwner();
    const show = vi.fn();
    await renderElsewhere(owner, 'A ‹ P', show);
    await act(async () => button()!.click());
    expect(show).toHaveBeenCalledWith(A);
    expect(button()!.getAttribute('aria-expanded')).toBeNull();
    const stale = native.presses.at(-1)!;
    await renderElsewhere(owner, null, show);
    show.mockClear();
    stale();
    expect(show).not.toHaveBeenCalled();
    // Inside the call's thread a tap shows details, as before.
    await act(async () => button()!.click());
    expect(button()!.getAttribute('aria-expanded')).toBe('true');
  });

  it('offers details elsewhere as an accessibility action, and the jump as activate', async () => {
    const owner = fakeOwner();
    const show = vi.fn();
    await renderElsewhere(owner, 'A ‹ P', show);
    await act(async () => native.actions.at(-1)!({ nativeEvent: { actionName: 'details' } }));
    expect(button()!.getAttribute('aria-label')).toBe(`Live Voice call in another thread, A ‹ P, listening to you. ${route}`);
    expect(show).not.toHaveBeenCalled();
    await act(async () => native.actions.at(-1)!({ nativeEvent: { actionName: 'activate' } }));
    expect(show).toHaveBeenCalledWith(A);
  });

  it('keeps a failure elsewhere on its reveal-then-dismiss taps', async () => {
    const owner = fakeOwner({ phase: 'failed', message: 'Stuck.' });
    const show = vi.fn();
    await renderElsewhere(owner, 'A ‹ P', show);
    await act(async () => button()!.click());
    await act(async () => button()!.click());
    expect(show).not.toHaveBeenCalled();
    expect(owner.dismiss).toHaveBeenCalledTimes(1);
  });

  it('expands route details for the call shown, and starts a replacement call collapsed on a fresh target', async () => {
    const owner = fakeOwner();
    await renderWith(owner);
    const first = button()!;
    expect(first.textContent).toBe('≋ P › A · listening');
    await act(async () => first.click());
    expect(button()!.textContent).toBe(`≋ P › A · listening · ${route}`);
    expect(button()!.getAttribute('aria-expanded')).toBe('true');
    expect(button()!.getAttribute('aria-label')).toBe(`Live Voice in P › A, listening to you. ${route}`);
    await act(async () => owner.set({ callId: 2 }));
    expect(first.isConnected).toBe(false); // a touch begun on call 1 cannot finish on call 2
    expect(button()!.textContent).toBe('≋ P › A · listening');
  });

  it('shows a failure\'s full reason first, then acts and clears on the second tap', async () => {
    const owner = fakeOwner({ phase: 'failed', message: 'Microphone access is off.', permissionDenied: true });
    const reconnect = vi.fn();
    await renderWith(owner, reconnect);
    expect(button()!.textContent).toBe('≋ P › A · tap for Settings · Microphone access is off.');
    await act(async () => button()!.click());
    expect(native.openSettings).not.toHaveBeenCalled();
    expect(button()!.textContent).toBe('≋ P › A · tap again for Settings · Microphone access is off.');
    await act(async () => button()!.click());
    expect(native.openSettings).toHaveBeenCalledTimes(1);
    expect(owner.dismiss).toHaveBeenCalledTimes(1);
    expect(button()).toBeNull();
    await act(async () => owner.set({ phase: 'failed', message: 'Stuck.', permissionDenied: false, reconnectSuggested: true }));
    await act(async () => button()!.click());
    await act(async () => button()!.click());
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(owner.dismiss).toHaveBeenCalledTimes(2);
  });

  it('collapses to the glyph and a short status on the compact footer, keeping the thread in the label and the full text when expanded', async () => {
    const owner = fakeOwner();
    await act(async () => root.render(<VoiceStatusSegment owner={owner as unknown as VoiceCallOwner} busy compact onReconnect={vi.fn()} onShowCall={vi.fn()} />));
    expect(button()!.textContent).toBe('≋ busy');
    expect(button()!.getAttribute('aria-label')).toBe('Live Voice in P › A, listening to you, busy');
    await act(async () => button()!.click());
    expect(button()!.textContent).toBe(`≋ P › A · listening · busy · ${route} ${VOICE_BUSY_NOTE}`);
  });

  it('a stale reconnect handler does nothing once the call has moved on', async () => {
    const owner = fakeOwner({ phase: 'failed', message: 'Stuck.', reconnectSuggested: true });
    const reconnect = vi.fn();
    await renderWith(owner, reconnect);
    await act(async () => button()!.click()); // reveal
    const stale = native.presses.at(-1)!;
    owner.advanceUnseen({ callId: 2, phase: 'listening', message: '', reconnectSuggested: false });
    stale();
    expect(reconnect).not.toHaveBeenCalled();
    expect(owner.dismiss).not.toHaveBeenCalled();
  });

  it('a stale handler neither opens Settings, reconnects nor clears once the call has moved on', async () => {
    const owner = fakeOwner({ phase: 'failed', message: 'Microphone access is off.', permissionDenied: true });
    const reconnect = vi.fn();
    await renderWith(owner, reconnect);
    await act(async () => button()!.click()); // reveal
    const stale = native.presses.at(-1)!;
    owner.advanceUnseen({ callId: 2, phase: 'failed', message: 'Stuck.', permissionDenied: false, reconnectSuggested: true });
    stale();
    expect(native.openSettings).not.toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
    expect(owner.dismiss).not.toHaveBeenCalled();
  });

  it('keeps route details open through speech for the whole call and shows a multi-line reason on one line', async () => {
    const owner = fakeOwner();
    await renderWith(owner);
    await act(async () => button()!.click());
    await act(async () => owner.set({ phase: 'thinking' }));
    expect(button()!.textContent).toBe(`≋ P › A · thinking · ${route}`);
    await act(async () => owner.set({ phase: 'listening' }));
    expect(button()!.textContent).toBe(`≋ P › A · listening · ${route}`);
    await act(async () => owner.set({ phase: 'failed', message: 'Relay closed.\nCode 1006: abnormal closure.' }));
    await act(async () => button()!.click());
    expect(button()!.textContent).toBe('≋ P › A · tap again to dismiss · Relay closed. Code 1006: abnormal closure.');
  });
});

describe('the shell footer segment and notice lifetime', () => {
  const thread = (key: string, name: string) => ({ kind: 'thread', sessionKey: key, sessionId: key, name, projectName: 'P' }) as unknown as WorkspaceProject;
  let voice: ReturnType<typeof useAppShellVoice> | null = null;
  const submit = vi.fn(async () => undefined);
  const show = vi.fn();
  const status = vi.fn();
  let shellRenders = 0;
  function Harness({ sending, selected, footer = true }: { sending: boolean; selected: string; footer?: boolean }) {
    shellRenders += 1;
    voice = useAppShellVoice({ voiceClient: {}, status: 'connected', projects: [thread(A, 'A'), thread(B, 'B')], projectsReady: true, submit, sending } as never, thread(selected, selected === A ? 'A' : 'B'), status, { activate: show, orderedProjects: [thread(A, 'A'), thread(B, 'B')] });
    return <>{footer ? voice.segment?.(false) : null}</>;
  }
  const mount = (sending: boolean, selected = A, footer = true) => act(async () => root.render(<Harness sending={sending} selected={selected} footer={footer} />));

  it('says requests wait when the call started during a run, drops it on leaving the thread, and names the call from another thread', async () => {
    call.owner = fakeOwner();
    await mount(true);
    await act(async () => voice!.prompt!.start());
    call.bound = A;
    await mount(true);
    expect(button()?.textContent).toBe('≋ P › A · listening · thread busy');
    await mount(false, B);
    expect(button()?.textContent).toBe('≋ A ‹ P · listening');
    expect(voice!.prompt).toMatchObject({ liveHere: false, liveElsewhere: true, callLabel: 'P › A' });
    await mount(true, A);
    expect(button()?.textContent).toBe('≋ P › A · listening');
  });

  it('keeps the ended notice\'s original deadline across a footer remount', async () => {
    const owner = fakeOwner(); call.owner = owner;
    await mount(false);
    await act(async () => owner.set({ phase: 'ended', message: 'Live Voice ended.' }));
    await act(async () => { vi.advanceTimersByTime(VOICE_ENDED_NOTICE_MS - 1000); });
    await mount(false, A, false); // search or the command line replaces the footer
    await mount(false, A, true);
    await act(async () => { vi.advanceTimersByTime(999); });
    expect(owner.dismiss).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(owner.dismiss).toHaveBeenCalledTimes(1);
  });

  it('clears a live call\'s passing notice after its own full time, restarting when the notice changes', async () => {
    const owner = fakeOwner(); call.owner = owner;
    await mount(false);
    await act(async () => owner.set({ notice: 'Audio fell behind. Repeat the last part.' }));
    await act(async () => { vi.advanceTimersByTime(VOICE_CALL_NOTICE_MS - 1000); });
    await act(async () => owner.set({ notice: 'Audio caught up. Repeat the last part if it was cut off.' }));
    await act(async () => { vi.advanceTimersByTime(VOICE_CALL_NOTICE_MS - 1); });
    expect(owner.getSnapshot().notice).toBe('Audio caught up. Repeat the last part if it was cut off.');
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(owner.clearNotice).toHaveBeenCalledTimes(1);
    expect(owner.getSnapshot().notice).toBe('');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('never clears a replacement call\'s notice on the old call\'s deadline', async () => {
    const owner = fakeOwner(); call.owner = owner;
    await mount(false);
    await act(async () => owner.set({ phase: 'ended', message: 'Live Voice ended.' }));
    await act(async () => { vi.advanceTimersByTime(VOICE_ENDED_NOTICE_MS - 4000); });
    await mount(false, A, false); // search or the command line replaces the footer
    await mount(false, A, true);
    await act(async () => owner.set({ phase: 'listening', callId: 2 })); // B starts while A's timer is pending
    await act(async () => { vi.advanceTimersByTime(2000); });
    await act(async () => owner.set({ phase: 'ended', message: 'Live Voice ended.' })); // B ends before A's deadline
    await act(async () => { vi.advanceTimersByTime(2000); }); // A's old deadline passes
    expect(owner.dismiss).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(VOICE_ENDED_NOTICE_MS - 2001); });
    expect(owner.dismiss).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(owner.dismiss).toHaveBeenCalledTimes(1); // B's own full time
  });

  it('announces a failure once per call even when the footer remounts, and a settled reconnect sends nothing but still clears', async () => {
    const owner = fakeOwner(); call.owner = owner;
    await mount(false);
    await act(async () => owner.set({ phase: 'failed', message: 'Stuck.', reconnectSuggested: true }));
    await mount(false, A, false);
    await mount(false, A, true);
    expect(native.announce.mock.calls.filter(([message]) => message === 'Stuck.')).toHaveLength(1);
    owner.reconnectStillNeeded.mockReturnValue(false);
    await act(async () => button()!.click());
    await act(async () => button()!.click());
    expect(submit).not.toHaveBeenCalled();
    expect(owner.dismiss).toHaveBeenCalledTimes(1);
  });

  it('tells VoiceOver once per call that Live Voice is listening, whatever its later phases or footer remounts', async () => {
    const owner = fakeOwner({ phase: 'connecting' }); call.owner = owner;
    await mount(false);
    const ready = () => native.announce.mock.calls.filter(([message]) => message === 'Live Voice is listening').length;
    expect(ready()).toBe(0);
    await act(async () => owner.set({ phase: 'listening' }));
    await act(async () => owner.set({ phase: 'thinking' }));
    await act(async () => owner.set({ phase: 'replying' }));
    await mount(false, A, false); await mount(false, A, true);
    await act(async () => owner.set({ phase: 'listening' }));
    expect(ready()).toBe(1);
    await act(async () => owner.set({ phase: 'connecting', callId: 2 }));
    await act(async () => owner.set({ phase: 'listening' }));
    expect(ready()).toBe(2);
  });

  it('does not re-arm the busy note when :voice repeats during a call already bound to the thread', async () => {
    call.owner = fakeOwner();
    await mount(false);
    await act(async () => voice!.prompt!.start());
    call.bound = A;
    await mount(true);
    await act(async () => voice!.prompt!.start());
    await mount(true);
    expect(button()?.textContent).toBe('≋ P › A · listening');
  });

  it('re-renders the shell, and so the rail, only when the bound thread changes, never for phase, captions or level', async () => {
    const owner = fakeOwner(); call.owner = owner;
    call.bound = A;
    await mount(false, B);
    expect(voice!.boundSessionKey).toBe(A);
    expect(voice!.rail).toEqual({ voiceSessionKey: A, voiceRootKey: A, voiceThreadName: 'A' });
    shellRenders = 0;
    await act(async () => owner.set({ phase: 'replying' }));
    await act(async () => owner.set({ phase: 'thinking', user: { text: 'Hi', final: true } }));
    await act(async () => owner.set({ phase: 'listening', assistant: { text: 'Hello', final: false } }));
    expect(shellRenders).toBe(0);
    expect(button()!.textContent).toBe('≋ A ‹ P · listening');
  });

  it(':voice show goes to the call thread from elsewhere, and says where the call is otherwise', async () => {
    show.mockClear(); status.mockClear();
    call.owner = fakeOwner();
    await mount(false, B);
    voice!.command(':voice show');
    expect(status).toHaveBeenLastCalledWith('No Live Voice call is on.');
    call.bound = A;
    await mount(false, B);
    voice!.command(':voice show');
    expect(show).toHaveBeenCalledWith(A);
    await mount(false, A);
    voice!.command(':voice show');
    expect(status).toHaveBeenLastCalledWith('The Live Voice call is in this thread.');
    voice!.command(':voice what');
    expect(status).toHaveBeenLastCalledWith('usage: :voice | :voice show | :voice end');
  });

  it('bare :voice in another thread says the call is moving, and a failed replacement reports its failure, not a move', async () => {
    status.mockClear();
    const owner = fakeOwner(); call.owner = owner;
    call.bound = A;
    await mount(false, B);
    voice!.command(':voice');
    expect(status).toHaveBeenLastCalledWith('Moving Live Voice to P › B…');
    expect(owner.start).toHaveBeenCalledWith(B, 'P › B', B);
    owner.start.mockRejectedValueOnce(new Error('Microphone busy'));
    voice!.command(':voice');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(status.mock.calls.flat()).not.toContainEqual(expect.stringMatching(/moved/u));
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining('Microphone busy'));
  });
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PromptAttachment } from './promptAttachments';
vi.mock('react-native', () => ({
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Image: () => <span />,
  ScrollView: ({ children }: { children?: React.ReactNode }) => <section>{children}</section>,
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState, disabled }: { children?: React.ReactNode; onPress: () => void; accessibilityLabel: string; accessibilityState?: { selected?: boolean }; disabled?: boolean }) => <button disabled={disabled} aria-label={accessibilityLabel} aria-pressed={accessibilityState?.selected} onClick={onPress}>{children}</button>,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-symbols', () => ({ SymbolView: ({ name }: { name: string }) => <i data-symbol={name} /> }));
vi.mock('../../modules/vimicate-editor', () => ({ PromptDropSurface: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, VimicateEditorView: () => null }));
vi.mock('./PromptHistoryBrowserPanel', () => ({ PromptHistoryBrowserPanel: () => null }));
vi.mock('../voice/VoiceLevelBar', () => ({ VoiceLevelBar: () => <i data-level /> }));
import { PromptPane } from './PromptPane';
import { createPromptState } from './vimPromptCore';
import { promptPrimaryAction, SEND_HOLD_MS, type PromptVoiceControl } from './usePromptPrimaryAction';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const submit = vi.fn(), abort = vi.fn(), start = vi.fn(), end = vi.fn();
beforeEach(() => { submit.mockReset(); abort.mockReset(); start.mockReset(); end.mockReset(); });
type Render = { text?: string; sending?: boolean; voice?: Partial<PromptVoiceControl> | null; sessionKey?: string; attachments?: PromptAttachment[]; historyOpen?: boolean; importing?: boolean };
const render = ({ text = '', sending = false, voice = {}, sessionKey = 'thread-a', attachments = [], historyOpen = false, importing = false }: Render = {}) => act(async () => root.render(
  <PromptPane sessionKey={sessionKey} state={createPromptState(text)} focusedPane="prompt" keyboardCapture height={180} fontScale={1} sending={sending}
    attachments={attachments} importing={importing} attachmentLimitReached={false} softwareKeyboardRequested={false} softwareKeyboardForced={false}
    historyBrowser={{ open: historyOpen, entries: [], selectedIndex: -1 }} voice={voice ? { liveHere: false, liveElsewhere: false, callKey: null, start, end, ...voice } : null}
    onState={vi.fn()} onFocusPrompt={vi.fn()} onRequestPromptFocus={vi.fn()} onHardwareKeyboardChange={vi.fn()} onHardwareKey={vi.fn()} onCommandHistory={vi.fn()}
    onPastedAttachment={vi.fn()} onPastedCommandLineText={vi.fn()} onSubmit={submit} onAbort={abort} onPickDocument={vi.fn()} onPickImage={vi.fn()}
    onPreviewAttachment={vi.fn()} onRemoveAttachment={vi.fn()} onOpenCommand={vi.fn()} onOpenNewThread={vi.fn()} onToggleHistory={vi.fn()} onCloseHistory={vi.fn()} onAcceptHistory={vi.fn()} />));
const slot = () => [...container.querySelectorAll<HTMLButtonElement>('button')].at(-1)!;
const symbol = (button: HTMLButtonElement) => button.querySelector('i')?.getAttribute('data-symbol');

describe('composer Send and Live Voice slot', () => {
  it('shares one icon-only target between Live Voice and Send', async () => {
    await render();
    const target = slot();
    expect(target.getAttribute('aria-label')).toBe('Start Live Voice');
    expect(symbol(target)).toBe('waveform');
    expect(target.textContent).toBe('');
    await act(async () => target.click());
    expect(start).toHaveBeenCalledTimes(1);
    await render({ text: 'hello' });
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    expect(symbol(slot())).toBe('arrow.up.circle.fill');
  });

  it('holds Send after a tap so a repeated tap neither starts a call nor sends twice', async () => {
    await render({ text: 'hello' });
    const target = slot();
    await act(async () => target.click());
    expect(submit).toHaveBeenCalledTimes(1);
    await render(); // draft cleared before the run is reported
    expect(target.getAttribute('aria-label')).toBe('Send prompt');
    expect(target.disabled).toBe(true);
    await act(async () => { target.click(); target.click(); });
    expect(start).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    expect(slot().getAttribute('aria-label')).toBe('Start Live Voice');
  });

  it('keeps Send and a separate Stop while a run is active, then offers Live Voice when it ends', async () => {
    await render({ sending: true });
    const target = slot();
    expect(target.getAttribute('aria-label')).toBe('Send prompt to active run');
    expect(target.disabled).toBe(true);
    expect(target.previousElementSibling?.getAttribute('aria-label')).toBe('Stop run');
    await render({ sending: false });
    expect(slot().getAttribute('aria-label')).toBe('Start Live Voice');
    expect(container.querySelector('[aria-label="Stop run"]')).toBeNull();
  });

  it('keeps the hang-up in the slot while the draft is empty, with Stop fixed beside it, and offers Send for a typed draft', async () => {
    await render({ voice: { liveHere: true, callKey: 'thread-a' }, sending: true });
    const target = slot();
    expect(target.getAttribute('aria-label')).toBe('End Live Voice in this thread');
    expect(symbol(target)).toBe('phone.down.fill');
    expect(target.textContent).toBe('');
    const stop = target.previousElementSibling as HTMLButtonElement;
    expect(stop.getAttribute('aria-label')).toBe('Stop run');
    for (const view of [{ historyOpen: true }, { importing: true }] satisfies Render[]) {
      await render({ voice: { liveHere: true, callKey: 'thread-a' }, sending: true, ...view });
      expect(slot()).toBe(target); // an empty draft never flips, so End is here
      expect(slot().previousElementSibling).toBe(stop);
      expect(container.querySelector('[aria-label^="Send prompt"]')).toBeNull();
    }
    // A draft typed in the call's own thread can be sent without ending the call.
    await render({ voice: { liveHere: true, callKey: 'thread-a' }, text: 'typed during the call' });
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    await act(async () => slot().click());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(end).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    await render({ voice: { liveHere: true, callKey: 'thread-a' }, sending: true });
    const again = slot();
    expect(again.getAttribute('aria-label')).toBe('End Live Voice in this thread');
    await act(async () => again.click());
    expect(end).toHaveBeenCalledTimes(1);
    expect(abort).not.toHaveBeenCalled();
  });

  it('shows the mic level meter inside the hang-up only when a level feed is present', async () => {
    await render({ voice: { liveHere: true, callKey: 'thread-a' } });
    expect(slot().querySelector('[data-level]')).toBeNull();
    await render({ voice: { liveHere: true, callKey: 'thread-a', level: { subscribe: () => () => undefined, get: () => 0.3 } } });
    expect(slot().querySelector('[data-level]')).not.toBeNull();
  });

  it('keeps Stop out of the slot when a call ends mid-run, so a repeat tap there cannot abort', async () => {
    await render({ voice: { liveHere: true, callKey: 'thread-a' }, sending: true });
    const stop = slot().previousElementSibling as HTMLButtonElement;
    await act(async () => slot().click());
    expect(end).toHaveBeenCalledTimes(1);
    await render({ sending: true }); // the call is torn down while the run continues
    expect(slot().previousElementSibling).toBe(stop);
    expect(slot().getAttribute('aria-label')).toBe('Send prompt to active run');
    await act(async () => { slot().click(); slot().click(); });
    expect(abort).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('locks Send after a hang-up so a repeat tap cannot send the draft', async () => {
    await render({ voice: { liveHere: true, callKey: 'thread-a' } });
    await act(async () => slot().click());
    expect(end).toHaveBeenCalledTimes(1);
    await render({ text: 'draft' }); // the call has ended and a draft is present
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    expect(slot().disabled).toBe(true);
    await act(async () => slot().click());
    expect(submit).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    expect(slot().disabled).toBe(false);
  });

  it('locks the slot after a voice tap so a repeat neither cancels the connecting call nor restarts a hung-up one', async () => {
    await render();
    await act(async () => slot().click());
    expect(start).toHaveBeenCalledTimes(1);
    await render({ voice: { liveHere: true, callKey: 'thread-a' } }); // the call binds and is still connecting
    expect(slot().getAttribute('aria-label')).toBe('End Live Voice in this thread');
    expect(slot().disabled).toBe(true);
    await act(async () => slot().click());
    expect(end).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    expect(slot().disabled).toBe(false);
    await act(async () => slot().click());
    expect(end).toHaveBeenCalledTimes(1);
    await render(); // the call has ended
    expect(slot().getAttribute('aria-label')).toBe('Start Live Voice');
    expect(slot().disabled).toBe(true);
    await act(async () => slot().click());
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('keys the slot by what a tap would do, so a changed meaning gets a fresh target that still activates', async () => {
    await render({ voice: { liveHere: true, callKey: 'call-1' } });
    const hangUp = slot();
    await render({ voice: { liveHere: true, callKey: 'call-1' }, sending: true });
    expect(slot()).toBe(hangUp); // same call, same meaning, same target
    await render({ voice: { liveHere: true, callKey: 'call-2' } }); // a replacement call binds the same thread
    expect(hangUp.isConnected).toBe(false);
    const replacement = slot();
    expect(replacement.getAttribute('aria-label')).toBe('End Live Voice in this thread');
    await act(async () => replacement.click()); // the replacement End hangs up the replacement call
    expect(end).toHaveBeenCalledTimes(1);
    await render(); // the call ends
    expect(replacement.isConnected).toBe(false);
    const idle = slot();
    expect(idle.getAttribute('aria-label')).toBe('Start Live Voice');
    await render({ voice: { liveElsewhere: true, callKey: 'call-x', callLabel: 'P › X' } }); // a call starts in another thread
    expect(idle.isConnected).toBe(false);
    const endX = slot();
    expect(endX.getAttribute('aria-label')).toBe('End Live Voice in P › X');
    await render({ voice: { liveElsewhere: true, callKey: 'call-y', callLabel: 'P › Y' } }); // a different call is now on
    expect(endX.isConnected).toBe(false);
    const endY = slot();
    await render({ voice: { liveElsewhere: true, callKey: 'call-y', callLabel: 'P › Y' }, sessionKey: 'thread-b' }); // a thread switch
    expect(endY.isConnected).toBe(false);
    await act(async () => slot().click()); // the fresh target activates normally
    expect(end).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  });

  it('keeps each thread\'s hold through A to B to A switches', async () => {
    await render({ text: 'to a', sessionKey: 'thread-a' });
    await act(async () => slot().click());
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS / 3); });
    await render({ text: 'to b', sessionKey: 'thread-b' });
    await act(async () => slot().click());
    await render({ sessionKey: 'thread-a' });
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    expect(slot().disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    expect(slot().getAttribute('aria-label')).toBe('Start Live Voice');
    await render({ sessionKey: 'thread-b' });
    expect(slot().getAttribute('aria-label')).toBe('Start Live Voice');
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('offers the live call\'s hang-up from an empty prompt in any thread, named for its thread, and keeps each thread\'s hold to itself', async () => {
    await render({ text: 'hello' });
    await act(async () => slot().click());
    await render({ voice: { liveElsewhere: true, callKey: 'call-a', callLabel: 'P › A' }, sessionKey: 'thread-b' });
    expect(slot().getAttribute('aria-label')).toBe('End Live Voice in P › A');
    expect(slot().disabled).toBe(false); // thread-a's hold does not lock thread-b
    await act(async () => slot().click());
    expect(end).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('sends a draft typed in a thread other than the call\'s, and holds Send after sending so it does not flip to the hang-up', async () => {
    const elsewhere = { liveElsewhere: true, callKey: 'call-a', callLabel: 'P › A' };
    await render({ voice: elsewhere, sessionKey: 'thread-b', text: 'for b' });
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    await act(async () => slot().click());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(end).not.toHaveBeenCalled();
    await render({ voice: elsewhere, sessionKey: 'thread-b' }); // the draft was sent
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
    expect(slot().disabled).toBe(true);
    await act(async () => slot().click());
    expect(end).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(SEND_HOLD_MS); });
    expect(slot().getAttribute('aria-label')).toBe('End Live Voice in P › A');
    // In the call's own thread a draft is sent there too.
    await render({ voice: { liveHere: true, callKey: 'call-a' }, sessionKey: 'thread-a', text: 'for a' });
    expect(slot().getAttribute('aria-label')).toBe('Send prompt');
  });

  it('falls back to the plain Send slot without Live Voice, with the history browser open or while importing', async () => {
    for (const input of [{ voice: null }, { historyOpen: true }, { importing: true }] satisfies Render[]) {
      await render(input);
      expect(slot().getAttribute('aria-label')).toBe('Send prompt');
      expect(slot().disabled).toBe(true);
    }
  });
});

describe('promptPrimaryAction', () => {
  const voice: PromptVoiceControl = { liveHere: false, liveElsewhere: false, callKey: null, start: () => undefined, end: () => undefined };
  it('during a call prefers a draft, then the hang-up, and otherwise a draft, then an idle start', () => {
    const base = { hasDraft: false, sending: false, blocked: false, held: null, voice };
    const live = { ...voice, liveHere: true };
    expect(promptPrimaryAction({ ...base, voice: live })).toEqual({ action: 'voice-end', locked: false });
    expect(promptPrimaryAction({ ...base, hasDraft: true, voice: live })).toEqual({ action: 'send', locked: false });
    expect(promptPrimaryAction({ ...base, sending: true, voice: live })).toEqual({ action: 'voice-end', locked: false });
    expect(promptPrimaryAction({ ...base, blocked: true, voice: live })).toEqual({ action: 'voice-end', locked: false });
    expect(promptPrimaryAction({ ...base, held: 'send', voice: live })).toEqual({ action: 'send', locked: false });
    const elsewhere = { ...voice, liveElsewhere: true };
    expect(promptPrimaryAction({ ...base, voice: elsewhere })).toEqual({ action: 'voice-end', locked: false });
    expect(promptPrimaryAction({ ...base, hasDraft: true, voice: elsewhere })).toEqual({ action: 'send', locked: false });
    expect(promptPrimaryAction({ ...base, held: 'send', voice: elsewhere })).toEqual({ action: 'send', locked: false });
    expect(promptPrimaryAction({ ...base, hasDraft: true, held: 'voice-end', voice: elsewhere })).toEqual({ action: 'send', locked: true });
    expect(promptPrimaryAction({ ...base, held: 'voice-end', voice: elsewhere })).toEqual({ action: 'voice-end', locked: true });
    expect(promptPrimaryAction({ ...base, held: 'voice-start', voice: live })).toEqual({ action: 'voice-end', locked: true });
    expect(promptPrimaryAction({ ...base, held: 'voice-end' })).toEqual({ action: 'voice-start', locked: true });
    expect(promptPrimaryAction({ ...base, hasDraft: true, held: 'voice-end' })).toEqual({ action: 'send', locked: true });
    expect(promptPrimaryAction({ ...base, hasDraft: true, held: 'send' })).toEqual({ action: 'send', locked: false });
    expect(promptPrimaryAction({ ...base, sending: true })).toEqual({ action: 'send', locked: false });
    expect(promptPrimaryAction(base)).toEqual({ action: 'voice-start', locked: false });
    expect(promptPrimaryAction({ ...base, voice: null })).toEqual({ action: 'send', locked: false });
  });
});

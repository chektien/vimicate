import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { HardwareKeyEvent } from '../../modules/vimicate-editor';
import type { NoticeFocusDisposition } from '../workspace/focusRouting';
import type { AppUpdateNoticeController } from './useAppUpdateNotice';
import { clampUpdateNoticeCursor, initialUpdateNoticeCursor, routeUpdateNoticeKey, updateNoticeLayout, type UpdateNoticeCursor } from './updateNoticeNavigation';

/** `generation` distinguishes each acquisition, even of the same update. */
type Focus = { identity: string; generation: number; cursor: UpdateNoticeCursor; filesScope: string };
const ownerKey = (focus: Focus | null) => focus ? `notice:${focus.identity}#${focus.generation}` : '';
const owns = (candidate: Focus | null, current: AppUpdateNoticeController) => Boolean(candidate
  && current.presentation.visible && candidate.identity === current.updateKey);
type Prompt = { mode: string; visualMode?: unknown };
/** Files, when it owns the keys above the notice. */
export type FilesAboveNotice = { scope: string; atBottomEdge: boolean } | null;
export type UpdateNoticeFocusView = { cursor: UpdateNoticeCursor } | null;

/**
 * Keyboard focus layered over the workspace pane that entered the notice.
 * The workspace focus target is never changed, so leaving restores it. Files
 * gives up its own layer on entry, so leaving a notice entered there returns it.
 * Focus belongs to one update identity and ends when that notice is hidden.
 */
export function useUpdateNoticeFocus(notice: AppUpdateNoticeController, setStatus: (status: string) => void, onAcquire: (filesScope: string) => void, files: () => { canReturn: (scope: string) => boolean; returnFocus: (scope: string) => void }) {
  const [focus, setRenderedFocus] = useState<Focus | null>(null);
  const focusRef = useRef<Focus | null>(null);
  const setFocus = useCallback((next: Focus | null) => { focusRef.current = next; setRenderedFocus(next); }, []);
  const latest = useRef(notice);
  // Set by acquire until the notice it targets has rendered once.
  const awaitingRender = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(() => { latest.current = notice; awaitingRender.current = false; });
  const layout = updateNoticeLayout(notice.presentation, notice.expanded);
  const live = owns(focus, notice) && focus ? focus : null;
  const latestFiles = useRef(files); latestFiles.current = files;
  /** The notice ended or was left in place, rather than another pane taking focus. */
  const leave = useCallback(() => {
    const scope = focusRef.current?.filesScope;
    setFocus(null);
    if (scope) latestFiles.current().returnFocus(scope);
  }, [setFocus]);
  useLayoutEffect(() => { if (focus && !live && focusRef.current === focus) leave(); });

  const acquire = useCallback((entry: 'actions' | 'notes' = 'actions', filesScope = '') => {
    const current = latest.current;
    awaitingRender.current = true;
    setFocus({ identity: current.updateKey, generation: ++generation.current, cursor: initialUpdateNoticeCursor(updateNoticeLayout(current.presentation, current.expanded), entry), filesScope });
    // Files already parked the prompt in whatever mode it had, so only the prompt's own entry leaves Insert.
    onAcquire(filesScope);
  }, [onAcquire, setFocus]);
  const release = useCallback(() => { if (focusRef.current) setFocus(null); }, [setFocus]);
  const commit = (disposition: NoticeFocusDisposition | undefined, above: FilesAboveNotice) => {
    if (disposition === 'acquire') acquire('actions', above?.scope);
    if (disposition === 'release') release();
  };
  /**
   * `:update-notes`: reopen the notes and focus their first fix line.
   * `beforeAcquire` (pane changes) runs only when notes actually opened.
   */
  const open = (beforeAcquire: () => void) => {
    const status = latest.current.showNotes();
    if (status === 'update notes opened') { beforeAcquire(); acquire('notes'); }
    return status;
  };
  /** Entry is a deliberate Normal-mode motion; Insert and Visual keep their keys. */
  const enterable = (prompt: Prompt, above: FilesAboveNotice) => latest.current.presentation.visible
    && (above ? above.atBottomEdge : prompt.mode === 'normal' && !prompt.visualMode);
  // Drawn with this render's notice. Routing reads the committed one.
  const hint = (pane: string, prompt: Prompt, above: FilesAboveNotice) => notice.presentation.visible && (above ? above.atBottomEdge : pane === 'prompt' && prompt.mode === 'normal' && !prompt.visualMode);

  /** Returns false when the key belongs to the workspace (`:` and Cmd-p). */
  const handleKey = useCallback((event: HardwareKeyEvent) => {
    const current = latest.current;
    const owned = focusRef.current;
    if (owned && awaitingRender.current && owned.identity === current.updateKey && !current.presentation.visible) return true;
    if (!owned || !owns(owned, current)) { if (owned) leave(); return false; }
    const currentLayout = updateNoticeLayout(current.presentation, current.expanded);
    const result = routeUpdateNoticeKey(owned.cursor, currentLayout, event);
    // A parked Insert prompt must never receive a key passed on from a notice entered from Files.
    if (result.type === 'pass') return Boolean(owned.filesScope);
    if (result.type === 'leave') { leave(); return true; }
    setFocus({ ...owned, cursor: result.cursor });
    if (result.type !== 'activate') return true;
    const presentation = current.presentation;
    if (result.action === 'notes') current.toggleNotes();
    if (result.action === 'dismiss') current.dismiss();
    if (result.action === 'restart') {
      if (presentation.visible && presentation.restartEnabled) void current.restart();
      else if (presentation.visible) setStatus(`update ${presentation.detail}`);
    }
    return true;
  }, [leave, setFocus, setStatus]);

  const view: UpdateNoticeFocusView = live ? { cursor: clampUpdateNoticeCursor(live.cursor, layout) } : null;
  // Keys can outrun renders; dispatch reads the authoritative owner directly.
  const isFocused = useCallback(() => Boolean(focusRef.current), []);
  /** Synchronous key owner for repeat coalescing and the Ctrl-w prefix. */
  const owner = useCallback(() => ownerKey(focusRef.current), []);
  const paneContext = (prompt: Prompt, above: FilesAboveNotice) => ({ noticeFocused: isFocused(), noticeEnterable: enterable(prompt, above),
    noticeFromFiles: Boolean(focusRef.current?.filesScope) && latestFiles.current().canReturn(focusRef.current!.filesScope) });
  return { notice, focused: Boolean(live), ownerKey: ownerKey(live), owner, view, acquire, release, commit, open, hint, paneContext, handleKey, isFocused };
}

export type UpdateNoticeFocusController = ReturnType<typeof useUpdateNoticeFocus>;

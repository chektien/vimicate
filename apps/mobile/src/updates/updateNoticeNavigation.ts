import type { HardwareKeyEvent } from '../../modules/vimicate-editor';
import { normalizedHardwareKey } from '../keyboard/hardwareKey';
import type { AppUpdateNoticePresentation } from './appUpdateNoticePresentation';

export type UpdateNoticeAction = 'notes' | 'restart' | 'dismiss';
/** Row 0 is the action row; rows 1…n are the expanded fix lines. */
export type UpdateNoticeCursor = { row: number; action: UpdateNoticeAction; pending: '' | 'g' };
export type UpdateNoticeLayout = { actions: UpdateNoticeAction[]; fixRows: number };
export type UpdateNoticeKeyResult =
  | { type: 'move'; cursor: UpdateNoticeCursor }
  | { type: 'activate'; cursor: UpdateNoticeCursor; action: UpdateNoticeAction }
  | { type: 'leave' }
  | { type: 'pass' };

/** The one action list shared by the rendered buttons and keyboard focus. */
export function updateNoticeLayout(presentation: AppUpdateNoticePresentation, expanded: boolean): UpdateNoticeLayout {
  if (!presentation.visible) return { actions: [], fixRows: 0 };
  const hasNotes = Boolean(presentation.releaseTitle || presentation.fixes.length);
  const actions: UpdateNoticeAction[] = [];
  if (hasNotes) actions.push('notes');
  if (!presentation.applied) actions.push('restart');
  if (presentation.state !== 'failed') actions.push('dismiss');
  return { actions, fixRows: expanded ? presentation.fixes.length : 0 };
}

/**
 * Entry never lands on restart unless it is the only control. A notes entry
 * targets the first fix; reopened notes may not have rendered yet, so the
 * row is clamped against the rendered layout rather than here.
 */
export function initialUpdateNoticeCursor(layout: UpdateNoticeLayout, entry: 'actions' | 'notes'): UpdateNoticeCursor {
  const action = layout.actions.find((candidate) => candidate !== 'restart') ?? layout.actions[0] ?? 'notes';
  return { row: entry === 'notes' ? 1 : 0, action, pending: '' };
}

/** Keeps a remembered cursor valid after expansion or the action set changes. */
export function clampUpdateNoticeCursor(cursor: UpdateNoticeCursor, layout: UpdateNoticeLayout): UpdateNoticeCursor {
  const row = Math.max(0, Math.min(cursor.row, layout.fixRows));
  const action = layout.actions.includes(cursor.action) ? cursor.action : initialUpdateNoticeCursor(layout, 'actions').action;
  return row === cursor.row && action === cursor.action ? cursor : { ...cursor, row, action };
}


/**
 * Normal-mode keys for the focused update notice. Pane shortcuts are routed
 * before this owner; only `:` passes through to the workspace command bar.
 */
export function routeUpdateNoticeKey(current: UpdateNoticeCursor, layout: UpdateNoticeLayout, event: HardwareKeyEvent): UpdateNoticeKeyResult {
  const cursor = clampUpdateNoticeCursor(current, layout);
  const key = normalizedHardwareKey(event);
  const move = (next: Partial<UpdateNoticeCursor>): UpdateNoticeKeyResult => ({ type: 'move', cursor: { ...cursor, pending: '', ...next } });
  if (event.command || event.option) return event.command && key.toLocaleLowerCase() === 'p' ? { type: 'pass' } : move({});
  if (event.control) return key === '[' ? { type: 'leave' } : move({});
  if (key === ':') return { type: 'pass' };
  if (key === 'escape' || key === 'q') return { type: 'leave' };
  if (cursor.pending === 'g') return key === 'g' ? move({ row: 0 }) : move({});
  if (key === 'g') return move({ pending: 'g' });
  if (key === 'G') return move({ row: layout.fixRows });
  if (key === 'j' || key === 'down') return move({ row: Math.min(layout.fixRows, cursor.row + 1) });
  if (key === 'k' || key === 'up') return move({ row: Math.max(0, cursor.row - 1) });
  const index = layout.actions.indexOf(cursor.action);
  if (key === 'h' || key === 'left') return move({ row: 0, action: layout.actions[Math.max(0, index - 1)] ?? cursor.action });
  if (key === 'l' || key === 'right') return move({ row: 0, action: layout.actions[Math.min(layout.actions.length - 1, index + 1)] ?? cursor.action });
  if (key === 'enter' || key === ' ' || key === 'space') {
    // A held Enter must never repeat an activation such as restart.
    if (event.isRepeat || cursor.row !== 0 || !layout.actions.includes(cursor.action)) return move({});
    return { type: 'activate', cursor: { ...cursor, pending: '' }, action: cursor.action };
  }
  return move({});
}

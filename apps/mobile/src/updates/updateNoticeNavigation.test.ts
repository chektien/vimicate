import { describe, expect, it } from 'vitest';
import { appUpdateNoticePresentation, type AppUpdateNoticeInput } from './appUpdateNoticePresentation';
import { updateNotesMaxHeight, updateNotesRevealOffset } from './updateNotesViewportGeometry';
import { clampUpdateNoticeCursor, initialUpdateNoticeCursor, routeUpdateNoticeKey, updateNoticeLayout, type UpdateNoticeCursor } from './updateNoticeNavigation';

const key = (value: string, modifiers: Partial<{ shift: boolean; control: boolean; option: boolean; command: boolean; isRepeat: boolean }> = {}) => ({ key: value, shift: false, control: false, option: false, command: false, ...modifiers });
const input = (overrides: Partial<AppUpdateNoticeInput> = {}): AppUpdateNoticeInput => ({ pending: true, dismissed: false, restartHold: null, restarting: false, releaseTitle: 'Notes', fixes: ['one', 'two', 'three'], ...overrides });
const layout = (overrides: Partial<AppUpdateNoticeInput> = {}, expanded = true) => updateNoticeLayout(appUpdateNoticePresentation(input(overrides)), expanded);
const at = (row: number, action: UpdateNoticeCursor['action'] = 'notes'): UpdateNoticeCursor => ({ row, action, pending: '' });

describe('update notice keyboard layout', () => {
  it('derives the same actions the notice renders for each state', () => {
    expect(layout().actions).toEqual(['notes', 'restart', 'dismiss']);
    expect(layout({ pending: false, applied: true }).actions).toEqual(['notes', 'dismiss']);
    expect(layout({ restartFailed: true }).actions).toEqual(['notes', 'restart']);
    expect(layout({ releaseTitle: undefined, fixes: [] }).actions).toEqual(['restart', 'dismiss']);
    expect(layout({}, false).fixRows).toBe(0);
    expect(layout().fixRows).toBe(3);
    expect(layout({ dismissed: true })).toEqual({ actions: [], fixRows: 0 });
  });

  it('never enters on restart while another control exists', () => {
    expect(initialUpdateNoticeCursor(layout(), 'actions')).toEqual(at(0, 'notes'));
    expect(initialUpdateNoticeCursor(layout({ releaseTitle: undefined, fixes: [] }), 'actions')).toEqual(at(0, 'dismiss'));
    expect(initialUpdateNoticeCursor(layout(), 'notes')).toEqual(at(1, 'notes'));
    expect(clampUpdateNoticeCursor(initialUpdateNoticeCursor(layout({}, false), 'notes'), layout({}, false))).toEqual(at(0, 'notes'));
    expect(clampUpdateNoticeCursor(initialUpdateNoticeCursor(layout({ dismissed: true }), 'notes'), layout())).toEqual(at(1, 'notes'));
  });
});

describe('update notice keyboard routing', () => {
  it('moves through fixes with Vim motions without wrapping', () => {
    const full = layout();
    expect(routeUpdateNoticeKey(at(0), full, key('j'))).toEqual({ type: 'move', cursor: at(1) });
    expect(routeUpdateNoticeKey(at(3), full, key('j'))).toEqual({ type: 'move', cursor: at(3) });
    expect(routeUpdateNoticeKey(at(1), full, key('up'))).toEqual({ type: 'move', cursor: at(0) });
    expect(routeUpdateNoticeKey(at(0), full, key('g', { shift: true }))).toEqual({ type: 'move', cursor: at(3) });
    const pending = routeUpdateNoticeKey(at(3), full, key('g'));
    expect(pending).toEqual({ type: 'move', cursor: { ...at(3), pending: 'g' } });
    expect(routeUpdateNoticeKey({ ...at(3), pending: 'g' }, full, key('g'))).toEqual({ type: 'move', cursor: at(0) });
    expect(routeUpdateNoticeKey({ ...at(3), pending: 'g' }, full, key('j'))).toEqual({ type: 'move', cursor: at(3) });
  });

  it('chooses actions horizontally and returns to the action row', () => {
    const full = layout();
    expect(routeUpdateNoticeKey(at(0), full, key('l'))).toEqual({ type: 'move', cursor: at(0, 'restart') });
    expect(routeUpdateNoticeKey(at(0, 'dismiss'), full, key('right'))).toEqual({ type: 'move', cursor: at(0, 'dismiss') });
    expect(routeUpdateNoticeKey(at(0, 'notes'), full, key('h'))).toEqual({ type: 'move', cursor: at(0, 'notes') });
    expect(routeUpdateNoticeKey(at(2, 'restart'), full, key('left'))).toEqual({ type: 'move', cursor: at(0, 'notes') });
  });

  it('activates only the chosen action row control and never on a held key', () => {
    const full = layout();
    expect(routeUpdateNoticeKey(at(0, 'restart'), full, key('enter'))).toEqual({ type: 'activate', cursor: at(0, 'restart'), action: 'restart' });
    expect(routeUpdateNoticeKey(at(0, 'dismiss'), full, key(' '))).toMatchObject({ type: 'activate', action: 'dismiss' });
    expect(routeUpdateNoticeKey(at(0, 'restart'), full, key('enter', { isRepeat: true }))).toEqual({ type: 'move', cursor: at(0, 'restart') });
    expect(routeUpdateNoticeKey(at(2, 'restart'), full, key('enter'))).toEqual({ type: 'move', cursor: at(2, 'restart') });
  });

  it('leaves on Esc, q and Ctrl-[ and passes only the command bar and compact Projects', () => {
    for (const event of [key('escape'), key('q'), key('[', { control: true })]) expect(routeUpdateNoticeKey(at(1), layout(), event)).toEqual({ type: 'leave' });
    expect(routeUpdateNoticeKey(at(1), layout(), key(';', { shift: true }))).toEqual({ type: 'pass' });
    expect(routeUpdateNoticeKey(at(1), layout(), key('p', { command: true }))).toEqual({ type: 'pass' });
  });

  it('swallows editing, modified and search keys instead of leaking them into the hidden prompt', () => {
    for (const event of [key('i'), key('d'), key('/'), key('n'), key('v', { command: true }), key('j', { option: true }), key('u', { control: true }), key('Q', { shift: true })]) {
      expect(routeUpdateNoticeKey(at(1), layout(), event)).toEqual({ type: 'move', cursor: at(1) });
    }
  });

  it('keeps a remembered cursor valid after collapse or an action disappears', () => {
    expect(clampUpdateNoticeCursor(at(3, 'restart'), layout({}, false))).toEqual(at(0, 'restart'));
    expect(clampUpdateNoticeCursor(at(0, 'restart'), layout({ pending: false, applied: true }))).toEqual(at(0, 'notes'));
    expect(clampUpdateNoticeCursor(at(0, 'dismiss'), layout({ restartFailed: true }))).toEqual(at(0, 'notes'));
    expect(routeUpdateNoticeKey(at(3, 'restart'), layout({}, false), key('enter'))).toMatchObject({ type: 'activate', action: 'restart' });
  });
});

describe('bounded update notes viewport', () => {
  it('scrolls only as far as needed to show the selected fix', () => {
    expect(updateNotesRevealOffset(0, 200, 40, 30)).toBe(0);
    expect(updateNotesRevealOffset(0, 200, 180, 40)).toBe(20);
    expect(updateNotesRevealOffset(100, 200, 60, 30)).toBe(60);
    expect(updateNotesRevealOffset(0, 100, 150, 400)).toBe(150);
    expect(updateNotesMaxHeight(874)).toBe(219);
    expect(updateNotesMaxHeight(402)).toBe(101);
    expect(updateNotesMaxHeight(100)).toBe(56);
  });
});

// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import { createTranscriptTailPaintBreadcrumb, newestTranscriptProseIndex, type TailPaintList } from './transcriptTailPaintBreadcrumb';
import type { TranscriptViewportDiagnosticFields } from './transcriptViewportDiagnostics';
import { buildVisibleTranscriptRenderRows, retainStableTranscriptRenderRows } from './transcriptVisibleRows';
// FlashList's layout manager reaches React Native only for platform constants.
vi.mock('react-native', () => ({ Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default }, I18nManager: { isRTL: false, getConstants: () => ({ isRTL: false }) }, PixelRatio: { get: () => 2, getPixelSizeForLayoutSize: (value: number) => Math.round(value * 2), roundToNearestPixel: (value: number) => Math.round(value * 2) / 2 } }));
import { RVLinearLayoutManagerImpl } from '@shopify/flash-list/dist/recyclerview/layout-managers/LinearLayoutManager';

// Synthetic fixtures only. Every word below is invented for this test.
const SECRET_WORDS = ['Synthetic', 'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'run-one', 'session-one'];
const answer = (id: string, text: string, extra: Partial<WorkspaceMessage> = {}): WorkspaceMessage =>
  ({ id, role: 'assistant', text, sessionKey: 'agent:main:session-one', ...extra });
const prompt = (id: string, text: string): WorkspaceMessage => ({ id, role: 'user', text, sessionKey: 'agent:main:session-one' });
const tool = (id: string): WorkspaceMessage => ({ id, role: 'tool', text: 'synthetic tool output', tool: { name: 'exec', summary: 'synthetic' } });

let clock: number;
let lines: string[];
let previousRows: TranscriptRenderRow[];
let layouts: Map<number, { height: number; isHeightMeasured?: boolean }>;
let windowWidth: number;
const context = { fontScale: 1, hasNewerHistory: false };
const list: TailPaintList = { getLayout: (index) => layouts.get(index), getWindowSize: () => ({ width: windowWidth, height: 600 }) };
let breadcrumb: ReturnType<typeof createTranscriptTailPaintBreadcrumb>;
let dispose: () => void;

/** Rows as TranscriptPane commits them: built, then retained by identity. */
function commit(messages: WorkspaceMessage[], fresh = false) {
  const built = buildVisibleTranscriptRenderRows(messages, new Set());
  const rows = fresh ? built : retainStableTranscriptRenderRows(previousRows, built);
  previousRows = rows;
  breadcrumb.sourceCommit(rows, context);
  return rows;
}
/** Settled FlashList layout for the newest prose row, on screen as the viewport reports it. */
function layout(rows: readonly TranscriptRenderRow[], height: number, measured = true) {
  breadcrumb.observeViewport('visible', { first: 0, last: rows.length - 1 });
  layouts.set(newestTranscriptProseIndex(rows), { height, isHeightMeasured: measured });
  breadcrumb.layoutCommit(list);
}
const scroll = (offset: number, contentHeight = 20_000, viewportHeight = 600, extra: TranscriptViewportDiagnosticFields = {}) =>
  breadcrumb.observeViewport('scroll', { offset, contentHeight, viewportHeight, userScroll: false, tail: false, ...extra });
const advance = (ms: number) => { clock += ms; };

beforeEach(() => {
  clock = 1_000_000; lines = []; previousRows = []; layouts = new Map(); windowWidth = 800;
  breadcrumb = createTranscriptTailPaintBreadcrumb((line) => lines.push(line), () => clock);
  breadcrumb.reset('agent:main:session-one');
  dispose = breadcrumb.activate();
});

function expectPrivate() {
  for (const line of lines) {
    for (const word of SECRET_WORDS) expect(line).not.toContain(word);
    expect(line).toMatch(/^(layout|key|data|scroll) ds=[0-9a-f]{8} [a-z0-9=.>,@\-/ ]+$/);
    expect(line.length).toBeLessThanOrEqual(160);
  }
}

describe('BUG-328 tail-paint breadcrumb anomalies', () => {
  it('records a newest prose cell that collapses to zero with an unchanged row and length, once per rate window', () => {
    const rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic reply bravo')]);
    layout(rows, 48);
    layout(rows, 0);
    layout(rows, 48); layout(rows, 0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^layout ds=[0-9a-f]{8} row=[0-9a-f]{8} idx=1\/2 len=21 h=48->0$/);
    advance(30_000); layout(rows, 48); layout(rows, 0);
    expect(lines).toHaveLength(2);
    expectPrivate();
  });

  it('records a measured height drop of more than half with the same row, text length and context', () => {
    const rows = commit([answer('a1', 'Synthetic reply charlie')]);
    layout(rows, 120);
    layout(rows, 61); // exactly not more than half: ordinary
    expect(lines).toEqual([]);
    layout(rows, 30);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('h=61->30');
    expectPrivate();
  });

  it('records a tail row re-keyed for the same message through a proven live alias', () => {
    commit([prompt('p1', 'Synthetic question alpha'), answer('live-chat-run-one', 'Synthetic reply delta', { runId: 'run-one', source: 'live' })]);
    commit([prompt('p1', 'Synthetic question alpha'), answer('history-7', 'Synthetic reply delta', {
      runId: 'run-one', source: 'history', absorbedLiveIdentity: { messageId: 'live-chat-run-one', runId: 'run-one' } })]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^key ds=[0-9a-f]{8} row=[0-9a-f]{8} to=[0-9a-f]{8} via=alias pos=-1 n=2$/);
    commit([prompt('p1', 'Synthetic question alpha'), answer('live-chat-run-one', 'Synthetic reply delta', { runId: 'run-one' })]);
    expect(lines).toHaveLength(1); // rate limited
    expectPrivate();
  });

  it('records a same-run, same-length copy that replaces a tail row under a new key', () => {
    commit([answer('live-1', 'Synthetic final echo', { runId: 'run-one' })]);
    commit([answer('history-1', 'Synthetic final echo', { runId: 'run-one' })]);
    expect(lines).toEqual([expect.stringMatching(/^key .* via=run pos=-1 n=1$/)]);
  });

  it('records a fresh but equal row object for an unchanged tail key', () => {
    const messages = [answer('a1', 'Synthetic reply foxtrot\nSecond synthetic line')];
    commit(messages);
    commit(messages, true); // bypasses identity retention
    expect(lines).toEqual([expect.stringMatching(/^data ds=[0-9a-f]{8} row=[0-9a-f]{8} pos=-1 n=2$/)]);
  });

  it('records an unexplained scroll jump larger than one viewport height', () => {
    advance(3_000);
    scroll(10_000);
    scroll(12_500);
    expect(lines).toEqual(['scroll ds=' + lines[0]!.slice(10, 18) + ' o=10000->12500 h=20000->20000 vh=600 f=0']);
    scroll(9_000); scroll(13_000);
    expect(lines).toHaveLength(1);
    expectPrivate();
  });

  it('annotates an anomaly with app, scene and keyboard transitions from the previous 2 seconds only', () => {
    const rows = commit([answer('a1', 'Synthetic reply alpha')]);
    layout(rows, 40);
    breadcrumb.transition('background'); advance(500);
    breadcrumb.transition('inactive'); advance(400);
    breadcrumb.transition('active'); advance(300);
    breadcrumb.transition('kb-show'); advance(1_000);
    layout(rows, 0);
    expect(lines[0]).toMatch(/ recent=inactive@1\.7s,active@1\.3s,kb-show@1\.0s$/);
    expect(lines[0]).not.toContain('background');
  });
});

describe('ordinary tail churn records nothing', () => {
  it('streaming growth of the last row, including new lines', () => {
    let text = 'Synthetic';
    let rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', text, { state: 'streaming' })]);
    let height = 20;
    layout(rows, height);
    for (const piece of [' reply', ' bravo', '\nSecond line', ' grows', '\n\n- bullet', ' more']) {
      text += piece; height += 4;
      rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', text, { state: 'streaming' })]);
      layout(rows, height, height % 8 === 0);
    }
    rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', text, { state: 'complete' })]);
    layout(rows, height);
    expect(lines).toEqual([]);
  });

  it('appending new rows, including a tool row that removes the former tail padding', () => {
    const first = [prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic short')];
    let rows = commit(first);
    layout(rows, 60); // includes the tail cell bottom inset
    rows = commit([...first, tool('t1')]);
    layout(rows, 20);
    rows = commit([...first, tool('t1'), answer('a2', 'Synthetic reply charlie')]);
    layout(rows, 60);
    rows = commit([...first, tool('t1'), answer('a2', 'Synthetic reply charlie'), prompt('p2', 'Synthetic follow up')]);
    layout(rows, 20);
    expect(lines).toEqual([]);
  });

  it('older-page prepend with an anchored scroll offset', () => {
    advance(3_000);
    const tail = [prompt('p3', 'Synthetic question delta'), answer('a3', 'Synthetic reply delta')];
    let rows = commit(tail);
    layout(rows, 40); scroll(4_400, 5_000);
    rows = commit([prompt('p1', 'Synthetic older alpha'), answer('a1', 'Synthetic older bravo\nline'), ...tail]);
    layout(rows, 30, false); // the shifted index starts unmeasured
    layout(rows, 0); // stale geometry of another cell at the shifted index is rebased, not compared
    layout(rows, 40);
    scroll(7_400, 8_000); // native anchor moved with the 3,000 point prepend
    breadcrumb.observeViewport('writer', { action: 'older-anchor', offset: 9_400 });
    scroll(9_400, 10_000);
    expect(lines).toEqual([]);
  });

  it('session switch, including a very different restored offset and row set', () => {
    advance(3_000);
    let rows = commit([answer('a1', 'Synthetic reply alpha')]);
    layout(rows, 80); scroll(500);
    breadcrumb.reset('agent:main:session-two');
    breadcrumb.observeViewport('dataset', { reset: true });
    rows = commit([answer('b1', 'Synthetic other bravo')]);
    layout(rows, 0, false); scroll(18_000);
    advance(2_500); scroll(18_100);
    expect(lines).toEqual([]);
  });

  it('programmatic tail and indexed scrolls owned by the viewport', () => {
    advance(3_000);
    scroll(1_000);
    breadcrumb.observeViewport('writer', { action: 'run-tail' });
    scroll(19_400); // tail end of 20,000 - 600
    advance(5_000);
    breadcrumb.observeViewport('writer', { action: 'indexed-offset', offset: 3_000 });
    scroll(3_010);
    advance(5_000);
    breadcrumb.observeViewport('writer', { action: 'indexed-fallback' });
    scroll(15_000);
    expect(lines).toEqual([]);
  });

  it('keyboard-driven resize and touch scrolling', () => {
    advance(3_000);
    scroll(5_000);
    breadcrumb.observeViewport('layout', { viewportHeight: 600 });
    breadcrumb.observeViewport('layout', { viewportHeight: 300 });
    scroll(7_000, 20_000, 300);
    advance(5_000);
    breadcrumb.transition('kb-hide');
    scroll(9_000, 20_000, 300);
    advance(5_000);
    scroll(16_000, 20_000, 300, { userScroll: true });
    advance(5_000);
    windowWidth = 1_000; // pane width change reflows and may halve a cell
    const rows = commit([answer('a1', 'Synthetic reply bravo with a wrapped line')]);
    layout(rows, 80); windowWidth = 1_400; layout(rows, 20);
    scroll(2_000, 20_000, 300);
    expect(lines).toEqual([]);
  });
});

describe('breadcrumb lifetime and bounds', () => {
  it('stops recording after disposal and accepts nothing until a new lifetime', () => {
    const rows = commit([answer('a1', 'Synthetic reply alpha')]);
    layout(rows, 40);
    dispose(); dispose();
    layout(rows, 0);
    advance(3_000); scroll(0); scroll(10_000);
    commit([answer('a1', 'Synthetic reply alpha')], true);
    breadcrumb.transition('background');
    expect(lines).toEqual([]);
    const next = breadcrumb.activate();
    layout(rows, 0); // the old baseline was discarded with its lifetime
    expect(lines).toEqual([]);
    next();
  });

  it('forgets every dataset baseline on session switch', () => {
    const rows = commit([answer('a1', 'Synthetic reply alpha')]);
    layout(rows, 40);
    breadcrumb.reset('agent:main:session-two');
    breadcrumb.sourceCommit(rows, context);
    layout(rows, 0);
    expect(lines).toEqual([]);
  });

  it('bounds a worst-case line to the persisted ledger detail limit with at most four transitions', () => {
    breadcrumb.reset('x'.repeat(5_000));
    advance(3_000);
    for (let index = 0; index < 100; index += 1) breadcrumb.transition('background');
    advance(1_100);
    scroll(-9_999_999_999, 99_999_999, 600);
    scroll(9_999_999_999, 99_999_999, 600);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`scroll ds=${lines[0]!.slice(10, 18)} o=-9999999->9999999 h=9999999->9999999 vh=600 f=0 recent=background@1.1s,background@1.1s,background@1.1s,background@1.1s`);
    expect(lines[0]!.length).toBeLessThanOrEqual(160);
    const rows = commit([answer('a'.repeat(400), 'Synthetic '.repeat(1_000))]);
    layout(rows, 99_999_999); layout(rows, 0);
    expect(lines[1]).toMatch(/^layout ds=[0-9a-f]{8} row=[0-9a-f]{8} idx=0\/1 len=\d+ h=9999999->0 recent=(background@\d\.\ds,?){4}$/);
    expect(lines[1]!.length).toBeLessThanOrEqual(160);
  });

  it('caps records per breadcrumb lifetime so launch and lifecycle events survive in the ledger', () => {
    advance(3_000);
    for (let index = 0; index < 100; index += 1) { advance(31_000); scroll(0); scroll(10_000); }
    expect(lines).toHaveLength(12);
  });

  it('tolerates a disposed native list without throwing', () => {
    commit([answer('a1', 'Synthetic reply alpha')]);
    expect(() => breadcrumb.layoutCommit({ getLayout: () => { throw new Error('gone'); }, getWindowSize: () => { throw new Error('gone'); } })).not.toThrow();
    expect(() => breadcrumb.layoutCommit(null)).not.toThrow();
  });
});

describe('breadcrumb observation boundary', () => {
  it('never writes scroll, React state, timers or frames, and is marked temporary', () => {
    for (const file of ['./transcriptTailPaintBreadcrumb.ts', './useTranscriptTailPaintBreadcrumb.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8') as string;
      expect(source).not.toMatch(/scrollTo|useState|useReducer|setTimeout|setInterval|requestAnimationFrame|onLayout|measure\(/);
      expect(source).toContain('TEMPORARY BUG-328');
    }
    const pane = readFileSync(new URL('./TranscriptPane.tsx', import.meta.url), 'utf8') as string;
    expect(pane).toContain('TEMPORARY BUG-328 tail-paint breadcrumb. Remove once BUG-328 is resolved.');
    expect(pane).toContain('tailPaint.layoutCommit(viewport.list.current);');
  });
});

type ManagedLayout = { x: number; y: number; width: number; height: number; isHeightMeasured?: boolean };
/** FlashList's own layout manager, 1,000 rows, with only some measured. */
function flashListGeometry() {
  const manager = new RVLinearLayoutManagerImpl({ windowSize: { width: 800, height: 600 }, maxColumns: 1, horizontal: false, getItemType: () => 'row', overrideItemLayout: () => undefined, optimizeItemArrangement: false });
  manager.modifyLayout(Array.from({ length: 20 }, (_, index) => ({ index, dimensions: { width: 800, height: 40 } })), 1_000);
  manager.modifyLayout(Array.from({ length: 5 }, (_, offset) => ({ index: 20 + offset, dimensions: { width: 800, height: 100 } })), 1_000);
  const snapshot = () => JSON.stringify(((manager as unknown as { layouts: ManagedLayout[] }).layouts).map((entry) => entry && [entry.y, entry.height, entry.isHeightMeasured ?? false]));
  return { manager, snapshot };
}

describe('BUG-328 tail-paint breadcrumb observation only', () => {
  it('never reads an offscreen tail, so FlashList geometry is identical with and without the breadcrumb', () => {
    const rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic reply bravo')]);
    const tail = newestTranscriptProseIndex(rows);
    const enabled = flashListGeometry(); const disabled = flashListGeometry();
    let reads = 0;
    const flashList: TailPaintList = {
      getLayout: (index) => { reads += 1; return enabled.manager.getLayout(999 - (rows.length - 1 - index)); },
      getWindowSize: () => ({ width: 800, height: 600 }),
    };
    breadcrumb.observeViewport('visible', { first: 0, last: tail - 1 }); // reviewing older rows
    for (let pass = 0; pass < 3; pass += 1) breadcrumb.layoutCommit(flashList);
    expect(reads).toBe(0);
    expect(enabled.snapshot()).toBe(disabled.snapshot());
    expect(lines).toEqual([]);
  });

  it('reads an on-screen measured tail without changing FlashList geometry', () => {
    const rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic reply bravo')]);
    const enabled = flashListGeometry(); const disabled = flashListGeometry();
    const flashList: TailPaintList = { getLayout: (index) => enabled.manager.getLayout(index + 23), getWindowSize: () => ({ width: 800, height: 600 }) };
    breadcrumb.observeViewport('visible', { first: 0, last: rows.length - 1 });
    breadcrumb.layoutCommit(flashList); breadcrumb.layoutCommit(flashList);
    expect(enabled.snapshot()).toBe(disabled.snapshot());
  });

  it('forgets the on-screen range with the dataset, so a new session waits for its own range', () => {
    const rows = commit([answer('a1', 'Synthetic reply charlie')]);
    layout(rows, 120);
    breadcrumb.observeViewport('dataset', {});
    let reads = 0;
    breadcrumb.layoutCommit({ getLayout: () => { reads += 1; return { height: 0, isHeightMeasured: true }; }, getWindowSize: () => ({ width: windowWidth, height: 600 }) });
    expect(reads).toBe(0);
    expect(lines).toEqual([]);
  });

  it('keeps rows committed before the viewport\'s dataset notice, so their tail churn is still compared', () => {
    commit([answer('live-chat-r1', 'Synthetic reply delta', { runId: 'r1', source: 'live' })]);
    breadcrumb.observeViewport('dataset', {});
    commit([answer('hist-1', 'Synthetic reply delta', { runId: 'r1', source: 'history', absorbedLiveIdentity: { messageId: 'live-chat-r1', runId: 'r1' } })]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^key ds=[0-9a-f]{8} row=[0-9a-f]{8} to=[0-9a-f]{8} via=alias pos=-1 n=1$/);
    expectPrivate();
  });

  it('takes the on-screen baseline when the range arrives after the first layouts, then records the first collapse', () => {
    const rows = commit([prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic reply bravo')]);
    layouts.set(newestTranscriptProseIndex(rows), { height: 20, isHeightMeasured: true });
    breadcrumb.layoutCommit(list); breadcrumb.layoutCommit(list); // layout, layout, then visible
    breadcrumb.observeViewport('visible', { first: 0, last: rows.length - 1 });
    layouts.set(newestTranscriptProseIndex(rows), { height: 0, isHeightMeasured: true });
    breadcrumb.layoutCommit(list);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('h=20->0');
    expectPrivate();
  });

  it('never compares a range-triggered read, so a mid-commit range cannot record a stale height', () => {
    const first = [prompt('p1', 'Synthetic question alpha'), answer('a1', 'Synthetic reply bravo')];
    let rows = commit(first);
    layout(rows, 60);
    rows = commit([...first, answer('a2', 'Synthetic reply charlie')]);
    layouts.set(newestTranscriptProseIndex(rows), { height: 0, isHeightMeasured: true }); // not yet measured for real
    breadcrumb.observeViewport('visible', { first: 0, last: rows.length - 1 });
    expect(lines).toEqual([]);
  });
});

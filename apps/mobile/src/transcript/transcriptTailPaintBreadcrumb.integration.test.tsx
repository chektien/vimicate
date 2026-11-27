// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import type { transcriptViewportRecorder } from './transcriptViewportRecorder';

type ListSnapshot = { data: TranscriptRenderRow[]; onCommitLayoutEffect: () => void };
type Listener = { type: string; callback: (value?: string) => void; removed: boolean };
const probe = vi.hoisted(() => ({
  committed: null as ListSnapshot | null, attempts: 0, native: [] as string[], stored: new Map<string, string>(),
  listeners: [] as Listener[], heights: new Map<number, number>(),
  diagnosticsFor: null as null | ((key: string) => ReturnType<typeof transcriptViewportRecorder>),
}));
vi.mock('expo', () => ({ requireOptionalNativeModule: () => ({ record: (line: string) => probe.native.push(line) }) }));
vi.mock('../storage/workspaceStore', () => ({
  loadValue: async (key: string) => probe.stored.get(key) ?? null,
  saveValue: async (key: string, value: string) => { probe.stored.set(key, value); },
}));
vi.mock('../diagnostics/runningDiagnosticIdentity', () => ({ runningDiagnosticIdentity: () => ({ nowMs: Date.UTC(2026, 10, 15, 19, 50), build: '0.1.1(9)', updateId: '01a1fake' }) }));
vi.mock('react-native', async () => {
  const { createElement } = await import('react');
  const Host = ({ children }: { children?: React.ReactNode }) => createElement('div', null, children);
  const listen = (type: string, callback: (value?: string) => void) => {
    const entry = { type, callback, removed: false }; probe.listeners.push(entry);
    return { remove: () => { entry.removed = true; } };
  };
  return { View: Host, Text: Host, Pressable: Host, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    AppState: { currentState: 'active', addEventListener: listen }, Keyboard: { addListener: listen } };
});
vi.mock('@shopify/flash-list', async () => {
  const { forwardRef, useLayoutEffect } = await import('react');
  return { FlashList: forwardRef((props: ListSnapshot, _ref) => {
    probe.attempts++;
    useLayoutEffect(() => { probe.committed = props; props.onCommitLayoutEffect(); });
    return null;
  }) };
});
vi.mock('./useTranscriptViewport', () => {
  const noop = () => undefined;
  const list = { current: {
    getLayout: (index: number) => probe.heights.has(index) ? { height: probe.heights.get(index)!, isHeightMeasured: true } : undefined,
    getWindowSize: () => ({ width: 800, height: 600 }),
  } };
  const viewport = { list, reveal: noop, revealAfterRevision: noop, viewPositionForRow: noop, holdReviewAnchor: noop, captureReviewAnchor: noop,
    captureOlderHistoryAnchor: noop, retireUnchangedOlderHistoryAnchor: noop, onOlderHistoryLayoutCommit: noop };
  return { useTranscriptViewport: (...args: unknown[]) => { probe.diagnosticsFor = args[9] as typeof probe.diagnosticsFor; return viewport; } };
});
vi.mock('./TranscriptSourceRow', () => ({ TranscriptSourceRow: () => null }));
import { recentViewportDiagnostics } from '../../modules/vimicate-diagnostics';
import { diagnosticsCommandReport } from '../diagnostics/diagnosticsCommandReport';
import { TranscriptPane } from './TranscriptPane';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';

const noop = () => undefined;
let root: Root;
// Synthetic fixtures only.
const answer = (id: string, text: string, extra: Partial<WorkspaceMessage> = {}): WorkspaceMessage => ({ id, role: 'assistant', text, sessionKey: 'agent:main:synthetic', ...extra });
const question = (id: string, text: string): WorkspaceMessage => ({ id, role: 'user', text, sessionKey: 'agent:main:synthetic' });
function Scene({ messages, session = 'agent:main:synthetic' }: { messages: WorkspaceMessage[]; session?: string }) {
  const buffer = createTranscriptBuffer(messages);
  return <TranscriptPane datasetKey={session} messages={messages} buffer={buffer} navigation={createTranscriptVimState(buffer)} focused fontScale={1}
    onFocus={noop} onSelect={noop} onNavigationProjection={noop} onViewportReview={noop} onApprovalDecision={noop} onRecoverMessage={noop}
    onOpenMedia={noop} canLoadOlder={false} loadingOlder={false} onLoadOlder={noop} onRetryHistory={noop} />;
}
let ringBefore = new Set<string>();
const tailPaintLines = () => recentViewportDiagnostics().filter((line) => line.includes('viewport.tail-paint') && !ringBefore.has(line));
const emit = (type: string, value?: string) => probe.listeners.filter((entry) => entry.type === type && !entry.removed).forEach((entry) => entry.callback(value));
const live = [question('q1', 'Synthetic prompt alpha'), answer('live-chat-r1', 'Synthetic reply bravo', { runId: 'r1', source: 'live' })];
/** The viewport reports its on-screen range on every structured diagnostic. */
const onScreen = (first: number, last: number, session = 'agent:main:synthetic') => probe.diagnosticsFor!(session).record('visible', { first, last });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('React', React);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.UTC(2026, 10, 15, 19, 47, 12));
  probe.committed = null; probe.attempts = 0; probe.native.length = 0; probe.listeners.length = 0; probe.heights.clear(); probe.diagnosticsFor = null;
  ringBefore = new Set(recentViewportDiagnostics());
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('TranscriptPane tail-paint breadcrumb wiring', () => {
  it('records collapse, re-key and scroll jump on both :diagnostics channels without text or extra renders', async () => {
    probe.heights.set(1, 44);
    await act(async () => root.render(<Scene messages={live} />)); // one mount, no compensating render
    onScreen(0, 1); // the range arrives after the first layout settles, as FlashList reports it
    const renders = probe.attempts;
    emit('change', 'inactive'); emit('change', 'active'); emit('keyboardWillShow');
    probe.heights.set(1, 0);
    probe.committed!.onCommitLayoutEffect();
    expect(probe.attempts).toBe(renders); // observation published no React update

    await act(async () => root.render(<Scene messages={[live[0]!, answer('hist-9', 'Synthetic reply bravo', {
      runId: 'r1', source: 'history', absorbedLiveIdentity: { messageId: 'live-chat-r1', runId: 'r1' } })]} />));

    vi.setSystemTime(Date.UTC(2026, 10, 15, 19, 47, 20));
    const recorder = probe.diagnosticsFor!('agent:main:synthetic');
    recorder.record('scroll', { offset: 400, contentHeight: 9_000, viewportHeight: 600, userScroll: false, tail: false });
    recorder.record('scroll', { offset: 4_000, contentHeight: 9_000, viewportHeight: 600, userScroll: false, tail: false });

    const lines = tailPaintLines();
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^19:47:12\.000 viewport\.tail-paint layout ds=[0-9a-f]{8} row=[0-9a-f]{8} idx=1\/2 len=21 h=44->0 recent=inactive@0\.0s,active@0\.0s,kb-show@0\.0s$/);
    expect(lines[1]).toMatch(/^19:47:12\.000 viewport\.tail-paint key ds=[0-9a-f]{8} row=[0-9a-f]{8} to=[0-9a-f]{8} via=alias pos=-1 n=2 recent=/);
    expect(lines[2]).toMatch(/^19:47:20\.000 viewport\.tail-paint scroll ds=[0-9a-f]{8} o=400->4000 h=9000->9000 vh=600 f=0$/);
    expect(probe.native.filter((line) => line.startsWith('viewport.tail-paint'))).toHaveLength(3);

    const report = await diagnosticsCommandReport([], 'agent:main:synthetic');
    const persisted = report.split('\n').filter((line) => / SGT tail-paint /.test(line));
    expect(persisted).toHaveLength(3);
    expect(persisted[0]).toMatch(/^2026-11-16 03:47:12 SGT tail-paint layout ds=[0-9a-f]{8} row=[0-9a-f]{8} idx=1\/2 len=21 h=44->0 recent=/);
    expect(persisted[2]).toMatch(/^2026-11-16 03:47:20 SGT tail-paint scroll ds=[0-9a-f]{8} o=400->4000 h=9000->9000 vh=600 f=0$/);
    expect(report).toContain('recent viewport since this launch (UTC, oldest to newest)');
    for (const word of ['Synthetic', 'prompt', 'reply', 'bravo', 'live-chat', 'hist-9', 'agent:main']) {
      expect(report.split('transcript rows (oldest to newest)')[0]).not.toContain(word);
    }
  });

  it('keeps the :diagnostics report within its existing ring and ledger bounds under repeated anomalies', async () => {
    await act(async () => root.render(<Scene messages={live} />));
    const recorder = probe.diagnosticsFor!('agent:main:synthetic');
    for (let index = 0; index < 400; index += 1) {
      vi.setSystemTime(Date.UTC(2026, 10, 15, 20, 0, 0) + index * 31_000);
      recorder.record('scroll', { offset: 0, contentHeight: 9_000, viewportHeight: 600 });
      recorder.record('scroll', { offset: 5_000, contentHeight: 9_000, viewportHeight: 600 });
    }
    expect(tailPaintLines().length).toBeLessThanOrEqual(12);
    expect(recentViewportDiagnostics().length).toBeLessThanOrEqual(60);
    expect(recentViewportDiagnostics().every((line) => line.length <= 13 + 300)).toBe(true);
    const report = await diagnosticsCommandReport([], 'agent:main:synthetic');
    const events = report.split('runtime events (persisted across launches, SGT, oldest to newest)\n')[1]!.split('\ntranscript rows')[0]!.split('\n');
    expect(events.length).toBeLessThanOrEqual(40);
    expect(events.every((line) => line.length <= 24 + 'tail-paint '.length + 160)).toBe(true);
  });

  it('records a collapse on the first mounted screen under StrictMode, once', async () => {
    probe.heights.set(1, 44);
    await act(async () => root.render(<React.StrictMode><Scene messages={live} /></React.StrictMode>));
    onScreen(0, 1);
    probe.heights.set(1, 0); probe.committed!.onCommitLayoutEffect();
    expect(tailPaintLines()).toHaveLength(1);
    expect(tailPaintLines()[0]).toContain('layout ds=');
    expect(probe.listeners.filter((entry) => !entry.removed).map((entry) => entry.type).sort()).toEqual(['change', 'keyboardWillHide', 'keyboardWillShow', 'memoryWarning']);
  });

  it('observes the new session\'s first rows after a switch, and only after its own on-screen range', async () => {
    probe.heights.set(1, 44);
    await act(async () => root.render(<Scene messages={live} />));
    onScreen(0, 1);
    const other = [question('q2', 'Synthetic prompt charlie'), answer('live-chat-r2', 'Synthetic reply delta', { runId: 'r2', source: 'live' })];
    await act(async () => root.render(<Scene messages={other} session="agent:main:other" />));
    probe.diagnosticsFor!('agent:main:other').record('dataset', { reset: true });
    probe.heights.set(1, 0); probe.committed!.onCommitLayoutEffect();
    expect(tailPaintLines()).toEqual([]); // no range reported for the new session yet
    probe.heights.set(1, 44); onScreen(0, 1, 'agent:main:other');
    probe.heights.set(1, 0); probe.committed!.onCommitLayoutEffect();
    expect(tailPaintLines()).toHaveLength(1);
  });

  it('removes its subscriptions and stops recording on unmount', async () => {
    probe.heights.set(1, 44);
    await act(async () => root.render(<Scene messages={live} />));
    onScreen(0, 1);
    const list = probe.committed!;
    const recorder = probe.diagnosticsFor!('agent:main:synthetic');
    expect(probe.listeners.map((entry) => entry.type).sort()).toEqual(['change', 'keyboardWillHide', 'keyboardWillShow', 'memoryWarning']);
    await act(async () => root.unmount());
    expect(probe.listeners.every((entry) => entry.removed)).toBe(true);
    probe.heights.set(1, 0); list.onCommitLayoutEffect();
    vi.setSystemTime(Date.UTC(2026, 10, 15, 21, 0, 0));
    recorder.record('scroll', { offset: 0, contentHeight: 9_000, viewportHeight: 600 });
    recorder.record('scroll', { offset: 5_000, contentHeight: 9_000, viewportHeight: 600 });
    expect(tailPaintLines()).toEqual([]);
    root = createRoot(document.createElement('div'));
  });
});

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenClawClient } from './OpenClawClient';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import { createLatestHistoryActions, type LatestHistoryActionsContext } from './latestHistoryLoading';
import { CanonicalHistoryFreshness } from './canonicalHistoryFreshness';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { HistoryArchiveRecovery } from './historyArchiveRecovery';
import { HistoryRefreshDeferral } from './historyRefreshDeferral';
import { OlderHistoryRequestAuthority } from './historyRequestAuthority';
import { LatestHistoryRecovery } from './latestHistoryRecovery';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';
import { SessionHistoryCache } from './sessionHistoryCache';
import { SessionHistoryViewCache } from './sessionHistoryView';
import { createSessionMessagePublisher } from './sessionMessagePublication';
import { SessionRunMonitorOwners } from './sessionRunMonitorOwners';
import { SessionRunRegistry } from './sessionRunRegistry';
// @ts-expect-error Vitest's Node runtime provides this test-only module.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nativeRequire = createRequire(require.resolve('react-native/package.json'));
const NativeAbortController = nativeRequire('abort-controller').AbortController as typeof AbortController;
const background = vi.hoisted(() => ({ tasks: [] as Promise<unknown>[] }));
vi.mock('react', () => ({ useCallback: (callback: unknown) => callback }));
vi.mock('../async/guardedBackgroundTask', async (original) => ({
  ...await original<object>(),
  launchGuardedBackgroundTask: (run: () => unknown) => {
    background.tasks.push(Promise.resolve(run()).catch(() => undefined));
  },
}));
import { useGatewayFinalAnswerRecovery } from './useGatewayFinalAnswerRecovery';

// A late final that lands without an event after the steady cadence has
// decayed, and is then pushed out of the newest 80 rows before the next check.
// The real recovery owner reads through the real latest-history actions and
// publishes through the real session message publisher. The Gateway double
// answers anchored `messageId` reads with the window around that message and a
// `newerCursor`, as 12.7 does, and leaves hidden rows out of a page while its
// cursor still moves past them. Main rereads only the newest window, so each
// finding case stays pending at 32 minutes there.
type Row = { role: string; content: string; runId?: string; idempotencyKey?: string; timestamp: number; hidden?: boolean; __openclaw: { id: string } };
type Step = { atS: number; push: (row: RowFactory, rows: Row[]) => void };
type RowFactory = (role: string, content: string, runId?: string, idempotencyKey?: string) => Row;
const MINUTE = 60_000;
const shown = (rows: Row[]) => rows.filter(row => !row.hidden);

function window(rows: Row[], start: number, limit: number) {
  const end = Math.min(rows.length, start + limit);
  return { messages: shown(rows.slice(start, end)), ...(end < rows.length && end > start ? { newerCursor: `newer:${rows[end - 1]!.__openclaw.id}` } : {}) };
}

async function replay({ history: seed, steps, restored, registerNew = true, anchorGone = false, review = false, workspace = '' }: {
  history: (row: RowFactory, rows: Row[]) => void; steps: Step[]; restored?: Record<string, unknown>; registerNew?: boolean; anchorGone?: boolean; review?: boolean; workspace?: string;
}) {
  const rows: Row[] = Array.from({ length: 10 }, (_, i) => ({ role: 'user', content: `old ${i}`, timestamp: i + 1, __openclaw: { id: `old-${i}` } }));
  const row: RowFactory = (role, content, runId, idempotencyKey) => ({ role, content, ...(runId ? { runId } : {}), ...(idempotencyKey ? { idempotencyKey } : {}),
    timestamp: 1_000 + rows.length, __openclaw: { id: `row-${rows.length}` } });
  seed(row, rows);
  const session = { sessionKey: 'notes', sessionId: 'id-notes' };
  let failNextLatest = false;
  const history = vi.fn(async (_key: string, limit: number) => {
    if (failNextLatest) { failNextLatest = false; throw new Error('latest unavailable'); }
    return { ...session, sessionInfo: { sessionId: 'id-notes', lastActivityAt: rows.length }, messages: shown(rows).slice(-limit) };
  });
  // With `review`, the reader presses `G` while the check that finds the final is reading, and that restore fails.
  let pressG: (() => void) | undefined;
  const anchoredHistory = vi.fn(async (_key: string, read: { messageId: string; limit: number } | { cursor: string; limit: number }) => {
    if (pressG && rows.some(r => r.content === 'answer old')) { const press = pressG; pressG = undefined; failNextLatest = true; press(); }
    if ('cursor' in read) return { ...session, ...window(rows, rows.findIndex(r => `newer:${r.__openclaw.id}` === read.cursor) + 1, read.limit) };
    const at = anchorGone ? -1 : rows.findIndex(r => r.__openclaw.id === read.messageId);
    if (at < 0) return { ...session, messages: [] };
    return { ...session, ...window(rows, Math.max(0, Math.min(at - Math.floor(read.limit / 2), rows.length - read.limit)), read.limit) };
  });
  const client = { status: 'connected', connectionRevision: 1, history, anchoredHistory, followSession: async () => undefined, decorateMessages: (value: unknown) => value };
  const selectedRef = { current: 'notes' };
  const scene = new HistoryPublicationAuthority();
  const latestTail = new SessionHistoryCache();
  const visible = new SessionHistoryCache();
  const reviewRows: WorkspaceMessage[] = [{ id: 'old-2', role: 'user', text: 'old 2', source: 'history', sessionKey: 'notes' }];
  const windowMode = { current: review ? 'older' as const : 'latest' as const } as LatestHistoryActionsContext['windowMode'];
  if (review) visible.store('notes', reviewRows);
  const apply = (action: WorkspaceMessage[] | ((current: WorkspaceMessage[]) => WorkspaceMessage[]), current: WorkspaceMessage[]) => typeof action === 'function' ? action(current) : action;
  const latestRecovery = review ? new LatestHistoryRecovery() : undefined;
  const context: LatestHistoryActionsContext = {
    client: client as unknown as OpenClawClient, historyFreshness: new CanonicalHistoryFreshness(), selectedRef, latestRecovery,
    publicationAuthority: { current: scene }, latestRequestRevision: { current: 0 }, historySelectionRevision: { current: 0 },
    windowMode, reviewEntryIntent: { current: review ? 'deliberate' : null }, historyFailure: { current: null }, cursor: { current: null },
    archive: { current: null }, workspacePath: { current: workspace }, olderRequest: { current: new OlderHistoryRequestAuthority() },
    deferredLatestRefresh: { current: new HistoryRefreshDeferral() }, archiveRecovery: { current: new HistoryArchiveRecovery() },
    latestTailCache: { current: latestTail }, historyCache: { current: visible }, hydrateSharedNarration: async () => [],
    // The pane shows what a publication on its side writes. A latest publication is also the tail.
    setHistoryMessages: (key, action, side) => {
      const next = apply(action, side === 'latest' ? latestTail.restore(key) ?? [] : visible.restore(key) ?? []);
      visible.store(key, next);
      if (side === 'latest') latestTail.store(key, next);
    },
    setHistoryProblem: () => undefined, setCanLoadOlder: () => undefined, setLoadingOlder: () => undefined, onDetail: () => undefined,
    persistLater: () => undefined, persistHistoryReview: () => undefined, clearPersistedHistoryReview: () => undefined,
  };
  const { loadHistory, restoreLatestHistory } = createLatestHistoryActions(context);
  if (review) pressG = () => { void restoreLatestHistory(); };
  const updateSessionMessages = vi.fn(createSessionMessagePublisher({
    selectedRef, activeSessionKey: selectedRef, publicationAuthority: { current: scene }, windowMode,
    historyCache: { current: visible }, latestTailCache: { current: latestTail }, historyViewCache: { current: new SessionHistoryViewCache() },
    setMessageState: (action, key) => visible.store(key, apply(action, visible.restore(key) ?? [])),
    persistLater: () => undefined, persistHistoryReview: () => undefined,
  }));
  const pending = new PendingFinalAnswerRegistry();
  pending.restore(JSON.stringify([{ sessionKey: 'notes', runId: 'old', registeredAtMs: 1, exhausted: true, ...restored }]));
  // Four steady probes so far: the next one is owed at 15 minutes.
  for (let probe = 0; probe < 4; probe++) pending.noteSteadyProbe('notes');
  const persisted: string[] = [];
  const recovery = useGatewayFinalAnswerRecovery({
    client: client as unknown as OpenClawClient, selectedRef, runRegistry: { current: new SessionRunRegistry() },
    pendingFinalAnswers: { current: pending }, recoveryTasks: { current: new SessionRunMonitorOwners() }, scenePublicationAuthority: { current: scene },
    hasPublishedFinalForRun: () => false, loadHistory, updateSessionMessages,
    persistPendingFinalAnswers: () => persisted.push(pending.serialized()), persistRuns: vi.fn(), publishSelectedRun: vi.fn(), setDetail: vi.fn(),
    projectsRef: { current: [{ sessionKey: 'notes', path: workspace } as WorkspaceProject] },
  });
  if (registerNew) {
    rows.push(row('user', 'go', 'new')); rows.push(row('assistant', 'answer new', 'new'));
    pending.register('notes', 'new');
    recovery.startFinalAnswerRecovery('notes', 'new');
  } else recovery.startFinalAnswerRecovery('notes', 'old');
  let recoveredAtMs: number | undefined; let latestReadsAtRecovery = 0;
  let atRecovery: { windowMode: string; visible: WorkspaceMessage[]; revealArmed: boolean } | undefined;
  for (let ms = 250; ms <= 32 * MINUTE; ms += 250) {
    await vi.advanceTimersByTimeAsync(250);
    for (const step of steps) if (ms === step.atS * 1_000) step.push(row, rows);
    if (recoveredAtMs === undefined && !pending.owns('notes', 'old')) {
      recoveredAtMs = ms; latestReadsAtRecovery = history.mock.calls.length;
      atRecovery = { windowMode: windowMode.current, visible: visible.restore('notes') ?? [], revealArmed: latestRecovery?.presentation('preserve-review') === 'reveal-current' };
    }
  }
  scene.suspend();
  await Promise.all(background.tasks);
  const tail = latestTail.restore('notes') ?? [];
  return { recoveredAtMs, latestReadsAtRecovery, anchored: anchoredHistory.mock.calls, persisted, tail, updateSessionMessages, atRecovery };
}

const burst = (atS: number, count: number): Step => ({ atS, push: (row, rows) => { for (let i = 0; i < count; i++) rows.push(row('toolResult', `tool ${i}`)); } });
const lands = (atS: number, runId?: string): Step => ({ atS, push: (row, rows) => rows.push(row('assistant', 'answer old', runId)) });
const oldPrompt = (row: RowFactory, rows: Row[]) => rows.push(row('user', 'ask old', 'old', 'old:user'));
const keyOnlyPrompt = (row: RowFactory, rows: Row[]) => rows.push(row('user', 'ask old', undefined, 'old:user'));
const callsOf = (calls: Array<[string, { messageId: string } | { cursor: string }]>) => calls.map(call => 'cursor' in call[1] ? call[1].cursor : call[1].messageId);

beforeEach(() => {
  vi.stubGlobal('AbortController', NativeAbortController);
  vi.useFakeTimers();
  background.tasks = [];
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('finds a final that lands after the cadence decayed and is pushed out of the newest window, and shows it at its place (fails on main: pending at 32 min; on round 1 the answer stayed absent)', async () => {
  // The newer run's ladder ends at 47.5 s. Steady checks: 107.5, 227.5, 467.5, 947.5 and 1847.5 s.
  const result = await replay({ history: oldPrompt, steps: [lands(500, 'old'), burst(600, 81)] });
  expect(result.recoveredAtMs).toBe(947_500);
  // The check read the run's turn where it is and did not reread the newest window for it.
  expect(result.anchored[0]?.[1]).toEqual({ messageId: 'row-10', limit: 80 });
  // The newer run's fast ladder read the newest window, and the found final one more time.
  expect(result.latestReadsAtRecovery).toBe(8);
  expect(result.persisted.some(value => value.includes('"promptMessageId":"row-10"'))).toBe(true);
  // The answer is in the transcript, after its prompt and before the burst that pushed it out.
  const ids = result.tail.map(row => row.id);
  const answer = result.tail.findIndex(row => row.text === 'answer old');
  expect(answer).toBeGreaterThan(ids.indexOf('row-10'));
  expect(answer).toBeLessThan(ids.indexOf('row-15'));
  expect(result.tail.filter(row => row.text === 'answer old')).toHaveLength(1);
  expect(result.tail.find(row => row.id === 'live-run-old')?.text).toMatch(/^✓ done/);
}, 20_000);

it('follows newer pages when the final landed long after the prompt (fails on main: pending at 32 min)', async () => {
  const result = await replay({ history: oldPrompt, steps: [burst(300, 150), lands(500, 'old'), burst(600, 81)] });
  expect(result.recoveredAtMs).toBe(947_500);
  // Each check continues where the previous one stopped: at the newest row when it reached the end, else at its cursor.
  // 467.5 s reads three pages to the end. 947.5 s anchors on the newest row examined and finds the final in that window.
  expect(callsOf(result.anchored)).toEqual(['row-10', 'row-12', 'row-12', 'newer:row-79', 'newer:row-159', 'row-162']);
  expect(result.tail.some(row => row.text === 'answer old')).toBe(true);
}, 20_000);

it('keeps the Gateway cursor across checks, so pages of hidden rows are not reread and a final beyond six pages is reached (fails on round 1)', async () => {
  const hiddenRun = (row: RowFactory, rows: Row[]) => {
    oldPrompt(row, rows);
    for (let i = 0; i < 600; i++) rows.push({ ...row('toolResult', `hidden ${i}`), hidden: true });
    rows.push(row('assistant', 'answer old', 'old'));
    for (let i = 0; i < 100; i++) rows.push(row('toolResult', `after ${i}`));
  };
  const result = await replay({ history: hiddenRun, registerNew: false, restored: { promptMessageId: 'row-10' }, steps: [] });
  expect(result.recoveredAtMs).toBe(1_800_250);
  // Six pages at 900 s, five of them empty. The next check continues from the sixth page's cursor.
  expect(callsOf(result.anchored)).toEqual(['row-10', 'newer:row-79', 'newer:row-159', 'newer:row-239', 'newer:row-319', 'newer:row-399',
    'newer:row-479', 'newer:row-559']);
  expect(result.tail.some(row => row.text === 'answer old')).toBe(true);
}, 20_000);

it('settles a reply without a run inside its still-open turn, by its submission key (fails on main: pending at 32 min)', async () => {
  // The only obligation already ran its fast path: one prompt check, then 15 minutes.
  const result = await replay({ history: keyOnlyPrompt, registerNew: false, steps: [lands(60), burst(120, 100)] });
  expect(result.recoveredAtMs).toBe(900_250);
  expect(result.tail.some(row => row.text === 'answer old')).toBe(true);
}, 20_000);

it('never settles a reply without a run that lands after another turn opened, on either read', async () => {
  const another: Step = { atS: 30, push: (row, rows) => rows.push(row('user', 'queued next')) };
  const result = await replay({ history: keyOnlyPrompt, registerNew: false, steps: [another, lands(60), burst(120, 100)] });
  expect(result.recoveredAtMs).toBeUndefined();
  expect(result.anchored.length).toBeGreaterThan(0);
}, 20_000);

it('never settles a late-imported reply without a run that sorts before the prompt, after a check moved past the prompt (fails on round 1)', async () => {
  // Legacy rows are ordered by time. The reply is appended after the frontier but is older than the prompt.
  const late: Step = { atS: 1_000, push: (_row, rows) => rows.push({ role: 'assistant', content: 'answer old', timestamp: 1_005, __openclaw: { id: 'late-import' } }) };
  const result = await replay({ history: keyOnlyPrompt, registerNew: false, steps: [burst(120, 5), late] });
  expect(callsOf(result.anchored)).toEqual(['row-10', 'row-15']);
  expect(result.recoveredAtMs).toBeUndefined();
}, 20_000);

it('resumes from the saved prompt after a restart, when the prompt is far outside the newest window (fails on main: pending at 32 min)', async () => {
  const far = (row: RowFactory, rows: Row[]) => { keyOnlyPrompt(row, rows); for (let i = 0; i < 200; i++) rows.push(row('toolResult', `early ${i}`)); };
  const result = await replay({ history: far, registerNew: false, restored: { promptMessageId: 'row-10' }, steps: [lands(60), burst(120, 100)] });
  expect(result.recoveredAtMs).toBe(900_250);
}, 20_000);

it('publishes a found final that is still inside the newest window, as recovery always has', async () => {
  const result = await replay({ history: oldPrompt, steps: [lands(500, 'old')] });
  expect(result.recoveredAtMs).toBe(947_500);
  expect(result.tail.filter(row => row.text === 'answer old')).toHaveLength(1);
  expect(result.updateSessionMessages).toHaveBeenCalled();
}, 20_000);

it('falls back to the newest window when the anchor is gone, and still finds a final there', async () => {
  const result = await replay({ history: oldPrompt, anchorGone: true, steps: [lands(500, 'old')] });
  expect(result.recoveredAtMs).toBe(947_500);
  expect(result.anchored.length).toBe(1);
}, 20_000);

it('keeps a mounted review when the reader presses G during the anchored check and that restore fails (fails on round 1)', async () => {
  const result = await replay({ history: oldPrompt, review: true, steps: [lands(500, 'old'), burst(600, 81)] });
  expect(result.recoveredAtMs).toBe(947_500);
  // Recovery neither inherited the armed reveal nor replaced the review, and left the reader's G pending.
  expect(result.atRecovery?.windowMode).toBe('older');
  expect(result.atRecovery?.visible.map(row => row.id)).toEqual(['old-2']);
  expect(result.atRecovery?.revealArmed).toBe(true);
  // The answer reached the latest tail, which the reader sees on returning to it.
  expect(result.tail.some(row => row.text === 'answer old')).toBe(true);
}, 20_000);

it('shows a found final with its relative image resolved against the project folder (fails on round 2)', async () => {
  const withImage: Step = { atS: 500, push: (row, rows) => rows.push(row('assistant', 'answer old\nMEDIA:shots/b.png', 'old')) };
  const result = await replay({ history: oldPrompt, steps: [withImage, burst(600, 81)], workspace: '/Users/fixture/repo' });
  expect(result.recoveredAtMs).toBe(947_500);
  const answer = result.tail.filter(row => row.text.startsWith('answer old'));
  expect(answer).toHaveLength(1);
  expect(answer[0]!.attachments?.map(item => decodeURIComponent(item.uri ?? ''))).toEqual(['/__openclaw__/assistant-media?source=/Users/fixture/repo/shots/b.png']);
}, 20_000);

it('shows a found final after its own prompt when an earlier compaction marker is still in the tail (fails on round 2)', async () => {
  const markerThenPrompt = (row: RowFactory, rows: Row[]) => {
    rows.push(row('system', 'Pre-compaction memory flush. Summary follows.'));
    oldPrompt(row, rows);
  };
  // The burst pushes the answer out of the newest window. The tail still holds the marker and the prompt.
  const result = await replay({ history: markerThenPrompt, steps: [lands(500, 'old'), burst(600, 81)] });
  expect(result.recoveredAtMs).toBe(947_500);
  const ids = result.tail.map(row => row.id);
  expect(result.tail.find(row => row.id === 'row-10')?.role).toBe('boundary');
  const answer = result.tail.findIndex(row => row.text === 'answer old');
  expect(answer).toBeGreaterThan(ids.indexOf('row-11'));
  expect(result.tail.filter(row => row.text === 'answer old')).toHaveLength(1);
}, 20_000);

it('shows the run\'s own final when a follow-up prompt and its reply without a run follow it before a burst (fails on round 3: the follow-up\'s reply was taken)', async () => {
  const followUp: Step = { atS: 60, push: (row, rows) => rows.push(row('user', 'follow up', 'next', 'next:user')) };
  const nextReply: Step = { atS: 80, push: (row, rows) => rows.push(row('assistant', 'answer next')) };
  const result = await replay({ history: oldPrompt, registerNew: false, steps: [followUp, lands(70, 'old'), nextReply, burst(120, 100)] });
  expect(result.recoveredAtMs).toBe(900_250);
  expect(result.anchored[0]?.[1]).toEqual({ messageId: 'row-10', limit: 80 });
  const ids = result.tail.map(row => row.id);
  const answer = result.tail.findIndex(row => row.text === 'answer old');
  expect(answer).toBeGreaterThan(ids.indexOf('row-10'));
  expect(result.tail.filter(row => row.text === 'answer old')).toHaveLength(1);
  expect(result.tail.some(row => row.text === 'answer next')).toBe(false);
}, 20_000);

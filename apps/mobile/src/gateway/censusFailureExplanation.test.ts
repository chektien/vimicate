import { describe, expect, it } from 'vitest';
import { SessionRunRegistry } from './sessionRunRegistry';
import { applySessionRegistryCensus, captureSessionCensusRequests, refreshSelectedSessionRunTruth } from './sessionRegistryLifecycle';
import { sessionFailureNotices } from './sessionFailureNotice';
import { canonicalHistoryToken } from './canonicalHistoryFreshness';
import { projectRunFailureMeta, projectRunGlyph, projectRunLabel, projectsWithRunPhases, runPhaseWitness } from '../workspace/runProjectPresentation';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

// 23 Nov 2026 (OpenClaw 11.4): a restart re-sent a killed subagent's completion
// notice into its parent thread eight times. Each NO_REPLY was recorded as a
// failure, so the census reported the thread `failed` with no lastRunId,
// endedAt or lastRunError. The card turned solid red with nothing to explain it.
const sessionKey = 'agent:main:direct:vimicate-ios:project:dotfiles';
const generation = '11111111-1111-4111-8111-111111111111';
const project: WorkspaceProject = { id: 'dotfiles', sessionKey, name: 'dotfiles', path: '~', branch: '—', starred: false, threadCount: 1, state: 'idle', sessionId: generation, updatedAt: 1 };
const announceRun = 'announce:v1:agent:main:subagent:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222';
const bare = (status = 'failed', extra: Record<string, unknown> = {}) => ({ sessions: [{ key: sessionKey, sessionId: generation, status, hasActiveRun: false, activeRunIds: [], ...extra }] });
function census(registry: SessionRunRegistry, payload: Record<string, unknown>) {
  applySessionRegistryCensus(registry, payload, captureSessionCensusRequests(registry), () => undefined);
  return projectsWithRunPhases([project], registry)[0]!;
}

describe('a red card explains itself', () => {
  it('shows a failed background delivery as a hollow ring with its reason on the card', () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, announceRun);
    const card = census(registry, bare());
    expect(card).toMatchObject({ state: 'error', runPhase: 'background-failed' });
    expect(projectRunGlyph(card.runPhase)).toMatchObject({ symbol: '○', tone: 'backgroundFailed' });
    expect(projectRunLabel(card.runPhase)).toBe('background delivery failed');
    expect(projectRunFailureMeta(card.runPhase)).toBe('background delivery failed');
  });

  it('shows ordinary red when the Gateway names a different last run than the tracked background one', () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, announceRun);
    const card = census(registry, bare('failed', { lastRunId: 'prompt-b' }));
    expect(card).toMatchObject({ state: 'error', runPhase: 'failed' });
    expect(projectRunFailureMeta(card.runPhase)).toBe('last run failed');
    // Later named rows for other sessions never evict it.
    for (let i = 0; i < 200; i++) applySessionRegistryCensus(registry, { sessions: [{ key: `other-${i}`, status: 'done', hasActiveRun: false, lastRunId: `r-${i}` }] }, new Map(), () => undefined);
    expect(projectsWithRunPhases([project], registry)[0]).toMatchObject({ runPhase: 'failed' });
    // A newly tracked run forgets the old census name.
    registry.registerRun(sessionKey, 'cron:nightly:8');
    expect(census(registry, bare())).toMatchObject({ runPhase: 'background-failed' });
  });

  it('records the named run from the selected-session census fallback too', async () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, announceRun);
    await refreshSelectedSessionRunTruth({ listSessions: async () => bare('failed', { lastRunId: 'prompt-b' }), serverVersion: '2026.11.6' }, registry, sessionKey);
    expect(projectsWithRunPhases([project], registry)[0]).toMatchObject({ runPhase: 'failed' });
  });

  it('never lets a stale census restore the ring, and republishes when a fallback corrects it', async () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, announceRun);
    expect(census(registry, bare())).toMatchObject({ runPhase: 'background-failed' });
    const changed = await refreshSelectedSessionRunTruth({ listSessions: async () => bare('failed', { lastRunId: 'prompt-b' }), serverVersion: '2026.11.6' }, registry, sessionKey);
    expect(changed).toBe(true);
    expect(projectsWithRunPhases([project], registry)[0]).toMatchObject({ runPhase: 'failed' });
    const stale = new Map([[sessionKey, { runId: 'older', liveFrameRevision: 0 }]]);
    applySessionRegistryCensus(registry, bare('failed', { lastRunId: announceRun }), stale, () => undefined);
    expect(projectsWithRunPhases([project], registry)[0]).toMatchObject({ runPhase: 'failed' });
    // A census the stale guard rejects still vetoes the ring when it names another run.
    const inflight = new SessionRunRegistry(); inflight.registerRun(sessionKey, announceRun);
    const requests = captureSessionCensusRequests(inflight); inflight.finishRun(sessionKey, announceRun, 'failed');
    applySessionRegistryCensus(inflight, bare('failed', { lastRunId: 'prompt-b' }), requests, () => undefined);
    expect(projectsWithRunPhases([project], inflight)[0]).toMatchObject({ runPhase: 'failed' });
    // A submission retires the veto with the failure it described.
    inflight.beginSubmission(sessionKey); inflight.rejectSubmission(sessionKey);
    expect(inflight.backgroundRingVetoed(sessionKey)).toBe(false);
    // A late rejection after a conflicting census also retires its veto.
    const late = new SessionRunRegistry(); late.beginSubmission(sessionKey); late.registerRun(sessionKey, announceRun);
    applySessionRegistryCensus(late, bare('failed', { lastRunId: 'prompt-b' }), captureSessionCensusRequests(late), () => undefined);
    expect(late.backgroundRingVetoed(sessionKey)).toBe(true);
    late.rejectSubmission(sessionKey);
    expect(late.backgroundRingVetoed(sessionKey)).toBe(false);
    // An accepted late census naming the background run cannot undo the veto either.
    census(registry, bare('failed', { lastRunId: announceRun }));
    expect(projectsWithRunPhases([project], registry)[0]).toMatchObject({ runPhase: 'failed' });
  });

  it('treats a cron run the same way', () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, 'cron:nightly:7');
    expect(census(registry, bare())).toMatchObject({ runPhase: 'background-failed' });
  });

  it('keeps a failed prompt solid red with its own reason', () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, 'prompt-run');
    const card = census(registry, bare());
    expect(card).toMatchObject({ state: 'error', runPhase: 'failed' });
    expect(projectRunGlyph(card.runPhase)).toMatchObject({ tone: 'failed' });
    expect(projectRunFailureMeta(card.runPhase)).toBe('last run failed');
  });

  it('clears the ring and the reason when the next run starts and finishes', () => {
    const registry = new SessionRunRegistry(); registry.registerRun(sessionKey, announceRun);
    const quiet = census(registry, bare());
    registry.registerRun(sessionKey, 'next-prompt');
    expect(projectsWithRunPhases([quiet], registry)[0]).toMatchObject({ state: 'running' });
    registry.finishRun(sessionKey, 'next-prompt');
    const cleared = projectsWithRunPhases([quiet], registry)[0]!;
    expect(projectRunGlyph(cleared.runPhase)).toBeNull();
    expect(projectRunFailureMeta(cleared.runPhase)).toBe('');
  });

  it('shows nothing for a Stop the user confirmed or a card that was never tracked', () => {
    const stopped = new SessionRunRegistry(); stopped.registerRun(sessionKey, 'stopped-run');
    stopped.beginStopRequest(sessionKey, 'stopped-run')(true);
    expect(projectRunFailureMeta(census(stopped, bare('killed')).runPhase)).toBe('');
    expect(projectRunFailureMeta(census(new SessionRunRegistry(), bare()).runPhase)).toBe('');
  });

  it('never changes freshness witnesses merely because a failure is drawn as a ring', () => {
    expect(runPhaseWitness('background-failed')).toBe(runPhaseWitness('failed'));
    const ring = canonicalHistoryToken('r', { ...project, state: 'error', runPhase: 'background-failed' }, null);
    expect(ring).toBe(canonicalHistoryToken('r', { ...project, state: 'error', runPhase: 'failed' }, null));
  });

  it('leaves the 11.6 transcript receipt unchanged when the Gateway names the run', () => {
    const row = bare('failed', { lastRunId: announceRun, endedAt: 1_795_350_937_419 });
    const [notice] = sessionFailureNotices(row, [project]);
    expect(notice).toMatchObject({ runId: announceRun, role: 'error' });
    expect(notice!.text).toMatch(/^Background result delivery failed\./);
  });
});

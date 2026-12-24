import { gatewayRunTruthReadUnavailable, gatewayRunTargetRefusal } from './gatewayRequestDelivery';
import type { SessionRunPhase, SessionRunRegistry } from './sessionRunRegistry';

export type SessionRegistryLifecycleSignal = {
  sessionKey: string;
  runId: string;
  phase: Extract<SessionRunPhase, 'running' | 'completed' | 'failed'>;
  authoritativeNoActiveRun?: boolean;
  authoritativeActiveWithoutRun?: boolean;
  /** Presentation only: the last run a no-active row named. Never lifecycle authority. */
  lastRunId?: string;
};

export type SessionRegistryCensusReader = {
  listSessions: () => Promise<Record<string, unknown>>;
  readSessionRunTruth?: (sessionKey: string) => Promise<Record<string, unknown>>;
  serverVersion?: unknown;
};

/** Starting with 11.5, session census IDs include queued inputs. */
export function gatewayCensusCanNameRun(version: unknown) {
  const release = typeof version === 'string' ? /^(\d+)\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version) : null;
  if (!release) return true; // Preserve compatibility with older handshakes.
  const [, year, month, day] = release;
  return Number(year) < 2026 || (Number(year) === 2026 && (Number(month) < 11 || (Number(month) === 11 && Number(day) < 5)));
}

export function sessionRegistryLifecycleSignals(payload: Record<string, unknown>, censusCanNameRun = true): SessionRegistryLifecycleSignal[] {
  const rows = ['sessions', 'items', 'results'].flatMap((key) => Array.isArray(payload[key]) ? payload[key] as unknown[] : []).slice(0, 1_000);
  const signals: SessionRegistryLifecycleSignal[] = [];
  for (const value of rows) {
    const session = record(value); const sessionKey = text(session.sessionKey) || text(session.key) || text(session.id); if (!sessionKey) continue;
    const status = (text(session.status) || text(session.state)).toLowerCase();
    const activeRunIds = Array.isArray(session.activeRunIds) ? session.activeRunIds.map(text).filter(Boolean) : null;
    const runId = censusCanNameRun ? text(session.runId) || text(session.activeRunId) || activeRunIds?.[0] || '' : '';
    const lastRunId = text(session.lastRunId);
    const authoritativeNoActiveRun = session.hasActiveRun === false || activeRunIds?.length === 0;
    // Explicit active-run presence or absence wins over a lagging aggregate
    // status label in either direction.
    if (session.hasActiveRun === true || Boolean(activeRunIds?.length)) {
      signals.push({ sessionKey, runId, phase: 'running', ...(runId ? {} : { authoritativeActiveWithoutRun: true }) });
    }
    else if (authoritativeNoActiveRun) signals.push({ sessionKey, runId: '', phase: /(?:error|fail|timeout|timed out|killed|abort|cancel)/.test(status) ? 'failed' : 'completed', authoritativeNoActiveRun: true, ...(lastRunId ? { lastRunId } : {}) });
    else if (/(?:run|stream|queue|processing)/.test(status)) signals.push({ sessionKey, runId, phase: 'running' });
    else if (/^(?:done|complete|completed|success|succeeded|ok|idle)$/.test(status)) signals.push({ sessionKey, runId, phase: 'completed', ...(authoritativeNoActiveRun ? { authoritativeNoActiveRun: true } : {}) });
    else if (/(?:error|fail|timeout|timed out|killed|abort|cancel)/.test(status)) signals.push({ sessionKey, runId, phase: 'failed', ...(authoritativeNoActiveRun ? { authoritativeNoActiveRun: true } : {}) });
  }
  return signals;
}

/**
 * A complete sessions census is authoritative about the active run identity.
 * Steering RPCs may return short-lived operation ids; when the census names a
 * different active run, replace that local operation ownership instead of
 * rejecting the stronger observation as an out-of-scope event.
 */
export type SessionCensusRequest = { runId: string; liveFrameRevision: number };

export function captureSessionCensusRequests(registry: SessionRunRegistry) {
  return new Map(registry.trackedSessionKeys().map(sessionKey =>
    [sessionKey, { runId: registry.runFor(sessionKey), liveFrameRevision: registry.liveFrameRevisionFor(sessionKey) }] as const));
}

export function applySessionRegistryCensus(registry: SessionRunRegistry, payload: Record<string, unknown>, requests: Map<string, SessionCensusRequest>, onActiveRun: (sessionKey: string, runId: string) => void, censusCanNameRun = true) {
  let changed = false;
  for (const signal of sessionRegistryLifecycleSignals(payload, censusCanNameRun)) {
    changed = applySessionRegistryLifecycleSignal(registry, signal, requests.get(signal.sessionKey) ?? { runId: '', liveFrameRevision: 0 }) || changed;
    // Active-run truth retires stale presentation, not another run's unread final.
    if (signal.phase === 'running' && signal.runId) onActiveRun(signal.sessionKey, signal.runId);
  }
  return changed;
}

/** Every census path checks the named last run against the failure the card
 * shows, for card presentation only. A veto only ever moves the card back to
 * the baseline's solid red, so even a stale read may record one. A new veto
 * is a change, so the caller republishes the card. */
export function applySessionRegistryLifecycleSignal(registry: SessionRunRegistry, signal: SessionRegistryLifecycleSignal, request?: SessionCensusRequest) {
  const changed = applyLifecycleSignal(registry, signal, request);
  return (signal.lastRunId ? registry.noteCensusLastRun(signal.sessionKey, signal.lastRunId) : false) || changed;
}

function applyLifecycleSignal(registry: SessionRunRegistry, signal: SessionRegistryLifecycleSignal, request?: SessionCensusRequest) {
  const trackedRun = registry.runFor(signal.sessionKey);
  const trackedPhase = registry.phaseFor(signal.sessionKey);
  if (request && (request.runId !== trackedRun
    || registry.liveFrameRevisionFor(signal.sessionKey) > request.liveFrameRevision)) return false;
  if (signal.phase === 'running') {
    if (signal.runId && trackedRun !== signal.runId) {
      registry.registerRun(signal.sessionKey, signal.runId);
      registry.observePhase(signal.sessionKey, 'running', signal.runId);
      return true;
    }
    // Active presence is not evidence that an approval was answered.
    if (trackedPhase === 'needs-user') return false;
    if (!trackedRun && signal.authoritativeActiveWithoutRun) return registry.observeRunlessPresence(signal.sessionKey, true);
    return trackedRun || trackedPhase === 'uncertain' || trackedPhase === 'waiting' || trackedPhase === 'running'
      ? registry.observePhase(signal.sessionKey, 'running', signal.runId)
      : false;
  }
  // A terminal label alone cannot distinguish an older completed run from a
  // newer tracked replacement. A complete census that explicitly reports no
  // active run can: bind that negative fact to the one locally tracked owner
  // so a completed thread cannot retain a stale Stop button indefinitely.
  if (!signal.runId) {
    if (!signal.authoritativeNoActiveRun) return false;
    const clearedPresence = registry.observeRunlessPresence(signal.sessionKey, false);
    return (trackedRun ? registry.observePhase(signal.sessionKey, signal.phase, trackedRun) : false) || clearedPresence;
  }
  return trackedRun || trackedPhase === 'uncertain' || trackedPhase === 'needs-user' || trackedPhase === 'waiting' || trackedPhase === 'running'
    ? registry.observePhase(signal.sessionKey, signal.phase, signal.runId)
    : false;
}

/**
 * Reconcile one selected session from a fresh, complete census without
 * republishing the project list or transcript. Project reselection uses this
 * narrow path so a restored local run owner cannot leave Stop visible after
 * OpenClaw has already reported that the thread is terminal.
 */
export async function refreshSelectedSessionRunTruth(
  reader: SessionRegistryCensusReader,
  registry: SessionRunRegistry,
  sessionKey: string,
  isCurrent: () => boolean = () => true,
) {
  if (!sessionKey) return false;
  const request = { runId: registry.runFor(sessionKey), liveFrameRevision: registry.liveFrameRevisionFor(sessionKey) };
  let payload: Record<string, unknown>;
  let canNameRun = gatewayCensusCanNameRun(reader.serverVersion);
  try {
    if (reader.readSessionRunTruth) {
      payload = { sessions: [(await reader.readSessionRunTruth(sessionKey)).session] };
      canNameRun = true;
    } else payload = await reader.listSessions();
  } catch (error) {
    if (!reader.readSessionRunTruth || !gatewayRunTruthReadUnavailable(error) || !isCurrent()) throw error;
    payload = await reader.listSessions(); // Older hosts retain census recovery, never guessed IDs.
  }
  if (!isCurrent()) return false;
  const signal = sessionRegistryLifecycleSignals(payload, canNameRun).find((candidate) => candidate.sessionKey === sessionKey);
  return signal ? applySessionRegistryLifecycleSignal(registry, signal, request) : false;
}

/**
 * An expired wait proves nothing about its run, and the census never lists an
 * archived or deleted thread, so a run kept for one was asked about forever.
 * The Gateway's own answer for that one thread ends it. No such thread forgets
 * the run. A thread without an active run settles it as a census row would, but
 * only when it was `seenIdle` before: a run that ended since the wait expired
 * is reported by the next wait, which also reads its answer.
 */
export async function settleRunWithoutCensus(reader: Pick<SessionRegistryCensusReader, 'readSessionRunTruth'>, registry: SessionRunRegistry, sessionKey: string, isCurrent: () => boolean, seenIdle: boolean) {
  const request = { runId: registry.runFor(sessionKey), liveFrameRevision: registry.liveFrameRevisionFor(sessionKey) };
  if (!reader.readSessionRunTruth || !request.runId) return { settled: false, idle: false };
  const { session } = await reader.readSessionRunTruth(sessionKey);
  if (!isCurrent()) return { settled: false, idle: false };
  if (session === null) return { idle: false, settled: registry.liveFrameRevisionFor(sessionKey) === request.liveFrameRevision && registry.forgetRun(sessionKey, request.runId) };
  const signal = sessionRegistryLifecycleSignals({ sessions: [session] }).find(candidate => candidate.sessionKey === sessionKey);
  const idle = signal?.authoritativeNoActiveRun === true;
  return { idle, settled: idle && seenIdle && applySessionRegistryLifecycleSignal(registry, signal!, request) };
}

function record(value: unknown): Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function text(value: unknown) { return typeof value === 'string' ? value.trim() : ''; }


/** A refusal permits identity repair, never replay or rebinding to IDs in the
 * error payload. A later explicit Send uses the newly published runtime fact. */
export async function recoverRefusedSessionRunTruth(
  error: unknown, reader: SessionRegistryCensusReader, registry: SessionRunRegistry,
  sessionKey: string, expectedRunId: string, isCurrent: () => boolean, onChanged: () => void,
) {
  if (!expectedRunId || gatewayRunTargetRefusal(error)?.expectedActiveRunId !== expectedRunId) return '';
  try { if (registry.runFor(sessionKey) === expectedRunId && await refreshSelectedSessionRunTruth(reader, registry, sessionKey, isCurrent)) onChanged(); }
  catch { /* Preserve the original refusal and draft if recovery is unavailable. */ }
  return isCurrent() && error instanceof Error ? error.message : '';
}

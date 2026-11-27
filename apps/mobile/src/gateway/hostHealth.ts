/**
 * Host and Gateway overload, as read from the Vimicate plugin's
 * `vimicate.host.health`, including the Gateway's own first-response time for
 * history reads from every client. This module validates the untrusted
 * payload, decides the status-line level with hysteresis, and words the
 * segment and its detail. It has no timers or I/O; `useHostHealth` owns polling.
 */
export const HOST_HEALTH_METHOD = 'vimicate.host.health';

export type MemoryPressure = 'normal' | 'warning' | 'critical' | 'unknown';
export type HostHealthConsumer = { name: string; cpuPercent: number; count: number };
export type HostHealthSnapshot = {
  hostName: string;
  load: [number, number, number];
  cores: number;
  memoryPressure: MemoryPressure;
  gatewayStallMaxMs: number | null;
  historyP90Ms: number | null;
  historySamples: number;
  top: HostHealthConsumer[];
  /** The host reused an earlier listing because its latest one failed. */
  topStale: boolean;
};
export type HostHealthLevel = 'healthy' | 'warning' | 'critical';
/** `calm` counts consecutive readings below the current level's exit band, and `calmLevel` is the highest level any of them still held.
 * `cause` is the metric that set the level, kept while hysteresis holds it. */
export type HostHealthCause = 'load' | 'reads';
export type HostHealthState = { level: HostHealthLevel; cause: HostHealthCause; calm: number; calmLevel: HostHealthLevel; calmCause: HostHealthCause; misses: number; snapshot: HostHealthSnapshot | null };
export type HostHealthSegment = { text: string; tone: 'warning' | 'critical'; label: string };

/** Starting thresholds from Chek's brief; tune here. */
export const HOST_HEALTH_THRESHOLDS = {
  warning: { load5: 40, historyP90Ms: 2000 },
  critical: { load5: 80, historyP90Ms: 5000 },
  /** A level clears only below this fraction of its entry threshold… */
  exitFraction: 0.8,
  /** …for this many consecutive readings. */
  calmReadings: 2,
  /** A p90 over fewer reads is noise. */
  minHistorySamples: 5,
  /** Failed or unreadable readings before the segment stops claiming anything. */
  maxMisses: 2,
} as const;

export const INITIAL_HOST_HEALTH: HostHealthState = { level: 'healthy', cause: 'load', calm: 0, calmLevel: 'healthy', calmCause: 'load', misses: 0, snapshot: null };

const PRESSURES: readonly MemoryPressure[] = ['normal', 'warning', 'critical', 'unknown'];
const finite = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
const optionalMs = (value: unknown) => (value === null ? null : finite(value, 86_400_000) ? value : undefined);

export function parseHostHealth(value: unknown): HostHealthSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (payload.schemaVersion !== 1) return null;
  const wireLoad = payload.load;
  if (!Array.isArray(wireLoad) || wireLoad.length !== 3 || !wireLoad.every((entry) => finite(entry, 100_000))) return null;
  const load = wireLoad as [number, number, number];
  if (!finite(payload.cores, 4096) || !Number.isInteger(payload.cores)) return null;
  const memoryPressure = PRESSURES.includes(payload.memoryPressure as MemoryPressure) ? payload.memoryPressure as MemoryPressure : 'unknown';
  const gatewayStallMaxMs = optionalMs(payload.gatewayStallMaxMs5m);
  const historyP90Ms = optionalMs(payload.historyP90Ms5m);
  if (gatewayStallMaxMs === undefined || historyP90Ms === undefined) return null;
  const historySamples = finite(payload.historySamples5m, 100_000) ? Math.floor(payload.historySamples5m) : 0;
  const top = Array.isArray(payload.top) ? payload.top.slice(0, 3).flatMap((entry): HostHealthConsumer[] => {
    if (!entry || typeof entry !== 'object') return [];
    const { name, cpuPercent, count } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || !finite(cpuPercent, 100_000) || !finite(count, 100_000)) return [];
    return [{ name: name.replace(/[\u0000-\u001f\u007f/]/gu, '').slice(0, 40), cpuPercent: Math.round(cpuPercent), count: Math.max(1, Math.floor(count)) }];
  }) : [];
  const hostName = typeof payload.hostName === 'string' ? payload.hostName.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, 40).trim() : '';
  return { hostName: hostName || 'host', load: [load[0], load[1], load[2]], cores: payload.cores, memoryPressure, gatewayStallMaxMs, historyP90Ms, historySamples, top, topStale: payload.topStale === true };
}

const rank: Record<HostHealthLevel, number> = { healthy: 0, warning: 1, critical: 2 };
const higher = (left: HostHealthLevel, right: HostHealthLevel) => (rank[left] >= rank[right] ? left : right);

function countedP90(snapshot: HostHealthSnapshot) {
  return snapshot.historyP90Ms !== null && snapshot.historySamples >= HOST_HEALTH_THRESHOLDS.minHistorySamples ? snapshot.historyP90Ms : null;
}

type Limits = { load5: number; historyP90Ms: number };
function metricLevel(value: number | null, key: keyof Limits, fraction: number): HostHealthLevel {
  if (value === null) return 'healthy';
  return value > HOST_HEALTH_THRESHOLDS.critical[key] * fraction ? 'critical' : value > HOST_HEALTH_THRESHOLDS.warning[key] * fraction ? 'warning' : 'healthy';
}
const loadLevel = (snapshot: HostHealthSnapshot, fraction: number) => metricLevel(snapshot.load[1], 'load5', fraction);
const readLevel = (snapshot: HostHealthSnapshot, fraction: number) => metricLevel(countedP90(snapshot), 'historyP90Ms', fraction);
/** The level this reading reaches, with every entry threshold scaled by `fraction`. */
const levelAt = (snapshot: HostHealthSnapshot, fraction: number) => higher(loadLevel(snapshot, fraction), readLevel(snapshot, fraction));
/** The metric reaching the higher level at these thresholds; load wins a tie. */
const causeAt = (snapshot: HostHealthSnapshot, fraction: number): HostHealthCause => (rank[readLevel(snapshot, fraction)] > rank[loadLevel(snapshot, fraction)] ? 'reads' : 'load');

/**
 * Escalate on the first reading over a threshold. Step down only after
 * `calmReadings` consecutive readings below `exitFraction` of the current
 * level's threshold, and then only to the highest level those readings still
 * held, so a load hovering at 40 does not flicker and critical cannot skip
 * warning on one low reading. An unreadable reading breaks a calm run and
 * holds the level once; a second clears everything, so a dead Gateway never
 * keeps showing an old warning.
 */
export function nextHostHealth(previous: HostHealthState, reading: HostHealthSnapshot | null): HostHealthState {
  if (!reading) {
    const misses = previous.misses + 1;
    return misses >= HOST_HEALTH_THRESHOLDS.maxMisses ? INITIAL_HOST_HEALTH : { ...previous, calm: 0, calmLevel: 'healthy', calmCause: 'load', misses };
  }
  const entered = levelAt(reading, 1);
  const held = { calm: 0, calmLevel: 'healthy' as HostHealthLevel, calmCause: 'load' as HostHealthCause, misses: 0, snapshot: reading };
  // Escalating, or reasserting the level at its entry thresholds, names whichever metric got there.
  if (entered !== 'healthy' && rank[entered] >= rank[previous.level]) return { ...held, level: entered, cause: causeAt(reading, 1) };
  if (rank[entered] >= rank[previous.level]) return { ...held, level: entered, cause: previous.cause };
  const fraction = HOST_HEALTH_THRESHOLDS.exitFraction;
  const exited = levelAt(reading, fraction);
  if (rank[exited] >= rank[previous.level]) return { ...held, level: previous.level, cause: previous.cause };
  const calm = previous.calm + 1;
  // The step-down target is the highest level any calm reading held, named by the reading that held it.
  const raises = !previous.calm || rank[exited] > rank[previous.calmLevel];
  const calmLevel = raises ? exited : previous.calmLevel;
  const calmCause = raises ? causeAt(reading, fraction) : previous.calmCause;
  return calm >= HOST_HEALTH_THRESHOLDS.calmReadings
    ? { ...held, level: calmLevel, cause: calmLevel === 'healthy' ? previous.cause : calmCause }
    : { level: previous.level, cause: previous.cause, calm, calmLevel, calmCause, misses: 0, snapshot: reading };
}

/**
 * Names the metric that set the shown severity. That is `load 48 ▲` (▲
 * rising, ▼ easing, no arrow when steady) or `gw slow` for slow history reads.
 */
export function hostHealthSegment(state: HostHealthState): HostHealthSegment | null {
  const snapshot = state.snapshot;
  if (state.level === 'healthy' || !snapshot) return null;
  const readsCause = state.cause === 'reads';
  const [one, five] = snapshot.load;
  const rounded = Math.round(five);
  const arrow = one > five ? ' ▲' : one < five ? ' ▼' : '';
  const trend = one > five ? 'rising' : one < five ? 'easing' : 'steady';
  const text = readsCause ? 'gw slow' : `load ${rounded}${arrow}`;
  const label = readsCause ? 'Gateway history reads are slow' : `${snapshot.hostName} load ${rounded}, ${trend}`;
  return { text, tone: state.level, label: `${state.level === 'critical' ? 'Critical' : 'Warning'}: ${label}` };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const memoryLabel: Record<MemoryPressure, string> = { normal: 'memory: normal', warning: 'memory: pressure', critical: 'memory: high pressure', unknown: '' };

export function hostHealthDetailRows(snapshot: HostHealthSnapshot): { label: string; value: string }[] {
  const load = snapshot.load.map((value) => Math.round(value)).join(' / ');
  const p90 = countedP90(snapshot);
  const rows = [
    { label: snapshot.hostName, value: [`load ${load} (${snapshot.cores} cores)`, memoryLabel[snapshot.memoryPressure]].filter(Boolean).join('   ') },
    { label: 'Gateway', value: `longest freeze ${snapshot.gatewayStallMaxMs === null ? '—' : seconds(snapshot.gatewayStallMaxMs)} (5 min)   history p90 ${p90 === null ? '—' : seconds(p90)}` },
  ];
  const top = snapshot.top.map((entry) => `${entry.name}${entry.count > 1 ? `×${entry.count}` : ''} ${entry.cpuPercent}%`).join('  ');
  rows.push({ label: 'top', value: !top ? 'unavailable' : snapshot.topStale ? `${top}  (earlier listing)` : top });
  return rows;
}

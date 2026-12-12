import type { GatewayRequestFailure } from './gatewayRequestDelivery';

/**
 * Antigravity quota for `acp-antigravity` threads. The Gateway's `usage.status`
 * has no Antigravity provider, so the Vimicate plugin reports Google's own
 * `agy usage` reading through `vimicate.antigravity.usage`. Each quota group
 * becomes one provider row that `providerQuotaForProject` reads like any other,
 * marked with its group so a thread shows only the group its model draws from.
 */
export const ANTIGRAVITY_USAGE_METHOD = 'vimicate.antigravity.usage';
export const ANTIGRAVITY_PROVIDER = 'acp-antigravity';
/** The host reuses one `agy` reading for this long from when its run started, which is also its `observedAt`. */
export const ANTIGRAVITY_HOST_CACHE_MS = 30 * 1000;
const FOLLOW_UP_SLACK_MS = 3 * 1000;
const MIN_FOLLOW_UP_MS = 5 * 1000;
const GROUP = /^[a-z0-9]{1,32}$/;
const WINDOW_LABELS = new Set(['5h', 'Week']);

type RecordValue = Record<string, unknown>;
export type AntigravityRows = { rows: RecordValue[]; observedAt: number | null };

/** An older plugin without the method answers this way; such a Gateway simply has no Antigravity quota. */
export function antigravityUsageUnsupported(error: unknown) {
  return error instanceof Error && (error as GatewayRequestFailure).gatewayCode === 'INVALID_REQUEST'
    && error.message.includes(`unknown method: ${ANTIGRAVITY_USAGE_METHOD}`);
}

/** Provider rows from the plugin's answer. `clockOffsetMs` (Gateway minus device) moves
 * `observedAt` onto the device clock. A failed or malformed reading is one error row,
 * so the status line says the quota is unavailable instead of showing nothing. */
export function antigravityProviderRows(payload: unknown, clockOffsetMs = 0): AntigravityRows {
  const failed = (error: string): AntigravityRows => ({ rows: [{ provider: ANTIGRAVITY_PROVIDER, error }], observedAt: null });
  if (!record(payload) || payload.schemaVersion !== 1) return failed('invalid Antigravity usage response');
  if (typeof payload.error === 'string') return failed(payload.error.slice(0, 200) || 'Antigravity usage unavailable');
  const gatewayObservedAt = typeof payload.observedAt === 'number' && Number.isFinite(payload.observedAt) && payload.observedAt > 0 ? payload.observedAt : null;
  if (gatewayObservedAt === null || !Array.isArray(payload.groups)) return failed('invalid Antigravity usage response');
  const observedAt = gatewayObservedAt - (Number.isFinite(clockOffsetMs) ? clockOffsetMs : 0);
  const rows = payload.groups.filter(record).flatMap((group) => {
    if (typeof group.id !== 'string' || !GROUP.test(group.id) || !Array.isArray(group.windows)) return [];
    const windows = group.windows.filter(record).flatMap((window) => {
      const percentLeft = typeof window.percentLeft === 'number' && Number.isFinite(window.percentLeft) && window.percentLeft >= 0 && window.percentLeft <= 100 ? window.percentLeft : null;
      if (typeof window.label !== 'string' || !WINDOW_LABELS.has(window.label) || percentLeft === null) return [];
      const resetAt = typeof window.resetAt === 'number' && Number.isFinite(window.resetAt) ? window.resetAt : null;
      return [{ label: window.label, percentLeft, ...(resetAt === null ? {} : { resetAt }) }];
    });
    return windows.length ? [{ provider: ANTIGRAVITY_PROVIDER, antigravityGroup: group.id, observedAt, windows }] : [];
  });
  return rows.length ? { rows, observedAt } : failed('no Antigravity quota groups');
}

/** The quota group a thread's model draws from: the Gemini models share `gemini`, the
 * Claude and GPT models share `3p`. Unknown models have no group, so nothing is shown. */
export function antigravityGroupForModel(model: string | undefined) {
  const slug = (model ?? '').trim().toLocaleLowerCase().split('/').pop() ?? '';
  if (/^gemini(?:-|$)/.test(slug)) return 'gemini';
  if (/^(?:claude|gpt|opus|sonnet)(?:-|$)/.test(slug)) return '3p';
  return null;
}

/** The thread's own group row, else the error row of a failed reading. */
export function antigravitySummary(providers: RecordValue[], model: string | undefined) {
  const rows = providers.filter((row) => row.provider === ANTIGRAVITY_PROVIDER);
  const group = antigravityGroupForModel(model);
  if (!group) return undefined;
  return rows.find((row) => row.antigravityGroup === group) ?? rows.find((row) => typeof row.error === 'string');
}

/** A reading the host took before a turn ended describes the quota before that turn.
 * Ask again once the host's reuse window has certainly lapsed, else null. */
export function antigravityFollowUpDelay(read: { observedAt: number | null | undefined; requiredAt: number; now: number }) {
  if (typeof read.observedAt !== 'number' || !Number.isFinite(read.observedAt) || read.observedAt >= read.requiredAt) return null;
  return Math.min(ANTIGRAVITY_HOST_CACHE_MS + FOLLOW_UP_SLACK_MS, Math.max(MIN_FOLLOW_UP_MS, read.observedAt + ANTIGRAVITY_HOST_CACHE_MS + FOLLOW_UP_SLACK_MS - read.now));
}

function record(value: unknown): value is RecordValue { return value !== null && typeof value === 'object' && !Array.isArray(value); }

/**
 * `usage.status` is stale-while-revalidate. Its summary `updatedAt` is stamped
 * when a provider refresh starts, and the Gateway keeps that summary for 60 s
 * after the refresh completes. Past that, a read returns the old summary and
 * starts a background refresh. Inside it, a read answers from cache even if a
 * finished turn has since changed the quota. A stale reading gets a bounded
 * follow-up instead of waiting for the next poll.
 */
export const GATEWAY_USAGE_CACHE_TTL_MS = 60 * 1000;
/** Covers a provider refresh's duration, which the Gateway does not report. */
export const USAGE_REFRESH_SLACK_MS = 10 * 1000;
/** Shortest follow-up: lets a refresh started by the read itself land. */
export const USAGE_REVALIDATE_DELAY_MS = 5 * 1000;
/** Follow-ups per poll, turn end or manual refresh. A read can land while the
 * old summary is still cached (refresh one), start revalidation (two) and
 * collect it (three). */
export const USAGE_FOLLOW_UP_BUDGET = 3;

export function usageFollowUpDelay(read: { updatedAt: unknown; requestedAt: number; requiredAt: number; now: number }) {
  const updatedAt = typeof read.updatedAt === 'number' && Number.isFinite(read.updatedAt) && read.updatedAt > 0 ? read.updatedAt : null;
  // Older Gateways omit the summary time. Nothing can show it is stale.
  if (updatedAt === null) return null;
  const expired = read.requestedAt - updatedAt >= GATEWAY_USAGE_CACHE_TTL_MS;
  if (!expired && updatedAt >= read.requiredAt) return null;
  // Ask once the summary's cache has certainly lapsed, or soon after a
  // revalidation this read started.
  const lapse = updatedAt + GATEWAY_USAGE_CACHE_TTL_MS + USAGE_REFRESH_SLACK_MS - read.now;
  return Math.min(GATEWAY_USAGE_CACHE_TTL_MS + USAGE_REFRESH_SLACK_MS, Math.max(USAGE_REVALIDATE_DELAY_MS, lapse));
}

import { accountKey, billingLabelsFor, profileLabel, sessionAgentId } from './billingAccount';
import { normalizedProvider } from './providerQuota';

/** A thread's explicitly pinned billing account: a reader-facing label for display
 * and a private identity key (`accountKey`, scoped to the thread's agent) for
 * matching. Never the raw profile id. */
export type SessionPin = { provider: string; label: string; key: string };
/** Per requested session: its generation with a user pin or `null` for no user
 * pin (the configured order applies), or `'unknown'` (hidden, missing, replaced,
 * malformed or contradictory). */
export type SessionPinRead = Record<string, { sessionId: string; pin: SessionPin | null } | 'unknown'>;
/** A pin for one session generation, with the time it was read so it expires on its own clock. */
export type SessionPinRecord = { sessionId: string; pin: SessionPin | null; readAt: number };
export type SessionPins = Record<string, SessionPinRecord>;

export const SESSION_BILLING_METHOD = 'vimicate.billing.read';
const MAX_KEYS = 50;

/**
 * Read threads' pinned accounts from the Vimicate Gateway plugin. Only a user
 * pin decides billing; an automatic binding follows the configured order
 * (managed Claude CLI ignores it). Returns null when the plugin lacks the
 * method, the reply is unreadable or the owner retired before sending, so the
 * caller shows no account instead of guessing one.
 */
export async function readSessionBilling(request: (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>, endpoint: string, sessionKeys: string[], labels?: unknown, owns: () => boolean = () => true): Promise<SessionPinRead | null> {
  const keys = [...new Set(sessionKeys.filter((key) => /^agent:[^:]+:.+$/.test(key)))].slice(0, MAX_KEYS);
  if (!keys.length) return {};
  const configured = labels === undefined ? await effectiveLabels() : labels;
  // The label lookup can yield; a retired read must not reach the wire.
  if (!owns()) return null;
  let payload: unknown;
  try { payload = await request(SESSION_BILLING_METHOD, { routes: keys }, 5000); } catch { return null; }
  if (!record(payload) || !Array.isArray(payload.sessions)) return null;
  const names = billingLabelsFor(endpoint, configured);
  const read: SessionPinRead = Object.fromEntries(keys.map((key) => [key, 'unknown' as const]));
  const seen = new Set<string>();
  for (const row of payload.sessions) {
    if (!record(row) || typeof row.sessionKey !== 'string' || !keys.includes(row.sessionKey)) continue;
    // Contradictory duplicate rows for one session leave it unknown.
    if (seen.has(row.sessionKey)) { read[row.sessionKey] = 'unknown'; continue; }
    seen.add(row.sessionKey);
    const parsed = parseRow(row, row.sessionKey, names);
    if (parsed) read[row.sessionKey] = parsed;
  }
  return read;
}

/** One visible session's row: a generation plus a user pin or none; anything malformed is unknown. */
function parseRow(row: Record<string, unknown>, sessionKey: string, names: ReadonlyMap<string, string>) {
  const entry = parseSessionBillingProfile(row);
  if (!entry) return undefined;
  const { sessionId, profileId } = entry;
  if (!profileId) return { sessionId, pin: null };
  const separator = profileId.indexOf(':');
  const provider = separator > 0 ? normalizedProvider(profileId.slice(0, separator)) : '';
  return provider ? { sessionId, pin: { provider, label: profileLabel(profileId, provider, names), key: accountKey(profileId, sessionAgentId(sessionKey)) } } : undefined;
}

/** Raw profile identities are for command verification only, not display state. */
export function parseSessionBillingProfile(row: Record<string, unknown>) {
  if (row.found !== true || typeof row.sessionId !== 'string' || !row.sessionId) return undefined;
  const sessionId = row.sessionId;
  const hasId = Object.hasOwn(row, 'authProfileId'), hasSource = Object.hasOwn(row, 'authProfileSource');
  if (!hasId && !hasSource) return { sessionId, profileId: null };
  // A pin needs a profile id and a known source together.
  const profileId = typeof row.authProfileId === 'string' ? row.authProfileId.trim() : '';
  if (!profileId || (row.authProfileSource !== 'user' && row.authProfileSource !== 'auto')) return undefined;
  return { sessionId, profileId: row.authProfileSource === 'user' ? profileId : null };
}

export async function billingLabelsForEndpoint(endpoint: string) {
  return billingLabelsFor(endpoint, await effectiveLabels());
}

/** Merge a read into the bounded per-thread record map, newest last. Unknown results clear stale pins. */
export function mergeSessionPins(current: SessionPins, read: SessionPinRead, readAt: number, limit = 64): SessionPins {
  const next: SessionPins = { ...current };
  for (const [key, value] of Object.entries(read)) {
    delete next[key];
    if (value !== 'unknown') next[key] = { ...value, readAt };
  }
  const keys = Object.keys(next);
  for (const key of keys.slice(0, Math.max(0, keys.length - limit))) delete next[key];
  return next;
}

/** App config is fixed for the process, so every read shares one lookup. */
let labelsLookup: Promise<unknown> | undefined;
function effectiveLabels(): Promise<unknown> {
  labelsLookup ??= import('expo-constants').then((module) => module.default.expoConfig?.extra?.billingAccountLabels, () => undefined);
  return labelsLookup;
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }

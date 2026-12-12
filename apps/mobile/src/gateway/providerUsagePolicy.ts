import { accountKey, billingLabelsFor, billingSelections, profileLabel, type BillingSelection } from './billingAccount';
import { gatewayOrigin, isConfiguredGatewayOrigin } from './gatewayOrigin';
import { normalizedProvider } from './providerQuota';
import { ANTIGRAVITY_PROVIDER, ANTIGRAVITY_USAGE_METHOD, antigravityProviderRows, antigravityUsageUnsupported, type AntigravityRows } from './antigravityUsage';

type RecordValue = Record<string, unknown>;
type WeeklyOnlyAccount = { gatewayOrigin: string; provider: string; profileId: string };
export type ProviderUsageRead = {
  payload: RecordValue;
  /** The configured billing selection read just before this usage; null when unreadable. */
  billing: BillingSelection[] | null;
  /** Gateway clock minus device clock, estimated from the auth read; 0 when unknown. */
  clockOffsetMs: number;
  /** When the host's Antigravity reading was taken, on the device clock; null when there is none. */
  antigravityObservedAt?: number | null;
};
/** Thrown when the requesting owner retired before the next RPC was sent. */
export class RetiredUsageRead extends Error {}

/** Explicit account policy, not plan detection. Unknown identities retain ordinary windows.
 * `labels` names billing profiles (`{ gatewayOrigin, profileId, label }`); both
 * default to the shipping app config when `policies` is omitted. `owns` is
 * checked before every RPC, so a retired read sends nothing further. */
export async function readUsage(request: (method: string, params?: RecordValue, timeoutMs?: number) => Promise<unknown>, endpoint = '', policies?: unknown, now = Date.now(), labels?: unknown, owns: () => boolean = () => true, agentId = ''): Promise<ProviderUsageRead> {
  const configured = policies === undefined ? await effectiveExtra() : { weeklyOnlyQuotaAccounts: policies, billingAccountLabels: labels };
  const applicable = array(configured.weeklyOnlyQuotaAccounts).filter(isPolicy).filter(policy => gatewayOrigin(endpoint) === gatewayOrigin(policy.gatewayOrigin));
  const send = (method: string, params?: RecordValue, timeoutMs?: number) => {
    if (!owns()) throw new RetiredUsageRead('Provider usage read retired');
    return request(method, params, timeoutMs);
  };
  const readIdentity = () => send('models.authStatus', agentId ? { agentId } : {}, 5000).catch((error: unknown) => { if (error instanceof RetiredUsageRead) throw error; return null; });
  // Read selection once, before usage, never after. The Gateway keeps one usage
  // cache slot per agent and `models.authStatus` refreshes it under another key,
  // so a trailing auth read would cost another provider refresh on every read.
  // Accepted limitation: a switch landing between these two RPCs can apply the
  // weekly-only filter to one reading of the other account; the next read corrects it.
  const sentAt = Date.now();
  const identity = await readIdentity();
  const clockOffsetMs = record(identity) && typeof identity.ts === 'number' && Number.isFinite(identity.ts) ? identity.ts - (sentAt + Date.now()) / 2 : 0;
  // Antigravity's quota is not in `usage.status`; the plugin reads it from `agy usage`.
  // An older plugin without the method contributes nothing; any other failure is an error row.
  // Sent one microtask after `usage.status`, so a retirement in between rejects through
  // Promise.all (which also observes `status`) instead of throwing past it.
  const status = send('usage.status');
  const antigravity = Promise.resolve().then(() => send(ANTIGRAVITY_USAGE_METHOD, {}, 8000)).then((value) => antigravityProviderRows(value, clockOffsetMs), (error: unknown): AntigravityRows => {
    if (error instanceof RetiredUsageRead) throw error;
    return antigravityUsageUnsupported(error) ? { rows: [], observedAt: null } : { rows: [{ provider: ANTIGRAVITY_PROVIDER, error: 'Antigravity usage unavailable' }], observedAt: null };
  });
  const [raw, extra] = await Promise.all([status, antigravity]);
  if (!record(raw)) throw new Error('Invalid provider usage response');
  const names = billingLabelsFor(endpoint, configured.billingAccountLabels);
  const billing = billingSelections(identity, names, now, agentId);
  const resolvedWeeklyOnly = applicable.filter(policy => identityMatches(identity, policy, now));
  // The filter must see the named profile id before naming replaces it with a label.
  const named = nameQuotaAccounts(weeklyOnlyWindows(raw, applicable, resolvedWeeklyOnly), names);
  const payload = extra.rows.length ? { ...named, providers: [...(Array.isArray(named.providers) ? named.providers : []), ...extra.rows] } : named;
  return { payload, billing, clockOffsetMs, antigravityObservedAt: extra.observedAt };
}

/** Drop the 5h window from a weekly-only account's reading. A Gateway that names the
 * account of each reading (`quotaAuthProfileId`, the resolved profile's or another's) is
 * followed for this Gateway origin and provider rather than the resolved order. A withheld
 * id is unknown and keeps ordinary windows. An older Gateway that names none keeps the
 * resolved-order policy. */
function weeklyOnlyWindows(payload: RecordValue, applicable: WeeklyOnlyAccount[], resolved: WeeklyOnlyAccount[]): RecordValue {
  if (!applicable.length || !Array.isArray(payload.providers)) return payload;
  return { ...payload, providers: payload.providers.map(value => {
    if (!record(value) || !Array.isArray(value.windows)) return value;
    const id = typeof value.quotaAuthProfileId === 'string' ? value.quotaAuthProfileId.trim() : '';
    const weeklyOnly = identifies(value)
      ? !!id && applicable.some(policy => policy.provider === value.provider && policy.profileId.trim() === id)
      : resolved.some(policy => policy.provider === value.provider);
    if (!weeklyOnly) return value;
    return { ...value, windows: value.windows.filter(window => !record(window) || typeof window.label !== 'string' || window.label.trim().toLowerCase() !== '5h') };
  }) };
}

/** A current Gateway names the account of every Claude reading in `quotaAuthProfileId`,
 * whether the resolved profile's own or another profile's, and marks every such reading
 * with `observedFromOtherProfile` even when the id is withheld. The id names an account
 * only within the auth store of the payload's `agentId`. */
function identifies(value: RecordValue) {
  return value.quotaAuthProfileId !== undefined || value.observedFromOtherProfile !== undefined;
}

/** Keep a reader label and a private identity key, never the raw id: `quotaAccount` is the
 * display label, or '' when the account cannot be named, and `quotaAccountKey` is
 * `accountKey(id, agentId)`, or '' when the id is withheld or the agent is not named. */
function nameQuotaAccounts(payload: RecordValue, names: ReadonlyMap<string, string>): RecordValue {
  if (!Array.isArray(payload.providers)) return payload;
  const agentId = typeof payload.agentId === 'string' ? payload.agentId : '';
  return { ...payload, providers: payload.providers.map(value => {
    if (!record(value) || !identifies(value)) return value;
    const { quotaAuthProfileId: id, observedFromOtherProfile: _marker, observedAuthProfileId: _legacy, ...rest } = value;
    const provider = typeof value.provider === 'string' ? normalizedProvider(value.provider) : '';
    const label = typeof id === 'string' && provider ? profileLabel(id.trim(), provider, names) : '';
    return { ...rest, quotaAccount: label === 'account' ? '' : label, quotaAccountKey: typeof id === 'string' ? accountKey(id, agentId) : '' };
  }) };
}

async function effectiveExtra(): Promise<{ weeklyOnlyQuotaAccounts?: unknown; billingAccountLabels?: unknown }> {
  try {
    const extra = (await import('expo-constants')).default.expoConfig?.extra;
    return { weeklyOnlyQuotaAccounts: extra?.weeklyOnlyQuotaAccounts, billingAccountLabels: extra?.billingAccountLabels };
  } catch { return {}; }
}

function identityMatches(auth: unknown, policy: WeeklyOnlyAccount, now: number) {
  if (!record(auth) || typeof auth.ts !== 'number' || !Number.isFinite(auth.ts) || Math.abs(now - auth.ts) > 60000) return false;
  const providers = array(auth.providers).filter(record).filter(row => row.provider === policy.provider);
  if (providers.length !== 1) return false;
  const provider = providers[0]!;
  const order = array(provider.profileOrder);
  if (order.length !== 1 || order[0] !== policy.profileId) return false;
  const profiles = array(provider.profiles).filter(record).filter(row => row.profileId === policy.profileId);
  return profiles.length === 1 && ['oauth', 'token'].includes(String(profiles[0]!.type))
    && ['ok', 'static'].includes(String(profiles[0]!.status));
}

function isPolicy(value: unknown): value is WeeklyOnlyAccount {
  return record(value) && isConfiguredGatewayOrigin(value.gatewayOrigin)
    && typeof value.provider === 'string' && value.provider.length > 0
    && typeof value.profileId === 'string' && value.profileId.length > 0;
}
function record(value: unknown): value is RecordValue { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }

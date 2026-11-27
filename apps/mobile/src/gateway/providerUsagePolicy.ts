import { billingLabelsFor, billingSelections, type BillingSelection } from './billingAccount';
import { gatewayOrigin, isConfiguredGatewayOrigin } from './gatewayOrigin';

type RecordValue = Record<string, unknown>;
type WeeklyOnlyAccount = { gatewayOrigin: string; provider: string; profileId: string };
export type ProviderUsageRead = {
  payload: RecordValue;
  /** The configured billing selection read just before this usage; null when unreadable. */
  billing: BillingSelection[] | null;
  /** Gateway clock minus device clock, estimated from the auth read; 0 when unknown. */
  clockOffsetMs: number;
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
  const payload = await send('usage.status');
  if (!record(payload)) throw new Error('Invalid provider usage response');
  const billing = billingSelections(identity, billingLabelsFor(endpoint, configured.billingAccountLabels), now, agentId);
  const weeklyOnly = applicable.filter(policy => identityMatches(identity, policy, now));
  if (!weeklyOnly.length || !Array.isArray(payload.providers)) return { payload, billing, clockOffsetMs };
  return { billing, clockOffsetMs, payload: { ...payload, providers: payload.providers.map(value => {
    if (!record(value) || !weeklyOnly.some(policy => policy.provider === value.provider) || !Array.isArray(value.windows)) return value;
    return { ...value, windows: value.windows.filter(window => !record(window) || typeof window.label !== 'string' || window.label.trim().toLowerCase() !== '5h') };
  }) } };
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

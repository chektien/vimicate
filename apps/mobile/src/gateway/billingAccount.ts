import type { GatewayStatus } from './OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { gatewayOrigin, isConfiguredGatewayOrigin } from './gatewayOrigin';
import { normalizedProvider, providerKeyForProject } from './providerQuota';

/**
 * The Gateway's configured billing account for one provider, as reader-facing
 * labels only. This is the provider auth order, not a per-session resolution:
 * a session `model@profile` selection, a CLI backend default or a harness
 * login can bill elsewhere, and the public Gateway RPCs do not expose that.
 */
export type BillingSelection = {
  provider: string;
  /** The agent whose auth order this is; other agents' conversations show no chip. */
  agentId: string;
  /** Labels in configured order, for display only. Raw profile ids never enter UI state. */
  labels: string[];
  /** Private identity keys parallel to `labels` (see `accountKey`, scoped to `agentId`), for matching only, never rendered. */
  keys: string[];
  /** An explicit order of exactly one non-native profile: the only shape managed
   * Claude CLI bills without a user pin (absent, repeated or native orders refuse). */
  explicitSingle: boolean;
};

export type BillingPresentation = {
  text: string;
  /** True when the thread pins this account itself rather than following the configured order. */
  pinned: boolean;
  tone: 'normal' | 'offline';
  accessibilityLabel: string;
};

/** Auth readings older than this cannot describe the usage read they precede. */
const IDENTITY_MAX_SKEW_MS = 60 * 1000;
/** Matches the quota snapshot horizon, so the chip and the quota expire together. */
const SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
const MAX_LABEL_CHARS = 12;
/** Profiles a CLI owns natively; managed Claude CLI refuses them as its billed order. */
const NATIVE_CLI_PROFILES = new Set(['anthropic:claude-cli']);

/** Configured `{ gatewayOrigin, profileId, label }` rows for the paired Gateway only. */
export function billingLabelsFor(endpoint: string, configured: unknown) {
  const target = gatewayOrigin(endpoint);
  const labels = new Map<string, string>();
  if (!target || !Array.isArray(configured)) return labels;
  for (const row of configured) {
    if (!record(row) || !isConfiguredGatewayOrigin(row.gatewayOrigin) || gatewayOrigin(row.gatewayOrigin) !== target) continue;
    const label = readerLabel(row.label);
    if (typeof row.profileId === 'string' && row.profileId && label) labels.set(row.profileId, label);
  }
  return labels;
}

/** Parse `models.authStatus` into per-provider configured selections, or null when unreadable. */
export function billingSelections(auth: unknown, labels: ReadonlyMap<string, string>, now: number, agentId: string): BillingSelection[] | null {
  if (!record(auth) || typeof auth.ts !== 'number' || !Number.isFinite(auth.ts) || Math.abs(now - auth.ts) > IDENTITY_MAX_SKEW_MS || !Array.isArray(auth.providers)) return null;
  return auth.providers.filter(record).flatMap((row) => {
    const provider = typeof row.provider === 'string' ? normalizedProvider(row.provider) : '';
    if (!provider) return [];
    // A malformed order names no account; inferring one from its valid entries could name the wrong one.
    if (row.profileOrder !== undefined && (!Array.isArray(row.profileOrder) || !row.profileOrder.every(nonEmpty))) return [];
    const known = array(row.profiles).filter(record).filter((profile) => nonEmpty(profile.profileId));
    // Keep repeats: managed Claude CLI refuses an order that lists a profile twice.
    const order = array(row.profileOrder) as string[];
    // An explicit order, even an empty one, is authoritative; only an absent
    // order with a single credential implies that credential.
    const explicit = Array.isArray(row.profileOrder);
    const selected = explicit ? order : known.length === 1 ? [known[0]!.profileId as string] : [];
    const displayName = (profileId: string) => readerLabel(known.find((profile) => profile.profileId === profileId)?.displayName);
    return [{
      provider, agentId,
      explicitSingle: explicit && order.length === 1 && !NATIVE_CLI_PROFILES.has(order[0]!.trim()),
      labels: selected.map((profileId) => labels.get(profileId) || displayName(profileId) || profileLabel(profileId, provider, new Map())),
      keys: selected.map((profileId) => accountKey(profileId, agentId)),
    }];
  });
}

/**
 * The account this thread bills to: its own user pin when it has one,
 * otherwise the first account of its agent's configured order. `pin` is
 * undefined when the thread's pin is unknown (older plugin, not read yet),
 * and then no account is shown rather than a guess.
 */
export function billingForProject(
  snapshot: { billing?: BillingSelection[] | null; receivedAt: number } | null | undefined,
  project: WorkspaceProject | undefined,
  connection: GatewayStatus,
  now = Date.now(),
  pin?: { provider: string; label: string; key: string } | null,
): BillingPresentation | null {
  return billingAccountForProject(snapshot, project, connection, now, pin).presentation;
}

/** `billingForProject` plus the account's private identity key, which is known even
 * when its label is too generic to show. The key is for matching, never for display. */
export function billingAccountForProject(
  snapshot: { billing?: BillingSelection[] | null; receivedAt: number } | null | undefined,
  project: WorkspaceProject | undefined,
  connection: GatewayStatus,
  now = Date.now(),
  pin?: { provider: string; label: string; key: string } | null,
): { presentation: BillingPresentation | null; key: string | null } {
  const none = { presentation: null, key: null };
  const provider = providerKeyForProject(project);
  if (!provider || pin === undefined || !snapshot || now - snapshot.receivedAt > SNAPSHOT_MAX_AGE_MS) return none;
  const tone = connection === 'connected' ? 'normal' : 'offline';
  const suffix = tone === 'offline' ? ', last known' : '';
  // A generic label names no account worth showing. The pin's key is scoped to the
  // thread's own agent, so it matches a quota reading only from that agent's auth store.
  if (pin && pin.provider === provider) return { key: pin.key || null, presentation: pin.label === 'account' ? null : { text: pin.label, pinned: true, tone, accessibilityLabel: `Billing account ${pin.label}, pinned to this thread${suffix}` } };
  if (pin || !snapshot.billing) return none;
  // Only a named agent can match: an unscoped read says nothing about an unscoped conversation.
  const agentId = normalizedAgentId(sessionAgentId(project?.sessionKey ?? ''));
  const selection = agentId ? snapshot.billing.find((candidate) => candidate.provider === provider && normalizedAgentId(candidate.agentId) === agentId) : undefined;
  // Without a user pin, managed Claude CLI bills only an explicit single-profile
  // order and refuses anything else; other runtimes are certain only with one
  // account. (The installed CLI backends set no defaultAuthProfileId.)
  const claudeCli = /claude/i.test(project?.agentRuntime ?? '');
  if (!selection || selection.labels.length !== 1 || (claudeCli && !selection.explicitSingle)) return none;
  const key = selection.keys[0] || null;
  const only = selection.labels[0]!;
  if (only === 'account') return { presentation: null, key };
  return { key, presentation: { text: only, pinned: false, tone, accessibilityLabel: `Billing account ${only}${suffix}` } };
}

/**
 * A profile's private identity: a one-way digest of its full trimmed id within
 * the agent whose auth store names it. Display labels are cut to 12 characters
 * and may repeat across profiles, and two agents' stores may reuse one id for
 * different accounts, so matching compares these keys instead. The raw id still
 * never enters UI state. '' when either part is unknown, which matches nothing.
 * For matching only, never rendered.
 */
export function accountKey(profileId: string, agentId: string) {
  const profile = profileId.trim(), agent = normalizedAgentId(agentId);
  if (!profile || !agent) return '';
  const id = `${agent}\n${profile}`;
  // cyrb53: two mixed 32-bit lanes, 53 bits kept.
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let index = 0; index < id.length; index += 1) {
    const code = id.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `acct-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/** The runtime's agent id normaliser, which session keys and usage.status both go
 * through: trimmed and lowercased, other characters as '-', at most 64. A configured
 * `Main` is `main`. '' when unknown. A non-empty id the runtime cannot represent reads
 * as `main`, as it does there. For matching only. */
export function normalizedAgentId(agentId: string) {
  const trimmed = agentId.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(trimmed)) return lower;
  return lower.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+/, '').replace(/-+$/, '').slice(0, 64) || 'main';
}

/** `agent:<id>:…` session keys name their agent; anything else has none to match. */
export function sessionAgentId(sessionKey: string) {
  const match = /^agent:([^:]+):/.exec(sessionKey);
  return match ? match[1]! : '';
}

/** A configured label, else `anthropic:alpha` reads as `alpha` for the anthropic
 * provider. An id not qualified by that provider is not a label. */
export function profileLabel(profileId: string, provider: string, labels: ReadonlyMap<string, string>) {
  const configured = labels.get(profileId);
  if (configured) return configured;
  const separator = profileId.indexOf(':');
  const qualified = separator > 0 && normalizedProvider(profileId.slice(0, separator)) === provider;
  return (qualified ? readerLabel(profileId.slice(separator + 1)) : '') || 'account';
}

/** One validator for every label source: configured, Gateway display name and profile name.
 * An email address is personal data, not a label. */
function readerLabel(value: unknown) {
  const label = typeof value === 'string' ? value.trim() : '';
  return !label || label.includes('@') ? '' : label.slice(0, MAX_LABEL_CHARS);
}
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
function nonEmpty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }

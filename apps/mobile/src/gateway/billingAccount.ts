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
  /** Labels in configured order. Raw profile ids never enter UI state. */
  labels: string[];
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
  pin?: { provider: string; label: string } | null,
): BillingPresentation | null {
  const provider = providerKeyForProject(project);
  if (!provider || pin === undefined || !snapshot || now - snapshot.receivedAt > SNAPSHOT_MAX_AGE_MS) return null;
  const tone = connection === 'connected' ? 'normal' : 'offline';
  const suffix = tone === 'offline' ? ', last known' : '';
  // A generic label names no account worth showing.
  if (pin && pin.provider === provider) return pin.label === 'account' ? null : { text: pin.label, pinned: true, tone, accessibilityLabel: `Billing account ${pin.label}, pinned to this thread${suffix}` };
  if (pin || !snapshot.billing) return null;
  // Only a named agent can match: an unscoped read says nothing about an unscoped conversation.
  const agentId = sessionAgentId(project?.sessionKey ?? '');
  const selection = agentId ? snapshot.billing.find((candidate) => candidate.provider === provider && candidate.agentId === agentId) : undefined;
  // Without a user pin, managed Claude CLI bills only an explicit single-profile
  // order and refuses anything else; other runtimes are certain only with one
  // account. (The installed CLI backends set no defaultAuthProfileId.)
  const claudeCli = /claude/i.test(project?.agentRuntime ?? '');
  if (!selection || selection.labels.length !== 1 || (claudeCli && !selection.explicitSingle) || selection.labels[0] === 'account') return null;
  const only = selection.labels[0]!;
  return { text: only, pinned: false, tone, accessibilityLabel: `Billing account ${only}${suffix}` };
}

/** `agent:<id>:…` session keys name their agent; anything else has none to match. */
export function sessionAgentId(sessionKey: string) {
  const match = /^agent:([^:]+):/.exec(sessionKey);
  return match ? match[1]! : '';
}

/** A configured label, else `anthropic:work` reads as `work` for the anthropic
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

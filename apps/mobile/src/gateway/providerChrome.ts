import type { GatewayStatus } from './OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { billingAccountForProject } from './billingAccount';
import { providerQuotaForProject, type ProviderQuotaPresentation, type ProviderUsageState } from './providerQuota';

/** The selected conversation's billing account and quota. They are independent
 * Gateway readings: the account is the thread's own user pin, else the single
 * account its agent's order allows, and is not proof of whose quota is shown.
 * A quota whose account the Gateway names is checked against this account's
 * private identity key, scoped to the thread's agent, never its display label.
 * A pin older than the quota horizon is unknown. A fixture quota names no account. */
const PIN_MAX_AGE_MS = 10 * 60 * 1000;
export function providerChrome(usage: ProviderUsageState, project: WorkspaceProject | undefined, status: GatewayStatus, fixtureQuota?: ProviderQuotaPresentation | null, now = Date.now()) {
  if (fixtureQuota) return { quota: fixtureQuota, billing: null };
  const record = project?.sessionKey ? usage.pins?.[project.sessionKey] : undefined;
  // A pin read for an earlier generation of this route says nothing about the current one.
  const pin = record && project?.sessionId && record.sessionId === project.sessionId && now - record.readAt <= PIN_MAX_AGE_MS ? record.pin : undefined;
  const account = billingAccountForProject(usage.snapshot, project, status, now, pin);
  return { quota: providerQuotaForProject(usage, project, now, status, account.key), billing: account.presentation };
}

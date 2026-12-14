import type { OpenClawClient } from './OpenClawClient';
import { profileLabel, sessionAgentId } from './billingAccount';
import { billingLabelsForEndpoint, parseSessionBillingProfile, SESSION_BILLING_METHOD } from './sessionBilling';

type Client = Pick<OpenClawClient, 'describeSession' | 'request' | 'status' | 'connectionRevision'>;
type Target = { sessionKey: string; sessionId?: string | undefined; endpoint?: string | undefined; owns: () => boolean };
type Account = { id: string; key: string; label: string };
const SAFE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** The only writable surface is a native, generation-bound session model patch.
 * Its model component comes from the last Gateway description, not UI state. */
export async function runModelBillingCommand(client: Client, argument: string, target: Target) {
  const { sessionKey, sessionId } = target;
  const agentId = sessionAgentId(sessionKey);
  const connection = client.connectionRevision;
  const checkOwner = () => {
    if (!target.owns() || client.status !== 'connected' || client.connectionRevision !== connection) {
      throw new Error('The selected thread or connection changed. Run :model-billing again.');
    }
  };
  const describe = async () => {
    checkOwner();
    const session = record((await client.describeSession(sessionKey)).session);
    checkOwner();
    if (session?.key !== sessionKey || session.sessionId !== sessionId) throw new Error('This thread changed. Refresh it and run :model-billing again.');
    if (session.modelProvider !== 'anthropic' || record(session.agentRuntime)?.id !== 'claude-cli' || typeof session.model !== 'string' || !SAFE_NAME.test(session.model)) {
      throw new Error(':model-billing is available in Claude CLI threads with a resolved Claude model.');
    }
    // OpenClaw omits the lifecycle revision until a session's first reset. The patch
    // sends null then, which OpenClaw checks atomically, so a racing /clear or reset
    // that keeps the session ID but mints a revision is still refused.
    const revision = typeof session.lifecycleRevision === 'string' && session.lifecycleRevision ? session.lifecycleRevision : null;
    return { model: session.model, lifecycleRevision: revision, active: session.hasActiveRun !== false, locked: session.runtimeSelectionLocked === true };
  };
  const readPin = async () => {
    checkOwner();
    const payload = await client.request(SESSION_BILLING_METHOD, { routes: [sessionKey] }, 5000);
    checkOwner();
    const rows = record(payload)?.sessions;
    const row = Array.isArray(rows) && rows.length === 1 ? record(rows[0]) : undefined;
    const pin = row?.sessionKey === sessionKey ? parseSessionBillingProfile(row) : undefined;
    if (!pin || pin.sessionId !== sessionId) throw new Error('The Gateway could not read billing for this thread. No account was confirmed.');
    return pin.profileId;
  };
  if (!sessionId || !agentId) throw new Error(':model-billing needs a known thread. Refresh the thread list first.');
  const before = await describe();
  const [auth, labels, pin] = await Promise.all([
    client.request('models.authStatus', { agentId }, 5000), billingLabelsForEndpoint(target.endpoint ?? ''), readPin(),
  ]);
  checkOwner();
  const { accounts, defaultId } = accountChoices(auth, labels);
  const input = argument.toLowerCase();
  if (!input || input === 'list') {
    const current = accounts.find(account => account.id === (pin ?? defaultId));
    const status = pin ? `${current?.key ?? 'account'} (pinned)` : current ? `${current.key} (Gateway default)` : 'Gateway default (account not resolved)';
    return `:model-billing — ${status}\n${accounts.length ? accounts.map(account => `:model-billing ${account.key}`).join('\n') : 'No eligible Claude subscription profiles were returned.'}`;
  }
  const choices = accounts.filter(account => account.key.toLowerCase() === input || account.id.toLowerCase() === input);
  const choice = choices.length === 1 ? choices[0] : undefined;
  if (!choice) throw new Error('Choose one exact Claude subscription profile. Run :model-billing to see available accounts.');
  if (pin === choice.id) return `:model-billing — ${choice.key} is already pinned to this thread.`;
  // Refuse if another client changed the model or started a run while we read accounts.
  const latest = await describe();
  if (latest.model !== before.model || latest.lifecycleRevision !== before.lifecycleRevision) throw new Error('This thread changed. Run :model-billing again.');
  if (latest.locked || latest.active) {
    throw new Error('Billing can change only in an idle Claude CLI thread with an unlocked model.');
  }
  checkOwner();
  await client.request('sessions.patch', { key: sessionKey, expectedSessionId: sessionId,
    expectedLifecycleRevision: latest.lifecycleRevision, model: `anthropic/${latest.model}@${choice.id}` }, 20000);
  try {
    const [confirmed, route] = await Promise.all([readPin(), describe()]);
    if (confirmed !== choice.id || route.model !== latest.model) throw new Error('Billing verification did not match.');
  } catch {
    throw new Error('The Gateway accepted the change, but billing or routing could not be verified. Run :model-billing to check before retrying.');
  }
  return `:model-billing — ${choice.key} pinned to this thread. Model and runtime unchanged.`;
}

function accountChoices(auth: unknown, labels: ReadonlyMap<string, string>) {
  const providers = record(auth)?.providers;
  const matching = Array.isArray(providers) ? providers.flatMap(value => {
    const row = record(value);
    return row?.provider === 'anthropic' ? [row] : [];
  }) : [];
  const row = matching.length === 1 ? matching[0] : undefined;
  if (!row || !Array.isArray(row.profiles)) throw new Error('Claude billing profiles are unavailable from this Gateway.');
  const accounts = new Map<string, Account>();
  for (const value of row.profiles) {
    const profile = record(value);
    const id = profile?.profileId;
    if (typeof id !== 'string' || !id.startsWith('anthropic:') || id === 'anthropic:claude-cli') continue;
    const key = id.slice('anthropic:'.length);
    if (!SAFE_NAME.test(key) || !['oauth', 'token'].includes(String(profile?.type)) || !['static', 'ok'].includes(String(profile?.status))) continue;
    const label = profileLabel(id, 'anthropic', labels);
    accounts.set(id, { id, key, label });
  }
  const result = [...accounts.values()];
  // Prefer the paired Gateway's aliases, without ambiguity or private identifiers in displayed text.
  for (const account of result) {
    const alias = account.label.toLowerCase();
    if (labels.has(account.id) && alias !== 'list' && SAFE_NAME.test(alias)
      && !result.some(other => other !== account && [other.key, other.label].some(value => value.toLowerCase() === alias))) account.key = alias;
    else if (account.key.toLowerCase() === 'list') account.key = account.id;
  }
  const order = row.profileOrder;
  return { accounts: result, defaultId: Array.isArray(order) && order.length === 1 ? order[0] : undefined };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

import type { GatewayProfile } from './setupCode';
import { operatorScopesForProfile } from './gatewayAuthorization';
import { questionScopeNotice } from './questionScopeNotice';

/** The client surface the question-scope upgrade needs. */
export type QuestionScopeUpgradePort = {
  readonly profileForUpgrade: GatewayProfile | null;
  readonly connectionGeneration: number;
  questionScopeNotice: string;
  readonly talk: { readonly live: boolean };
  request<T>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  onIssuedDeviceToken: (token: string, scopes: string[]) => void;
  connect(profile: GatewayProfile): Promise<void>;
};

/**
 * Asks OpenClaw for the question-card scope and waits for its approval. An approved token is
 * handed to `onIssuedDeviceToken` to store, and normally the client reconnects with it. A live
 * Live Voice call owns the socket, so the stored token instead applies on the next ordinary reconnect.
 */
export async function upgradeQuestionScope(client: QuestionScopeUpgradePort, generation: number) {
  const profile = client.profileForUpgrade; if (!profile) return;
  try {
    const scopes = [...new Set([...operatorScopesForProfile(profile), 'operator.questions'])];
    const request = await client.request<{ requestId?: unknown }>('device.scopes.requestUpgrade', { scopes });
    if (generation !== client.connectionGeneration) return;
    if (typeof request.requestId !== 'string' || !request.requestId.trim()) throw new Error('Invalid scope upgrade response');
    client.questionScopeNotice = questionScopeNotice.pending;
    const result = await client.request<{ status?: unknown; deviceToken?: unknown; scopes?: unknown }>('device.scopes.waitUpgrade', { requestId: request.requestId }, 300000);
    if (generation !== client.connectionGeneration) return;
    if (result.status !== 'approved') { client.questionScopeNotice = result.status === 'rejected' ? questionScopeNotice.rejected : questionScopeNotice.unavailable; return; }
    if (typeof result.deviceToken !== 'string' || !result.deviceToken || !Array.isArray(result.scopes) || !result.scopes.every(scope => typeof scope === 'string') || !result.scopes.includes('operator.questions')) throw new Error('Invalid approved scope upgrade');
    const approvedScopes = result.scopes as string[];
    client.onIssuedDeviceToken(result.deviceToken, approvedScopes);
    if (client.talk.live) { client.questionScopeNotice = questionScopeNotice.approvedAfterCall; return; }
    await client.connect({ ...profile, credential: result.deviceToken, scopes: approvedScopes });
  } catch {
    if (generation === client.connectionGeneration) client.questionScopeNotice = questionScopeNotice.unavailable;
  }
}

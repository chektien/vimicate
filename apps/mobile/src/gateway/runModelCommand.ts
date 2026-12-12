import type { GatewayModelCatalog } from './gatewayModelCatalog';
import type { OpenClawClient } from './OpenClawClient';
import { modelCatalogEntriesFromPayload, modelCatalogText, type ModelCommandIntent } from './modelCommandProjection';
import { resolveModelChoice } from './modelMatching';
import { runModelBillingCommand } from './modelBillingCommand';

type BillingTarget = Parameters<typeof runModelBillingCommand>[2];

/** What a model command needs beyond its thread: the billing endpoint and the catalog owner that every `models.list` read goes through. */
export type ModelCommandOwners = { billingEndpoint?: string | undefined; catalog: Pick<GatewayModelCatalog, 'fetch'> };

export async function runModelCommand(client: OpenClawClient, intent: ModelCommandIntent, target: Omit<BillingTarget, 'endpoint'>, awaitOwned: <T>(operation: Promise<T>) => Promise<T>, owners: ModelCommandOwners) {
  if (intent.type === 'billing') return awaitOwned(runModelBillingCommand(client, intent.account, { ...target, endpoint: owners.billingEndpoint }));
  if (intent.type === 'catalog') return modelCatalogText(await awaitOwned(owners.catalog.fetch()));
  const model = intent.model ? resolveModelChoice(modelCatalogEntriesFromPayload(await awaitOwned(owners.catalog.fetch())), intent.model) : intent.model;
  await awaitOwned(client.patchSessionModel(target.sessionKey, model, target.sessionId));
  return model === null ? intent.displayText : `:model ${model} — changed this thread to ${model}.`;
}

import type { OpenClawClient } from './OpenClawClient';
import { modelCatalogEntriesFromPayload, modelCatalogText, type ModelCommandIntent } from './modelCommandProjection';
import { resolveModelChoice } from './modelMatching';
import { runModelBillingCommand } from './modelBillingCommand';

export async function runModelCommand(client: OpenClawClient, intent: ModelCommandIntent, target: Parameters<typeof runModelBillingCommand>[2], awaitOwned: <T>(operation: Promise<T>) => Promise<T>) {
  if (intent.type === 'billing') return awaitOwned(runModelBillingCommand(client, intent.account, target));
  if (intent.type === 'catalog') return modelCatalogText(await awaitOwned(client.listModels()));
  const model = intent.model ? resolveModelChoice(modelCatalogEntriesFromPayload(await awaitOwned(client.listModels())), intent.model) : intent.model;
  await awaitOwned(client.patchSessionModel(target.sessionKey, model, target.sessionId));
  return model === null ? intent.displayText : `:model ${model} — changed this thread to ${model}.`;
}

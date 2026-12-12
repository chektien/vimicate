import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { commandsFromPayload, type GatewayCommand } from './gatewayCommands';
import type { GatewayModelCatalog } from './gatewayModelCatalog';
import type { OpenClawClient } from './OpenClawClient';

/**
 * Connect and resume owner for everything colon-command completion can offer:
 * the advertised command vocabulary and the configured provider/model catalog
 * its arguments are drawn from. The catalog itself belongs to
 * `GatewayModelCatalog`, which commands also refresh. A missing catalog is not
 * a command-vocabulary failure, so it never publishes a connection problem —
 * the completion owner states that truth at the moment Tab asks for a candidate.
 */
export function useGatewayCommands(
  client: OpenClawClient,
  scenePublicationAuthority: { current: HistoryPublicationAuthority },
  setCommands: Dispatch<SetStateAction<GatewayCommand[]>>,
  modelCatalog: GatewayModelCatalog,
  setDetail: Dispatch<SetStateAction<string>>,
) {
  return useCallback(async () => {
    if (client.status !== 'connected' || !scenePublicationAuthority.current.isActive) return;
    const activityRevision = scenePublicationAuthority.current.capture(); const connection = client.connectionRevision;
    const [advertised] = await Promise.allSettled([client.listCommands(), modelCatalog.load()]);
    if (!scenePublicationAuthority.current.owns(activityRevision) || client.connectionRevision !== connection) return;
    if (advertised.status === 'fulfilled') setCommands(commandsFromPayload(advertised.value));
    else setDetail(advertised.reason instanceof Error ? advertised.reason.message : 'commands failed');
  }, [client, modelCatalog, scenePublicationAuthority, setCommands, setDetail]);
}

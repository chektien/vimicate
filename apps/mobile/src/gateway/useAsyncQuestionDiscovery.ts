import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import type { OpenClawClient, GatewayStatus } from './OpenClawClient';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { historyProofReaderFor } from './historyProof';

export function useAsyncQuestionDiscovery(client: OpenClawClient | undefined, status: GatewayStatus, endpoint: string,
  projects: WorkspaceProject[] | undefined, selectedSessionKey: string | undefined, authority: MutableRefObject<HistoryPublicationAuthority>, observe: (rows: WorkspaceMessage[]) => void, catchupSessions: ReadonlySet<string> = new Set(),
  ownerGeneration?: () => number) {
  const catchupKey = JSON.stringify([...catchupSessions].sort());
  const latest = useRef({ projects, observe, status, selectedSessionKey, catchupSessions, ownerGeneration }); latest.current = { projects, observe, status, selectedSessionKey, catchupSessions, ownerGeneration };
  const proofReader = useMemo(() => client ? historyProofReaderFor(client) : undefined, [client]);
  const discovery = useMemo(() => new AsyncQuestionDiscovery(
    (key, offset, toolResultMaxChars, limit = 80) => client!.discoveryHistory(key, { limit, offset, ...(toolResultMaxChars ? { toolResultMaxChars } : {}) }),
    rows => latest.current.observe(rows),
    (key, cursor) => client!.discoveryHistory(key, { cursor }),
    // An old plugin without the method answers no proofs, and every read proceeds as before.
    keys => proofReader ? proofReader.read(keys, 'discovery') : Promise.resolve(new Map())), [client, endpoint, proofReader]);
  const reconcile = useCallback(() => {
    if (!client || latest.current.status !== 'connected' || !authority.current.isActive) { discovery.retire(); return; }
    const scene = authority.current.capture(); const connection = client.connectionRevision;
    // A Live Voice call needs the JavaScript thread, so offscreen question reads wait until it ends (field lag, 1 Dec).
    discovery.reconcile(latest.current.projects ?? [], { revision: JSON.stringify([scene, connection]), selectedSessionKey: latest.current.selectedSessionKey, catchupSessions: latest.current.catchupSessions,
      paused: () => client.talk?.live === true, connection, ownerGeneration: () => latest.current.ownerGeneration?.(),
      owns: () => authority.current.owns(scene) && client.connectionRevision === connection && client.status === 'connected' });
  }, [authority, client, discovery]);
  const signal = authority.current.signal;
  useEffect(() => {
    reconcile();
    const retire = () => discovery.retire(); signal.addEventListener('abort', retire);
    return () => signal.removeEventListener('abort', retire);
  }, [catchupKey, discovery, projects, reconcile, selectedSessionKey, signal, status]);
  useEffect(() => () => discovery.retire(), [discovery]);
  // When a call ends, read whatever changed during it.
  useEffect(() => client?.talk?.onLiveChange(() => { if (client.talk?.live !== true) reconcile(); }), [client, reconcile]);
  return useMemo(() => ({ refresh: () => { discovery.retire(); reconcile(); }, retire: () => discovery.retire(), reset: () => discovery.reset() }), [discovery, reconcile]);
}

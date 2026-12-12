import { useEffect, useMemo, useRef, useState } from 'react';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { needsAcpChildIdentity, readAcpChildIdentity, withAcpChildIdentity, type AcpChildIdentity } from './acpChildIdentity';

const MAX_ENTRIES = 64;
type Answers = { owner: string; map: ReadonlyMap<string, AcpChildIdentity> };

/**
 * Owns the plugin's ACP child identities for one Gateway endpoint. Only the
 * selected thread is asked about, and nothing polls. A resolved identity is
 * kept for its generation (64 threads, newest last) and applied only while the
 * thread's row has that generation, so it is not asked again. A child with no
 * identity yet (unresolved, or a failed read) is asked again on its next
 * selection, a new generation or a reconnect, never on a plain re-render. An
 * older plugin without the method is not asked again on the same connection.
 * Requests in flight are keyed by connection, so a reconnect asks again even
 * while an older connection's request is still pending.
 */
export function useAcpChildIdentities(client: OpenClawClient, status: GatewayStatus, scene: { current: HistoryPublicationAuthority }, endpoint: string, selectedKey: string, projects: WorkspaceProject[]) {
  const [answers, setAnswers] = useState<Answers>({ owner: endpoint, map: new Map() });
  const unsupportedOn = useRef<{ owner: string; connection: number } | null>(null);
  const inFlight = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const selected = projects.find(project => project.sessionKey === selectedKey);
  const target = needsAcpChildIdentity(selected) ? selected : undefined;
  const known = answers.owner === endpoint && target ? answers.map.get(target.sessionKey)?.sessionId === target.sessionId : false;
  const revision = client.connectionRevision;
  useEffect(() => {
    if (!target || known || status !== 'connected' || client.status !== 'connected' || !scene.current.isActive) return;
    const connection = client.connectionRevision;
    if (unsupportedOn.current?.owner === endpoint && unsupportedOn.current.connection === connection) return;
    const { sessionKey, sessionId } = target;
    const flight = `${endpoint}\0${connection}\0${sessionKey}\0${sessionId}`;
    if (inFlight.current.has(flight)) return;
    inFlight.current.add(flight);
    const activity = scene.current.capture();
    const owns = () => mounted.current && client.status === 'connected' && client.connectionRevision === connection && scene.current.owns(activity);
    const request = (method: string, params?: Record<string, unknown>, timeoutMs?: number) => client.request(method, params, timeoutMs);
    void readAcpChildIdentity(request, sessionKey, sessionId).then(read => {
      if (!owns()) return;
      if (read.kind === 'unsupported') unsupportedOn.current = { owner: endpoint, connection };
      if (read.kind !== 'resolved') return;
      setAnswers(current => {
        const map = new Map(current.owner === endpoint ? current.map : []);
        map.delete(sessionKey);
        map.set(sessionKey, read.identity);
        while (map.size > MAX_ENTRIES) map.delete(map.keys().next().value!);
        return { owner: endpoint, map };
      });
    }).finally(() => { inFlight.current.delete(flight); });
    // Keyed on what selects a read, not on the project object, so a re-render cannot re-trigger it.
  }, [client, endpoint, known, revision, scene, status, target?.sessionKey, target?.sessionId]);
  return useMemo(() => {
    if (answers.owner !== endpoint || !answers.map.size) return projects;
    return projects.map(project => withAcpChildIdentity(project, answers.map.get(project.sessionKey)));
  }, [answers, endpoint, projects]);
}

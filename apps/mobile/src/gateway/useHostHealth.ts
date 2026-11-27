import { useCallback, useEffect, useRef, useState } from 'react';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import type { GatewayRequestFailure } from './gatewayRequestDelivery';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { useActiveInterval } from '../lifecycle/useActiveInterval';
import { HOST_HEALTH_METHOD, hostHealthDetailRows, hostHealthSegment, INITIAL_HOST_HEALTH, nextHostHealth, parseHostHealth, type HostHealthSegment, type HostHealthState } from './hostHealth';

/** Modest: the host caches for 15 s, so two devices cost at most a few samples a minute. */
const POLL_INTERVAL_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

export type HostHealthView = { segment: HostHealthSegment; rows: { label: string; value: string }[] } | null;

/** An older plugin without the method answers this way; stop asking until the next connection. */
export function hostHealthUnsupported(error: unknown) {
  return error instanceof Error && (error as GatewayRequestFailure).gatewayCode === 'INVALID_REQUEST'
    && error.message.includes(`unknown method: ${HOST_HEALTH_METHOD}`);
}

function viewFor(state: HostHealthState): HostHealthView {
  const segment = hostHealthSegment(state);
  return segment && state.snapshot ? { segment, rows: hostHealthDetailRows(state.snapshot) } : null;
}

/**
 * Polls host health only while the scene is active and the Gateway is
 * connected, one owned read at a time. A reading describes the Gateway on one
 * socket, so its identity is the connection revision: a new socket, a lost
 * connection or disposal retires the reading and any read in flight, and so
 * does suspending the scene, so resuming always reads afresh. It publishes to
 * React only when what the status line shows changes, so a healthy host costs
 * no workspace render.
 */
export function useHostHealth(client: OpenClawClient, status: GatewayStatus, scenePublicationAuthority: { current: HistoryPublicationAuthority }): HostHealthView {
  const connection = status === 'connected' ? client.connectionRevision : null;
  // Tagged with its connection, so the render after a socket change cannot show the previous Gateway's reading.
  const [owned, setOwned] = useState<{ connection: number | null; view: HostHealthView }>({ connection: null, view: null });
  const [unsupportedConnection, setUnsupportedConnection] = useState<number | null>(null);
  const state = useRef<HostHealthState>(INITIAL_HOST_HEALTH);
  const published = useRef('null');
  const sequence = useRef(0);
  const inFlight = useRef<(() => boolean) | null>(null);
  const mounted = useRef(true);
  const publish = useCallback((next: HostHealthState, at: number | null) => {
    state.current = next;
    const nextView = viewFor(next);
    const key = JSON.stringify([at, nextView]);
    if (key === published.current) return;
    published.current = key;
    setOwned({ connection: at, view: nextView });
  }, []);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; sequence.current += 1; inFlight.current = null; }; }, []);
  useEffect(() => { sequence.current += 1; inFlight.current = null; publish(INITIAL_HOST_HEALTH, connection); }, [connection, publish]);

  const read = useCallback(async () => {
    if (connection === null || client.status !== 'connected' || client.connectionRevision !== connection || !scenePublicationAuthority.current.isActive) return;
    // A read retired by suspension or a new socket no longer blocks its replacement.
    if (inFlight.current?.()) return;
    const owned = ++sequence.current;
    const activity = scenePublicationAuthority.current.capture();
    const owns = () => mounted.current && sequence.current === owned && client.status === 'connected'
      && client.connectionRevision === connection && scenePublicationAuthority.current.owns(activity);
    inFlight.current = owns;
    try {
      const payload = await client.request(HOST_HEALTH_METHOD, {}, REQUEST_TIMEOUT_MS);
      if (owns()) publish(nextHostHealth(state.current, parseHostHealth(payload)), connection);
    } catch (error) {
      if (!owns()) return;
      if (hostHealthUnsupported(error)) { setUnsupportedConnection(connection); publish(INITIAL_HOST_HEALTH, connection); return; }
      publish(nextHostHealth(state.current, null), connection);
    } finally {
      if (inFlight.current === owns) inFlight.current = null;
    }
  }, [client, connection, publish, scenePublicationAuthority]);
  const readRef = useRef(read); readRef.current = read;
  const enabled = connection !== null && unsupportedConnection !== connection;
  useActiveInterval(() => void readRef.current(), POLL_INTERVAL_MS, enabled, true, connection);
  return owned.connection === connection ? owned.view : null;
}

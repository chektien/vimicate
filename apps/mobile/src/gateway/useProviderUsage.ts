import { useCallback, useEffect, useRef, useState } from 'react';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import type { ProviderUsageState } from './providerQuota';
import { useActiveInterval } from '../lifecycle/useActiveInterval';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { GatewayProfile } from './setupCode';
import { USAGE_FOLLOW_UP_BUDGET, usageFollowUpDelay } from './providerUsageFreshness';
import { antigravityFollowUpDelay } from './antigravityUsage';
import { sessionAgentId } from './billingAccount';
import { mergeSessionPins, readSessionBilling, type SessionPins } from './sessionBilling';

/** Matches the Gateway usage cache, so a billing switch shows within a minute. */
const REFRESH_INTERVAL_MS = 60 * 1000;
const EMPTY_USAGE: ProviderUsageState = { phase: 'idle', snapshot: null };

export function useProviderUsage(client: OpenClawClient, profile: GatewayProfile | null, status: GatewayStatus, scenePublicationAuthority: { current: HistoryPublicationAuthority }, selectedKey = '') {
  const authority = providerUsageAuthority(profile);
  const [owned, setOwned] = useState<{ authority: string | null; state: ProviderUsageState }>({ authority, state: EMPTY_USAGE });
  const authorityRef = useRef(authority); authorityRef.current = authority;
  const requestSequence = useRef(0);
  const mounted = useRef(true);
  // One follow-up timer, owned here: replaced by any newer refresh and
  // cancelled on account change, disconnect and disposal. One that fires while
  // the scene is suspended sends nothing (the read checks scene activity first).
  const followUp = useRef<FollowUp>({ timer: null, remaining: USAGE_FOLLOW_UP_BUDGET, requiredAt: 0 });
  const inFlight = useRef(false);
  // The selected thread's own billing pin, per account. One small plugin RPC
  // with no provider refresh, read on selection and with each poll.
  const [pins, setPins] = useState<{ authority: string | null; map: SessionPins }>({ authority, map: {} });
  const pinSequence = useRef(0);
  const selectedKeyRef = useRef(selectedKey); selectedKeyRef.current = selectedKey;
  const agentId = sessionAgentId(profile?.sessionKey ?? '');
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; requestSequence.current += 1; cancelFollowUp(followUp.current); };
  }, []);
  useEffect(() => {
    requestSequence.current += 1; inFlight.current = false; pinSequence.current += 1; pinReads.current.clear();
    cancelFollowUp(followUp.current); followUp.current = { timer: null, remaining: USAGE_FOLLOW_UP_BUDGET, requiredAt: 0 };
    setOwned({ authority, state: EMPTY_USAGE }); setPins({ authority, map: {} });
  }, [authority]);
  const read = useCallback(async (isFollowUp: boolean) => {
    if (!authority || client.status !== 'connected' || !scenePublicationAuthority.current.isActive) return;
    cancelFollowUp(followUp.current);
    if (!isFollowUp) followUp.current.remaining = USAGE_FOLLOW_UP_BUDGET;
    const activityRevision = scenePublicationAuthority.current.capture();
    const sequence = ++requestSequence.current;
    const connection = client.connectionRevision;
    const ownsRequest = () => mounted.current
      && authorityRef.current === authority
      && requestSequence.current === sequence
      && client.status === 'connected' && client.connectionRevision === connection
      && scenePublicationAuthority.current.owns(activityRevision);
    setOwned((current) => current.authority === authority
      ? { authority, state: { ...current.state, phase: 'loading' } }
      : { authority, state: { phase: 'loading', snapshot: null } });
    const requestedAt = Date.now();
    inFlight.current = true;
    try {
      const result = await client.providerUsage(ownsRequest, agentId);
      if (!ownsRequest()) return;
      const receivedAt = Date.now();
      setOwned({ authority, state: { phase: 'ready', snapshot: { payload: result.payload, billing: result.billing, receivedAt } } });
      // A pin can change between selections too; re-read the selected thread's with each usage read.
      void readPinRef.current?.(selectedKeyRef.current);
      // `updatedAt` is Gateway time; compare it on the device clock.
      const updatedAt = typeof result.payload.updatedAt === 'number' ? result.payload.updatedAt - (Number.isFinite(result.clockOffsetMs) ? result.clockOffsetMs : 0) : result.payload.updatedAt;
      const delays = [usageFollowUpDelay({ updatedAt, requestedAt, requiredAt: followUp.current.requiredAt, now: receivedAt }),
        antigravityFollowUpDelay({ observedAt: result.antigravityObservedAt, requiredAt: followUp.current.requiredAt, now: receivedAt })].filter((value): value is number => value !== null);
      const delay = delays.length ? Math.min(...delays) : null;
      if (delay === null || followUp.current.remaining <= 0) return;
      followUp.current.remaining -= 1;
      // Admit the follow-up only while this read still owns the account, scene and socket.
      followUp.current.timer = setTimeout(() => { followUp.current.timer = null; if (ownsRequest()) void read(true); }, delay);
    } catch {
      if (!ownsRequest()) return;
      setOwned((current) => current.authority === authority
        ? { authority, state: { phase: 'error', snapshot: current.state.snapshot } }
        : { authority, state: { phase: 'error', snapshot: null } });
    } finally {
      if (requestSequence.current === sequence) inFlight.current = false;
    }
  }, [agentId, authority, client, scenePublicationAuthority]);
  const refresh = useCallback(() => read(false), [read]);
  // One read in flight per thread, each with its own sequence, so A → B → A coalesces.
  const pinReads = useRef(new Map<string, number>());
  const readPin = useCallback(async (sessionKey: string) => {
    if (!authority || !sessionKey || client.status !== 'connected' || !scenePublicationAuthority.current.isActive) return;
    if (pinReads.current.has(sessionKey)) return;
    const sequence = ++pinSequence.current;
    pinReads.current.set(sessionKey, sequence);
    const connection = client.connectionRevision;
    const activityRevision = scenePublicationAuthority.current.capture();
    const owns = () => mounted.current && authorityRef.current === authority && pinReads.current.get(sessionKey) === sequence
      && client.status === 'connected' && client.connectionRevision === connection && scenePublicationAuthority.current.owns(activityRevision);
    try {
      const read = await readSessionBilling((method, params, timeoutMs) => client.request(method, params, timeoutMs), profile?.endpoint ?? '', [sessionKey], undefined,
        () => owns() && selectedKeyRef.current === sessionKey);
      if (!owns()) return;
      // An unreadable refresh clears this thread's pin rather than leaving the old one current.
      const readAt = Date.now();
      setPins((current) => ({ authority, map: mergeSessionPins(current.authority === authority ? current.map : {}, read ?? { [sessionKey]: 'unknown' }, readAt) }));
    } catch { /* an unreadable pin stays unknown */ } finally {
      if (pinReads.current.get(sessionKey) === sequence) pinReads.current.delete(sessionKey);
    }
  }, [authority, client, profile?.endpoint, scenePublicationAuthority]);
  const readPinRef = useRef(readPin); readPinRef.current = readPin;
  // Keyed on what selects a pin, not on callback identity, so a re-render cannot re-trigger the read.
  useEffect(() => { void readPinRef.current(selectedKey); }, [authority, selectedKey, status]);
  const readRef = useRef(read); readRef.current = read;
  const endedRun = useRef('');
  /** A finished turn changes the quota it billed, so readings cached before it
   * are stale. Stable across renders for the workspace's one event handler.
   * Turn ends coalesce: one in flight or a scheduled follow-up absorbs the
   * newer requirement instead of restarting Gateway refreshes. */
  const noteTurnEnded = useCallback((run: { sessionKey: string; runId: string }, at = Date.now()) => {
    const key = `${run.sessionKey}\0${run.runId}`;
    if (endedRun.current === key) return;
    endedRun.current = key;
    followUp.current.requiredAt = Math.max(followUp.current.requiredAt, at);
    if (inFlight.current || followUp.current.timer !== null) { followUp.current.remaining = USAGE_FOLLOW_UP_BUDGET; return; }
    void readRef.current(false);
  }, []);

  useEffect(() => {
    if (status === 'connected') return;
    requestSequence.current += 1; inFlight.current = false;
    cancelFollowUp(followUp.current);
    setOwned((current) => current.authority === authority
      ? { authority, state: { phase: 'idle', snapshot: current.state.snapshot } }
      : { authority, state: EMPTY_USAGE });
  }, [authority, status]);
  useActiveInterval(() => void refresh(), REFRESH_INTERVAL_MS, status === 'connected' && Boolean(authority), true, authority);

  const state = owned.authority === authority ? owned.state : EMPTY_USAGE;
  return { state: pins.authority === authority && Object.keys(pins.map).length ? { ...state, pins: pins.map } : state, refresh, noteTurnEnded };
}

type FollowUp = { timer: ReturnType<typeof setTimeout> | null; remaining: number; requiredAt: number };
function cancelFollowUp(followUp: FollowUp) {
  if (followUp.timer !== null) clearTimeout(followUp.timer);
  followUp.timer = null;
}

function providerUsageAuthority(profile: GatewayProfile | null) {
  if (!profile) return null;
  return JSON.stringify([profile.endpoint, profile.sessionKey, profile.credentialKind, profile.credential]);
}

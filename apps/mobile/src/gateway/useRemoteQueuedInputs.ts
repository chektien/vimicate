import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QueuedPromptOptions } from './useGatewayQueuedPrompts';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { remoteQueuedInputScope as remoteScope } from './remoteQueuedInputScope';
import { readRemoteQueueBatch, type GatewayQueuedInputState } from './gatewayQueuedInput';

export type RemoteQueuedInputView = {
  readOnly: true; runId: string; sessionKey: string; sessionId: string;
  state: 'queued' | 'unknown' | 'consumed' | 'released' | 'interrupted' | 'cancelled';
  predecessorRunId?: never; detail?: string; canCancel: false; canRunNow: false; busy: boolean;
};

/** One completed read for one row. `startedAt` orders it against a check the
 * reader asked for, so an older background result never answers that request. */
type RemoteCheck = { receipt: GatewayQueuedInputState; startedAt: number; failed: boolean };
/** `seenAt` records when each row was first presented, so a row that arrives after a check never inherits that check's outcome. */
type RemoteOwner = { receipts: Map<string, RemoteCheck>; seenAt: Map<string, number>; busy: boolean; recheck: boolean; requestedAt?: number; settledAt?: number };
const SEEN_ROW_LIMIT = 128;

/** Server custody is visible without inventing a local preparation or granting
 * mutation authority. Reads and their results retire with the exact scene. */
export function useRemoteQueuedInputs(options: QueuedPromptOptions, localRecord: (message: WorkspaceMessage) => unknown) {
  const latest = useRef({ options, localRecord }); latest.current = { options, localRecord };
  const [version, publish] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const scene = options.authority.current; const epoch = scene.capture();
  const connectionRevision = options.client.connectionRevision;
  const owner = useMemo((): RemoteOwner => ({ receipts: new Map(), seenAt: new Map(), busy: false, recheck: false }),
    [options.endpoint, options.client, options.client.connectionRevision, options.status, options.selectedSessionKey, options.selectedSessionId, scene, epoch]);
  const currentOwner = useRef(owner); currentOwner.current = owner;
  const eligible = (message: WorkspaceMessage) => {
    const current = latest.current.options;
    return remoteScope(message) && message.sessionKey === current.selectedSessionKey
      && message.transcriptSessionId === current.selectedSessionId && !latest.current.localRecord(message);
  };
  const refresh = useCallback(async (explicit = false) => {
    const current = latest.current.options; const authority = current.authority.current; const revision = authority.capture();
    const connection = current.client.connectionRevision;
    const owns = () => mounted.current && currentOwner.current === owner && authority.owns(revision)
      && latest.current.options.status === 'connected' && latest.current.options.client === current.client
      && current.client.connectionRevision === connection;
    if (currentOwner.current !== owner || current.status !== 'connected' || !authority.owns(epoch)
      || current.client.connectionRevision !== connectionRevision) return;
    if (explicit) owner.requestedAt = Date.now();
    // A requested check during a background pass runs once more afterwards,
    // so its answer comes from a read that started after the request.
    if (owner.busy) { if (explicit) { owner.recheck = true; publish(value => value + 1); } return; }
    const unread = () => {
      const rows = (latest.current.options.messages ?? []).filter(eligible).slice(-16);
      const keys = new Set(rows.map(receiptKey));
      for (const key of owner.receipts.keys()) if (!keys.has(key)) owner.receipts.delete(key);
      // Custody that has left the queue cannot return. Stop polling it.
      return rows.filter(message => !terminal(owner.receipts.get(receiptKey(message))?.receipt));
    };
    const held = owner.receipts.size;
    let rows = unread();
    if (!rows.length) {
      if (explicit) owner.settledAt = Date.now();
      if (explicit || owner.receipts.size !== held) publish(value => value + 1);
      return;
    }
    owner.busy = true; publish(value => value + 1);
    try {
      do {
        owner.recheck = false;
        if (!owns()) return;
        const startedAt = Date.now();
        const results = await readRemoteQueueBatch(current.client, rows.map(message => remoteScope(message)!), current.messages ?? [], owns);
        if (!owns()) return;
        rows.forEach((message, index) => owner.receipts.set(receiptKey(message), { ...results[index]!, startedAt }));
        rows = owner.recheck && owns() ? unread() : [];
        if (rows.length) publish(value => value + 1);
        else if (owner.requestedAt !== undefined) owner.settledAt = Date.now();
      } while (rows.length);
    } finally {
      owner.busy = false;
      if (owns()) publish(value => value + 1);
    }
  }, [owner, epoch, connectionRevision]);
  const view = (message: WorkspaceMessage): RemoteQueuedInputView | undefined => {
    if (!eligible(message)) return;
    const scope = remoteScope(message)!;
    const connected = mounted.current && currentOwner.current === owner && options.status === 'connected'
      && scene.owns(epoch) && options.client.connectionRevision === connectionRevision;
    const check = connected ? owner.receipts.get(receiptKey(message)) : undefined;
    const receipt = check?.receipt;
    const state = !connected ? 'unknown' : receipt?.state === 'interrupted' && receipt.reason === 'cancelled' ? 'cancelled'
      : receipt?.state ?? 'unknown';
    const key = receiptKey(message);
    if (!owner.seenAt.has(key)) {
      owner.seenAt.set(key, Date.now());
      if (owner.seenAt.size > SEEN_ROW_LIMIT) owner.seenAt.delete(owner.seenAt.keys().next().value!);
    }
    const requested = owner.requestedAt !== undefined && owner.seenAt.get(key)! <= owner.requestedAt;
    const detail = connected && requested ? checkOutcome(owner, state, check) : undefined;
    // Background polling stays quiet. Only a check the reader asked for shows progress, on the rows it covered.
    const checking = requested && owner.requestedAt !== undefined && (owner.settledAt === undefined || owner.settledAt < owner.requestedAt);
    return { ...scope, readOnly: true, state, ...(detail ? { detail } : {}), canCancel: false, canRunNow: false, busy: owner.busy && checking };
  };
  // Every fact `view` reads belongs to `owner`, and each change of one is published through `version`.
  return { refresh, view, owner, version };
}

function terminal(receipt: GatewayQueuedInputState | undefined) {
  return receipt?.state === 'consumed' || receipt?.state === 'released';
}

/** The answer to a check the reader asked for. A resolved state is its own
 * answer. An unchanged one says so, with the time of the read. */
function checkOutcome(owner: RemoteOwner, state: RemoteQueuedInputView['state'], check: RemoteCheck | undefined) {
  const requestedAt = owner.requestedAt;
  if (requestedAt === undefined || state !== 'queued' && state !== 'unknown') return;
  if (check && check.startedAt >= requestedAt) {
    if (check.failed) return 'Status check failed. The message has not been resent. Try again in a moment.';
    return state === 'queued' ? `Still waiting in the server queue. Checked at ${clock(check.startedAt)}.`
      : `Status is still unconfirmed. Checked at ${clock(check.startedAt)}.`;
  }
  if (!owner.busy && owner.settledAt !== undefined && owner.settledAt >= requestedAt) {
    return 'Status could not be checked from here. The message has not been resent.';
  }
}

function clock(at: number) {
  const time = new Date(at);
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
}

function receiptKey(message: WorkspaceMessage) {
  return JSON.stringify([message.id, message.sessionKey, message.transcriptSessionId, message.inputReceiptRunId, message.inputPendingId ?? message.id]);
}

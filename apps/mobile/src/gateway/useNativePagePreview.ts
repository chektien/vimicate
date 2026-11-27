import { useCallback, useMemo, useState } from 'react';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { OpenClawClient } from './OpenClawClient';
import type { GatewaySessionGeneration } from './registrySessionIdentity';
import type { DeferredPromptRefusals } from './deferredPromptRefusals';
import { historyCursorFromPayload } from './historyPagination';
import { recordHistoryTransport } from './historyTransport';
import { latestHistoryRefreshAction } from './historyReviewPublication';
import { latestPresentationWindow } from './historyWindow';
import { messagesOwnedBySessionGeneration } from './sessionGenerationPublication';

type Cell<T> = { current: T };
type Preview = { key: string; owns: () => boolean; rows: WorkspaceMessage[] };

export function useNativePagePreview(client: OpenClawClient, generation: Cell<GatewaySessionGeneration | null>, path: Cell<string>, refusals: Cell<DeferredPromptRefusals>, visible: WorkspaceMessage[], key: string, enabled: boolean, context?: () => WorkspaceMessage[]) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const receive = useCallback((sessionKey: string, payload: Record<string, unknown>, owns: () => boolean) => {
    const identity = generation.current;
    if (!owns() || !identity || payload.sessionKey !== sessionKey || payload.sessionId !== identity.sessionId) return;
    const rows = client.decorateMessages(messagesFromPayload(payload, path.current, context?.() ?? []), sessionKey);
    recordHistoryTransport(historyCursorFromPayload(payload, sessionKey), 0, rows, payload);
    const bounded = latestPresentationWindow(messagesOwnedBySessionGeneration(rows, identity));
    if (bounded.some(row => row.role === 'assistant' && row.text)) setPreview({ key: sessionKey, owns, rows: bounded });
  }, [client, generation, path, context]);
  const active = enabled && preview?.key === key && preview.owns() ? preview : null;
  const messages = useMemo(() => {
    if (!active || !active.rows.some(row => row.role === 'assistant' && row.text && !visible.some(old => old.id === row.id && old.text === row.text))) return visible;
    if ([...active.rows, ...visible].some(row => row.question || row.approval)) return visible;
    return refusals.current.filter(key, latestHistoryRefreshAction(active.rows, key, () => visible)(visible));
  }, [active, visible, key, refusals]);
  return { receive, messages };
}

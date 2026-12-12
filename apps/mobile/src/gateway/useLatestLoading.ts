import { useCallback, useEffect, useRef, useState } from 'react';
import { LatestHistoryRecovery } from './latestHistoryRecovery';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';

/** Read-only request signal. Latest history keeps all request authority. */
export function useLatestLoading(authority: { current: HistoryPublicationAuthority | null }) {
  const [loading, setLoading] = useState<LatestHistoryLoading>(null);
  const recovery = useRef(new LatestHistoryRecovery()).current;
  useEffect(() => { recovery.activate(); return recovery.dispose; }, [recovery]);
  const clear = useCallback(() => setLoading(null), []);
  return { recovery, sessionKey: loading?.owns() ? loading.sessionKey : undefined, clear, report: latestHistoryLoadingReporter(setLoading, authority) };
}

export type LatestHistoryLoading = { sessionKey: string; request: object; owns: () => boolean } | null;

/** Publish loading only for this existing history owner's live request token. */
export function latestHistoryLoadingReporter(
  publish: (action: (current: LatestHistoryLoading) => LatestHistoryLoading) => void,
  authority: { current: HistoryPublicationAuthority | null },
) {
  return (sessionKey: string, request: object, loading: boolean, owns: () => boolean) => {
    if (authority.current?.isActive) publish(current => loading ? { sessionKey, request, owns } : current?.request === request ? null : current);
  };
}

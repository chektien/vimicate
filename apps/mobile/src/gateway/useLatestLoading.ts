import { useCallback, useEffect, useRef, useState } from 'react';
import { LatestHistoryRecovery } from './latestHistoryRecovery';
import { latestHistoryLoadingReporter, type LatestHistoryLoading } from './latestHistoryLoading';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';

/** Read-only request signal. Latest history keeps all request authority. */
export function useLatestLoading(authority: { current: HistoryPublicationAuthority | null }) {
  const [loading, setLoading] = useState<LatestHistoryLoading>(null);
  const recovery = useRef(new LatestHistoryRecovery()).current;
  useEffect(() => { recovery.activate(); return recovery.dispose; }, [recovery]);
  const clear = useCallback(() => setLoading(null), []);
  return { recovery, sessionKey: loading?.owns() ? loading.sessionKey : undefined, clear, report: latestHistoryLoadingReporter(setLoading, authority) };
}

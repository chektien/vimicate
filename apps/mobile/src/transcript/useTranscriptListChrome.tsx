import { useMemo, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import { workspaceFontMetrics } from '../ui/workspaceTypography';
import { TRANSCRIPT_HORIZONTAL_INSET, TRANSCRIPT_VERTICAL_INSET } from './transcriptPaneGeometry';
import { TranscriptHistoryEnd } from './TranscriptHistoryEnd';
import { TranscriptHistoryStart } from './TranscriptHistoryStart';

type Actions = { onRetryHistory: () => void; onJumpToLatest?: (() => void) | undefined };
type Options = {
  actions: RefObject<Actions>;
  questionNotice: string | undefined;
  loadingOlder: boolean; loadingNewer: boolean; historyProblem: string | undefined;
  canLoadOlder: boolean; hasNewerHistory: boolean; canJumpToLatest: boolean; canLoadNewer: boolean;
  requestOlderHistory: () => boolean; requestNewerHistory: () => boolean;
  fontScale: number; date: string | undefined; omission: boolean;
};

/**
 * FlashList is memoised and measures every mounted row after its own renders.
 * Its header, footer and empty view therefore keep their identity until what
 * they show changes, and reach the shell's newest closures through `actions`.
 */
export function useTranscriptListChrome({ actions, questionNotice, loadingOlder, loadingNewer, historyProblem, canLoadOlder, hasNewerHistory, canJumpToLatest, canLoadNewer, requestOlderHistory, requestNewerHistory, fontScale, date, omission }: Options) {
  const header = useMemo(() => <>{questionNotice ? <Text accessibilityRole="alert" style={styles.emptyDetail}>{questionNotice}</Text> : null}
    <TranscriptHistoryStart loading={loadingOlder} problem={historyProblem} canLoad={canLoadOlder}
      fontScale={fontScale} date={date} omission={omission}
      onRetry={() => actions.current.onRetryHistory()} onLoad={requestOlderHistory} /></>,
  [actions, questionNotice, loadingOlder, historyProblem, canLoadOlder, fontScale, date, omission, requestOlderHistory]);
  const footer = useMemo(() => hasNewerHistory && canJumpToLatest
    ? <TranscriptHistoryEnd onPress={() => actions.current.onJumpToLatest?.()} onLoadNewer={canLoadNewer ? requestNewerHistory : undefined} loadingNewer={loadingNewer} problem={historyProblem} />
    : null, [actions, hasNewerHistory, canJumpToLatest, canLoadNewer, requestNewerHistory, loadingNewer, historyProblem]);
  const empty = useMemo(() => <View style={styles.empty}><Text style={[styles.emptyText, workspaceFontMetrics(12, fontScale, 20)]}>~ no transcript loaded</Text><Text style={[styles.emptyDetail, workspaceFontMetrics(10, fontScale, 17)]}>checking this workspace's session history…</Text></View>, [fontScale]);
  return { header, footer, empty };
}

const styles = StyleSheet.create({
  empty: { paddingHorizontal: TRANSCRIPT_HORIZONTAL_INSET, paddingVertical: TRANSCRIPT_VERTICAL_INSET }, emptyText: { color: colors.faint, fontFamily: type.mono, fontSize: 12 }, emptyDetail: { marginTop: 3, color: colors.inkMuted, fontFamily: type.mono, fontSize: 10 },
});

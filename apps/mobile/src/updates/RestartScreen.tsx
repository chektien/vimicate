import { useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme/tokens';
import { isRestarting, subscribeToRestart } from './restartScreenState';

export function RestartScreen({ children }: { children: ReactNode }) {
  const cleared = useSyncExternalStore(subscribeToRestart, isRestarting, isRestarting);
  return cleared ? <View style={styles.root}><Text style={styles.text}>Restarting…</Text></View> : children;
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.canvas },
  text: { color: colors.inkMuted, fontFamily: type.mono, fontSize: 13 },
});

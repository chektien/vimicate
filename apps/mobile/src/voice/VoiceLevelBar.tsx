import { useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme/tokens';

export type VoiceLevelSource = { subscribe: (listener: () => void) => () => void; get: () => number };

/**
 * A thin bar along the bottom of the hang-up button whose width follows the
 * microphone level, so it is visible that the call is hearing you. Flat means
 * the level is below the display threshold, not proof of digital silence. Only this component follows the level, so the composer never
 * re-renders for it.
 */
export function VoiceLevelBar({ level }: { level: VoiceLevelSource }) {
  const value = useSyncExternalStore(level.subscribe, level.get);
  return (
    <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={styles.track}>
      <View testID="voice-level-bar" style={[styles.bar, { width: `${Math.round(Math.max(0, Math.min(1, value)) * 72)}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { position: 'absolute', left: 0, right: 0, bottom: 3, height: 2, alignItems: 'center' },
  bar: { height: 2, borderRadius: 1, backgroundColor: colors.canvas, opacity: 0.85 },
});

import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * Gestures need no root view in a browser. Leaving it out keeps
 * react-native-gesture-handler and Reanimated out of the first download; they
 * arrive with the map (see `src/navigation/screens.web.tsx`).
 */
export function GestureRoot({ children }: { children: ReactNode }) {
  return <View style={styles.root}>{children}</View>;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

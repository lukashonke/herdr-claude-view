import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";

import { useMachines } from "@/state/machines";
import { useColors } from "@/theme/appearance";
import { WIDE_BREAKPOINT } from "@/theme/tokens";

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * A full-screen route (Settings, Pair) as a centered panel over the dimmed app on wide screens,
 * where a phone-shaped form would stretch across the whole window. The route must be presented
 * as a transparent modal there (see the root layout). On narrow screens, and when there is
 * nothing to return to (the first pairing), the route stays full screen.
 */
export function WidePanel({ children }: { children: ReactNode }) {
  const frame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  // With a computer paired, the app is behind this route; with none (the first pairing) there is
  // nothing to show around it. Decided on open, so pairing doesn't reshape the route under the person.
  const [canClose] = useState(() => useMachines.getState().active !== null);
  if (frame.width < WIDE_BREAKPOINT || !canClose) return children;
  const height = Math.min(820, frame.height - insets.top - insets.bottom - 48);
  return (
    <View style={styles.fill}>
      <Pressable accessibilityLabel="Close" style={[StyleSheet.absoluteFill, { backgroundColor: colors.backdrop }]} onPress={() => router.back()} />
      <View
        style={[
          styles.panel,
          { width: Math.min(600, frame.width - 48), height, backgroundColor: colors.screen, borderColor: colors.border },
        ]}
      >
        {/* The panel sits clear of the system bars: its screen must not pad for them again. */}
        <SafeAreaInsetsContext.Provider value={NO_INSETS}>{children}</SafeAreaInsetsContext.Provider>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: "center", justifyContent: "center" },
  panel: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
});

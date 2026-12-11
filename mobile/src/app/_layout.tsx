import "../../global.css";

import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { useWindowDimensions } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { demoHoldsFile } from "@/client/demo/demo";
import { useUpdateLifecycle } from "@/features/update/runtime";
import { startPictureCleanup } from "@/lib/pictureIo";
import { getConnection, useConnectionLifecycle } from "@/state/connect";
import { loadMachines, useMachines } from "@/state/machines";
import { useSettings } from "@/state/settings";
import { useApplyAppearance, useAppearance, useColors } from "@/theme/appearance";
import { WIDE_BREAKPOINT } from "@/theme/tokens";

SplashScreen.preventAutoHideAsync().catch(() => {});

function useSettingsHydrated() {
  const [hydrated, setHydrated] = useState(useSettings.persist.hasHydrated());
  useEffect(() => useSettings.persist.onFinishHydration(() => setHydrated(true)), []);
  return hydrated;
}

export default function RootLayout() {
  const hydrated = useSettingsHydrated();
  const machinesLoaded = useMachines((s) => s.loaded);
  useEffect(() => {
    loadMachines().catch(() => useMachines.setState({ loaded: true }));
  }, []);
  useApplyAppearance();
  useConnectionLifecycle();
  useUpdateLifecycle();
  useEffect(() => startPictureCleanup((uri) => demoHoldsFile(getConnection(), uri)), []);

  const ready = hydrated && machinesLoaded;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  const appearance = useAppearance();
  const colors = useColors();
  // Wide: Pair and Settings float as a centered panel over the app (WidePanel draws it).
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const panel = wide ? ({ presentation: "transparentModal", animation: "fade", contentStyle: { backgroundColor: "transparent" } } as const) : {};
  const navTheme = useMemo(() => {
    const base = appearance === "dark" ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, background: colors.screen, card: colors.screen, text: colors.fg, border: colors.border, primary: colors.accent },
    };
  }, [appearance, colors]);

  // The splash stays up until settings and machines are read, so the first frame has the right
  // theme and the right first screen.
  if (!ready) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.screen }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <ThemeProvider value={navTheme}>
            <StatusBar style={appearance === "dark" ? "light" : "dark"} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen } }}>
              <Stack.Screen name="(main)" />
              <Stack.Screen name="pair" options={panel} />
              <Stack.Screen name="settings" options={panel} />
              <Stack.Screen name="picture" options={{ presentation: "transparentModal", animation: "fade", contentStyle: { backgroundColor: "transparent" } }} />
            </Stack>
          </ThemeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

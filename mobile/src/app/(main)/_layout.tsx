import { Redirect, Stack } from "expo-router";
import { View } from "react-native";

import { InboxPane } from "@/features/inbox/InboxScreen";
import { useMachines } from "@/state/machines";
import { useColors } from "@/theme/appearance";
import { LIST_PANE_WIDTH } from "@/theme/tokens";
import { useIsWide } from "@/ui";

// A chat opened straight from a link or a notification has the inbox under it, so back returns
// there instead of leaving the app.
export const unstable_settings = { anchor: "index" };

/**
 * Inbox, chat and screen. Narrow: one stack. Wide (>= 700 dp): the inbox list stays on the left
 * and the stack fills the right pane. The stack keeps its place in the tree in both layouts, so
 * folding or unfolding the phone never resets navigation.
 */
export default function MainLayout() {
  const active = useMachines((s) => s.active);
  const wide = useIsWide();
  const colors = useColors();
  if (!active) return <Redirect href="/pair" />;
  return (
    <View className="flex-1 flex-row bg-screen">
      {wide && (
        <View style={{ width: LIST_PANE_WIDTH }} className="border-r border-border">
          <InboxPane />
        </View>
      )}
      <View className="flex-1">
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen }, animation: wide ? "fade" : "default" }}>
          {/* One chat and one screen per terminal: opening one that is already in the stack (a
              deep link, a notification) returns to it instead of pushing a copy. */}
          <Stack.Screen name="t/[terminal]/index" dangerouslySingular={terminalId} />
          <Stack.Screen name="t/[terminal]/screen" dangerouslySingular={terminalId} />
        </Stack>
      </View>
    </View>
  );
}

const terminalId = (_name: string, params: Record<string, unknown>) =>
  typeof params.terminal === "string" ? params.terminal : undefined;

import { Redirect, Stack } from "expo-router";
import { View } from "react-native";

import { InboxPane } from "@/features/inbox/InboxScreen";
import { useMachines } from "@/state/machines";
import { useColors } from "@/theme/appearance";
import { LIST_PANE_WIDTH } from "@/theme/tokens";
import { useIsWide } from "@/ui";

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
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen }, animation: wide ? "fade" : "default" }} />
      </View>
    </View>
  );
}

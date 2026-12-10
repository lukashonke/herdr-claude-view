// The Settings button in the list's header. While a newer build waits on the computer it wears a
// small accent dot: the only sign of an update outside Settings, and it never asks for anything.
import { router } from "expo-router";
import { View } from "react-native";

import { routes } from "@/navigation";
import { IconButton, Icons } from "@/ui";
import { wantsAttention } from "./model";
import { useUpdate } from "./runtime";

export function SettingsButton() {
  const dot = useUpdate((s) => wantsAttention(s.state));
  return (
    <View>
      <IconButton icon={Icons.Settings} label={dot ? "Settings, an update is available" : "Settings"} onPress={() => router.push(routes.settings)} />
      {dot && <View pointerEvents="none" className="absolute right-2 top-2 size-2.5 rounded-full border-2 border-screen bg-accent" />}
    </View>
  );
}

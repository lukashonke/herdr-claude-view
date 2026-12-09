// Default / Personal under the header, with each workspace's agent count. An amber dot marks a
// workspace that isn't shown while an agent there needs you. With "Both" shown, neither is
// selected and a tap picks one.
import { Pressable, View } from "react-native";

import type { Workspace } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { Text } from "@/ui";
import type { WorkspaceCount } from "./model";
import { WORKSPACE_LABEL, type WorkspaceChoice } from "./spaces";

export function WorkspaceSwitch({ shown, counts, onPick }: { shown: WorkspaceChoice; counts: Record<Workspace, WorkspaceCount>; onPick: (w: Workspace) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Workspace" className="mx-4 mb-2.5 mt-1.5 flex-row rounded-xl bg-surface-2 p-1">
      {(["default", "personal"] as const).map((w) => {
        const on = shown === w;
        const c = counts[w];
        const alert = shown !== "both" && !on && c.needs > 0;
        return (
          <Pressable
            key={w}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${WORKSPACE_LABEL[w]}, ${c.agents} ${c.agents === 1 ? "agent" : "agents"}${alert ? `, ${c.needs} ${c.needs === 1 ? "needs" : "need"} you` : ""}`}
            onPress={() => {
              if (on) return;
              haptic("select");
              onPick(w);
            }}
            className={on ? "min-h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-[9px] bg-control px-2 py-1" : "min-h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-[9px] px-2 py-1 active:opacity-70"}
          >
            <Text variant="body" weight={on ? "semibold" : "medium"} tone={on ? "default" : "muted"} numberOfLines={1} className="shrink">
              {WORKSPACE_LABEL[w]}
            </Text>
            <Text variant="label" weight="medium" tone={on ? "muted" : "subtle"} className="tabular-nums">
              {c.agents}
            </Text>
            {alert && <View className="size-[7px] rounded-full bg-blocked" />}
          </Pressable>
        );
      })}
    </View>
  );
}

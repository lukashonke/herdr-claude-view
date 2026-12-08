// Haptic feedback, off when the person turned it off in Settings. One vocabulary for the app:
//   tap      a light tick for presses that change something small (chip, toggle, copy)
//   select   moving a selection (segmented control, swipe threshold reached)
//   success  something finished (paired, message sent, answer accepted)
//   warning  a destructive confirm is about to show, or the gate refused
//   error    a request failed
import * as Haptics from "expo-haptics";

import { useSettings } from "@/state/settings";

export type HapticKind = "tap" | "select" | "success" | "warning" | "error";

export function haptic(kind: HapticKind) {
  if (!useSettings.getState().haptics) return;
  const run = () => {
    switch (kind) {
      case "tap":
        return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      case "select":
        return Haptics.selectionAsync();
      case "success":
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      case "warning":
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      case "error":
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };
  run().catch(() => {});
}

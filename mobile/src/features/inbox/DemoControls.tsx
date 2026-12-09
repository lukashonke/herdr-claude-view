// Hidden demo controls (long-press the Demo badge in the inbox header): stage the inbox's states
// for screenshots and reviews without a real computer.
import { View } from "react-native";

import type { DemoConnection, DemoScenario } from "@/client/demo/demo";
import { connectTo, getConnection } from "@/state/connect";
import { resetLiveData } from "@/state/stores";
import { Icon, Icons, ListRow, Sheet, type IconComponent } from "@/ui";

const ITEMS: { scenario: DemoScenario | "restore"; title: string; subtitle: string; icon: IconComponent }[] = [
  { scenario: "offline", title: "Lose the connection", subtitle: "Comes back in 12 s, or pull to refresh", icon: Icons.WifiOff },
  { scenario: "denied", title: "Pairing no longer valid", subtitle: "As after pair --rotate on the computer", icon: Icons.AlertCircle },
  { scenario: "slow-start", title: "Slow start", subtitle: "Skeleton rows for 6 s", icon: Icons.Loader },
  { scenario: "empty", title: "No agents", subtitle: "The empty inbox", icon: Icons.Inbox },
  { scenario: "crowd", title: "200 more agents", subtitle: "Check that scrolling stays smooth", icon: Icons.Plus },
  { scenario: "switch-workspace", title: "Switch the Mac's workspace", subtitle: "Default ↔ Personal, as on the desktop", icon: Icons.ArrowLeftRight },
  { scenario: "no-sidebar", title: "No sidebar from the Mac", subtitle: "As from an older bridge: spaces by name", icon: Icons.EyeOff },
  { scenario: "restore", title: "Start over", subtitle: "The demo as it was", icon: Icons.RefreshCw },
];

export function DemoControls({ open, onClose }: { open: boolean; onClose: () => void }) {
  const run = (scenario: DemoScenario | "restore") => {
    onClose();
    const c = getConnection();
    if (scenario === "restore" || !c || c.kind !== "demo") {
      connectTo({ kind: "demo" });
      return;
    }
    if (scenario === "slow-start") resetLiveData();
    (c as DemoConnection).simulate(scenario);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Demo controls">
      <View className="-mx-5 pb-1">
        {ITEMS.map((it) => (
          <ListRow key={it.scenario} title={it.title} subtitle={it.subtitle} leading={<Icon icon={it.icon} tone="fg-muted" />} className="px-5" onPress={() => run(it.scenario)} />
        ))}
      </View>
    </Sheet>
  );
}

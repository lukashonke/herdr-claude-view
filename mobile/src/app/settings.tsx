import { SettingsScreen } from "@/features/settings/SettingsScreen";
import { WidePanel } from "@/ui/WidePanel";

export default function SettingsScreenRoute() {
  return (
    <WidePanel>
      <SettingsScreen />
    </WidePanel>
  );
}

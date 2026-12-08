import { Switch as RNSwitch } from "react-native";

import { haptic } from "@/lib/haptics";
import { useColors } from "@/theme/appearance";

export function Switch({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  const colors = useColors();
  return (
    <RNSwitch
      accessibilityLabel={label}
      value={value}
      onValueChange={(v) => {
        haptic("select");
        onChange(v);
      }}
      trackColor={{ false: colors["surface-3"], true: colors.accent }}
      thumbColor={colors.thumb}
      ios_backgroundColor={colors["surface-3"]}
    />
  );
}

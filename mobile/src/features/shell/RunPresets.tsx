// The programs most often started in a new terminal, one tap each: a preset fills the Run line,
// and tapping the chosen one again empties it.
import { View } from "react-native";

import { Chip } from "@/ui";
import { RUN_PRESETS } from "./newTerminal";

export function RunPresets({ value, onPick, disabled = false }: { value: string; onPick: (line: string) => void; disabled?: boolean }) {
  const now = value.trim();
  return (
    <View className={disabled ? "flex-row flex-wrap gap-2 opacity-50" : "flex-row flex-wrap gap-2"} accessibilityLabel="Run presets">
      {RUN_PRESETS.map((p) => (
        <Chip key={p} label={p} selected={now === p} onPress={disabled ? undefined : () => onPick(now === p ? "" : p)} />
      ))}
    </View>
  );
}

import { Pressable, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";
import type { IconComponent } from "./icons";
import { Text } from "./Text";

/** A small rounded label; pressable when given onPress (filters, quick replies). */
export function Chip({ label, selected, icon, onPress, className }: { label: string; selected?: boolean; icon?: IconComponent; onPress?: () => void; className?: string }) {
  const body = (
    <View className={cn("min-h-8 flex-row items-center gap-1.5 rounded-full px-3", selected ? "bg-accent" : "bg-surface-2", className)}>
      {icon && <Icon icon={icon} size={14} tone={selected ? "accent-fg" : "fg-muted"} />}
      <Text variant="label" weight="medium" tone={selected ? "on-accent" : "muted"} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!selected }}
      hitSlop={6}
      onPress={() => {
        haptic("select");
        onPress();
      }}
      className="active:opacity-75"
    >
      {body}
    </Pressable>
  );
}

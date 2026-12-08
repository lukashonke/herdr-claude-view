import { Pressable, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { Text } from "./Text";

/** A row of mutually exclusive options (theme, text size). Equal widths, 40 dp tall. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  accessibilityLabel: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} className="h-10 flex-row rounded-full bg-surface-2 p-1">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            onPress={() => {
              if (on) return;
              haptic("select");
              onChange(o.value);
            }}
            className={cn("flex-1 items-center justify-center rounded-full", on ? "bg-control shadow-sm" : "active:opacity-70")}
          >
            <Text variant="label" weight="medium" tone={on ? "default" : "muted"} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

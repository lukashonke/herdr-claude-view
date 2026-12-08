import { Pressable } from "react-native";

import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { Icon, type IconTone } from "./Icon";
import type { IconComponent } from "./icons";

export interface IconButtonProps {
  icon: IconComponent;
  /** Required: there is no visible text. */
  label: string;
  onPress: () => void;
  variant?: "plain" | "filled" | "accent";
  tone?: IconTone;
  size?: number;
  disabled?: boolean;
  className?: string;
}

/** A 44 dp round touch target around an icon. */
export function IconButton({ icon, label, onPress, variant = "plain", tone, size = 20, disabled, className }: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={() => {
        haptic("tap");
        onPress();
      }}
      className={cn(
        "size-11 items-center justify-center rounded-full",
        variant === "plain" && "active:bg-surface-2",
        variant === "filled" && "bg-surface-2 active:bg-surface-3",
        variant === "accent" && "bg-accent active:opacity-80",
        disabled && "opacity-40",
        className,
      )}
    >
      <Icon icon={icon} size={size} tone={tone ?? (variant === "accent" ? "accent-fg" : "fg")} />
    </Pressable>
  );
}

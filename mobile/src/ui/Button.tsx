import { ActivityIndicator, Pressable, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { useColors } from "@/theme/appearance";
import { Icon, type IconTone } from "./Icon";
import type { IconComponent } from "./icons";
import { Text, type TextTone } from "./Text";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "contrast";

const STYLE: Record<ButtonVariant, { box: string; text: TextTone; icon: IconTone }> = {
  primary: { box: "bg-accent", text: "on-accent", icon: "accent-fg" },
  secondary: { box: "bg-surface-2", text: "default", icon: "fg" },
  ghost: { box: "bg-transparent", text: "accent", icon: "accent-text" },
  danger: { box: "bg-error-soft", text: "error", icon: "error-text" },
  contrast: { box: "bg-fg", text: "inverse", icon: "fg-inverse" },
};

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** `md` is 48 dp tall, `sm` 36 dp (its touch area still reaches 44 dp). */
  size?: "md" | "sm";
  icon?: IconComponent;
  loading?: boolean;
  disabled?: boolean;
  /** Stretch to the container's width. */
  block?: boolean;
  accessibilityHint?: string;
  className?: string;
}

export function Button({ label, onPress, variant = "secondary", size = "md", icon, loading, disabled, block, accessibilityHint, className }: ButtonProps) {
  const s = STYLE[variant];
  const colors = useColors();
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      hitSlop={size === "sm" ? 4 : 0}
      onPress={() => {
        haptic("tap");
        onPress();
      }}
      className={cn(
        "flex-row items-center justify-center gap-2 rounded-full active:opacity-75",
        size === "md" ? "min-h-12 px-5" : "min-h-9 px-4",
        block ? "self-stretch" : "self-start",
        s.box,
        off && "opacity-50",
        className,
      )}
    >
      {/* Spinner and icon share one slot, so the label never moves. */}
      {(icon || loading) && (
        <View className="size-[18px] items-center justify-center">
          {loading ? <ActivityIndicator size="small" color={colors[s.icon]} /> : icon && <Icon icon={icon} size={18} tone={s.icon} />}
        </View>
      )}
      <Text variant={size === "md" ? "body" : "label"} weight="medium" tone={s.text} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

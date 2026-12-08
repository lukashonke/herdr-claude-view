import { View } from "react-native";

import { cn } from "@/lib/cn";
import { Button } from "./Button";
import { Icon, type IconTone } from "./Icon";
import { Icons, type IconComponent } from "./icons";
import { Text, type TextTone } from "./Text";

export type BannerTone = "info" | "warning" | "error" | "success" | "neutral";

const TONES: Record<BannerTone, { box: string; icon: IconComponent; iconTone: IconTone; text: TextTone }> = {
  info: { box: "bg-accent-soft", icon: Icons.Info, iconTone: "accent-text", text: "accent" },
  warning: { box: "bg-blocked-soft", icon: Icons.AlertTriangle, iconTone: "blocked-text", text: "blocked" },
  error: { box: "bg-error-soft", icon: Icons.AlertCircle, iconTone: "error-text", text: "error" },
  success: { box: "bg-done-soft", icon: Icons.CheckCircle, iconTone: "done-text", text: "done" },
  neutral: { box: "bg-surface-2", icon: Icons.Info, iconTone: "fg-muted", text: "default" },
};

/** An inline message across the content width: connection lost, a refused send, a hint. */
export function Banner({
  tone = "info",
  title,
  message,
  icon,
  action,
  className,
}: {
  tone?: BannerTone;
  title: string;
  message?: string | null;
  icon?: IconComponent;
  action?: { label: string; onPress: () => void; loading?: boolean };
  className?: string;
}) {
  const t = TONES[tone];
  return (
    <View accessibilityRole="alert" className={cn("flex-row items-center gap-3 rounded-lg px-3.5 py-3", t.box, className)}>
      <Icon icon={icon ?? t.icon} size={18} tone={t.iconTone} />
      <View className="min-w-0 flex-1">
        <Text variant="label" weight="medium" tone={t.text}>
          {title}
        </Text>
        {!!message && (
          <Text variant="label" tone={tone === "neutral" ? "muted" : t.text} className="opacity-90">
            {message}
          </Text>
        )}
      </View>
      {action && <Button label={action.label} onPress={action.onPress} loading={action.loading} size="sm" variant="secondary" />}
    </View>
  );
}

import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { Icon } from "./Icon";
import { Icons } from "./icons";
import { Text } from "./Text";

export interface ListRowProps {
  title: string;
  subtitle?: string | null;
  /** An icon, avatar or dot, in a fixed 28 dp column so titles line up. */
  leading?: ReactNode;
  /** Short text or a node on the right. */
  trailing?: ReactNode;
  /** Show a chevron (the row opens something). */
  chevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  destructive?: boolean;
  /** Lines of subtitle to show; titles are always one line. */
  subtitleLines?: number;
  accessibilityLabel?: string;
  className?: string;
}

/** The standard row: 56 dp tall with a subtitle, 48 dp without. */
export function ListRow({ title, subtitle, leading, trailing, chevron, onPress, onLongPress, selected, destructive, subtitleLines = 1, accessibilityLabel, className }: ListRowProps) {
  const body = (
    <>
      {leading !== undefined && <View className="w-7 items-center justify-center">{leading}</View>}
      <View className="min-w-0 flex-1 justify-center">
        <Text weight="medium" tone={destructive ? "error" : "default"} numberOfLines={1}>
          {title}
        </Text>
        {!!subtitle && (
          <Text variant="label" tone="muted" numberOfLines={subtitleLines}>
            {subtitle}
          </Text>
        )}
      </View>
      {typeof trailing === "string" ? (
        <Text variant="label" tone="muted" numberOfLines={1}>
          {trailing}
        </Text>
      ) : (
        trailing
      )}
      {chevron && <Icon icon={Icons.ChevronRight} size={18} tone="fg-subtle" />}
    </>
  );
  const box = cn("flex-row items-center gap-3 px-4", subtitle ? "min-h-14 py-2" : "min-h-12 py-1.5", selected && "bg-accent-soft", className);
  if (!onPress && !onLongPress) return <View className={box}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ selected: !!selected }}
      onPress={
        onPress &&
        (() => {
          haptic("tap");
          onPress();
        })
      }
      onLongPress={onLongPress}
      className={cn(box, !selected && "active:bg-surface-2")}
    >
      {body}
    </Pressable>
  );
}

/** A titled group of rows on a card, with hairlines between rows (inset past the leading column). */
export function ListSection({ title, footer, children, className }: { title?: string; footer?: string; children: ReactNode; className?: string }) {
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View className={cn("gap-2", className)}>
      {!!title && (
        <Text variant="label" weight="medium" tone="muted" className="px-4">
          {title}
        </Text>
      )}
      <View className="overflow-hidden rounded-lg border border-border bg-surface">
        {rows.map((row, i) => (
          <Fragment key={row.key ?? i}>
            {i > 0 && <View className="ml-4 h-px bg-separator" />}
            {row}
          </Fragment>
        ))}
      </View>
      {!!footer && (
        <Text variant="caption" tone="subtle" className="px-4">
          {footer}
        </Text>
      )}
    </View>
  );
}

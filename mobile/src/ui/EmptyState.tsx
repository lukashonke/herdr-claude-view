import { View } from "react-native";

import { cn } from "@/lib/cn";
import { Button } from "./Button";
import { Icon } from "./Icon";
import type { IconComponent } from "./icons";
import { Text } from "./Text";

/** Centered icon, title, one line of help and an optional action: empty lists, nothing selected. */
export function EmptyState({ icon, title, message, action, className }: { icon: IconComponent; title: string; message?: string; action?: { label: string; onPress: () => void }; className?: string }) {
  return (
    <View className={cn("flex-1 items-center justify-center gap-3 px-8", className)}>
      <View className="mb-1 size-14 items-center justify-center rounded-full bg-surface-2">
        <Icon icon={icon} size={24} tone="fg-muted" />
      </View>
      <Text variant="headline" className="text-center">
        {title}
      </Text>
      {!!message && (
        <Text tone="muted" className="max-w-80 text-center">
          {message}
        </Text>
      )}
      {action && <Button label={action.label} onPress={action.onPress} className="mt-2 self-center" />}
    </View>
  );
}

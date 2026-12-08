import { View, type ViewProps } from "react-native";

import { cn } from "@/lib/cn";

/** A raised surface with a hairline border. `inset` removes the padding (for lists inside). */
export function Card({ className, inset, ...props }: ViewProps & { className?: string; inset?: boolean }) {
  return <View {...props} className={cn("overflow-hidden rounded-lg border border-border bg-surface", !inset && "p-4", className)} />;
}

import { useColors } from "@/theme/appearance";
import type { Palette } from "@/theme/tokens";
import type { IconComponent } from "./icons";

export type IconTone = keyof Palette;

/** A Lucide icon in a palette color. Sizes: 16 inline, 18 in buttons/rows, 20-22 in app bars. */
export function Icon({ icon: C, size = 18, tone = "fg", strokeWidth = 1.9 }: { icon: IconComponent; size?: number; tone?: IconTone; strokeWidth?: number }) {
  const colors = useColors();
  return <C size={size} color={colors[tone]} strokeWidth={strokeWidth} />;
}

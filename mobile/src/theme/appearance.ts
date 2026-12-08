// Runtime side of the theme: applies the Settings (theme mode, text size) to Uniwind, and gives
// components the raw token values for places a className can't reach (icon colors, the status
// bar, Reanimated styles).
import { useEffect, useMemo } from "react";
import { Uniwind, useUniwind } from "uniwind";

import { useSettings } from "@/state/settings";
import { palettes, textSizeScale, textVariables, typeScale, type Appearance, type Palette, type TextRole } from "./tokens";

/** Mount once at the root. */
export function useApplyAppearance() {
  const theme = useSettings((s) => s.theme);
  const textSize = useSettings((s) => s.textSize);
  useEffect(() => {
    Uniwind.setTheme(theme);
  }, [theme]);
  useEffect(() => {
    const vars = textVariables(textSize);
    Uniwind.updateCSSVariables("light", vars);
    Uniwind.updateCSSVariables("dark", vars);
  }, [textSize]);
}

export function useAppearance(): Appearance {
  const { theme } = useUniwind();
  return theme === "dark" ? "dark" : "light";
}

export function useColors(): Palette {
  return palettes[useAppearance()];
}

/** The type scale at the person's text size, for style props (fontSize/lineHeight). */
export function useTypeScale(): Readonly<Record<TextRole, { size: number; line: number }>> {
  const textSize = useSettings((s) => s.textSize);
  return useMemo(() => {
    const k = textSizeScale[textSize];
    const out = {} as Record<TextRole, { size: number; line: number }>;
    for (const [role, v] of Object.entries(typeScale) as [TextRole, { size: number; line: number }][])
      out[role] = { size: Math.round(v.size * k * 2) / 2, line: Math.round(v.line * k) };
    return out;
  }, [textSize]);
}

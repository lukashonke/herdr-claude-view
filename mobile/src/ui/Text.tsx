import { useSyncExternalStore } from "react";
import { Dimensions, type ScaledSize, Text as RNText, type TextProps as RNTextProps } from "react-native";

import { cn } from "@/lib/cn";
import type { TextRole } from "@/theme/tokens";

export type TextTone =
  | "default"
  | "muted"
  | "subtle"
  | "accent"
  | "inverse"
  | "on-accent"
  | "working"
  | "done"
  | "blocked"
  | "on-blocked"
  | "error"
  | "idle";

export type TextWeight = "regular" | "medium" | "semibold";

// Literal class names, so Tailwind finds them when it scans the source.
const ROLE: Record<TextRole, string> = {
  micro: "text-micro",
  caption: "text-caption",
  label: "text-label",
  body: "text-body",
  headline: "text-headline",
  title: "text-title tracking-tight",
  display: "text-display tracking-tight",
  code: "text-code",
};

const TONE: Record<TextTone, string> = {
  default: "text-fg",
  muted: "text-fg-muted",
  subtle: "text-fg-subtle",
  accent: "text-accent-text",
  inverse: "text-fg-inverse",
  "on-accent": "text-accent-fg",
  working: "text-working-text",
  done: "text-done-text",
  blocked: "text-blocked-text",
  "on-blocked": "text-blocked-fg",
  error: "text-error-text",
  idle: "text-idle-text",
};

const SANS: Record<TextWeight, string> = { regular: "font-ui", medium: "font-ui-medium", semibold: "font-ui-semibold" };
const MONO: Record<TextWeight, string> = { regular: "font-code", medium: "font-code-medium", semibold: "font-code-medium" };

export interface TextProps extends RNTextProps {
  className?: string;
  /** Type role from the scale (DESIGN.md). Default `body`. */
  variant?: TextRole;
  /** Default: semibold for headline/title/display, else regular. */
  weight?: TextWeight;
  tone?: TextTone;
  /** Monospace. Implied by variant `code`. */
  mono?: boolean;
}

/** All text in the app goes through this: it picks the bundled font for the weight. */
export function Text({ variant = "body", weight, tone = "default", mono, className, ...props }: TextProps) {
  const w = weight ?? (variant === "headline" || variant === "title" || variant === "display" ? "semibold" : "regular");
  const family = mono || variant === "code" ? MONO[w] : SANS[w];
  const scale = useDensity();
  return <RNText key={scale} maxFontSizeMultiplier={1.6} {...props} className={cn(ROLE[variant], family, TONE[tone], className)} />;
}

/**
 * The screen density, which changes when a Galaxy Z Fold folds or unfolds (420 and 400 dpi) and
 * the activity is kept (see plugins/withAndroidFoldConfigChanges.cjs). React Native measures
 * text once and keeps that measurement until the text changes; its pixel layout from the old
 * density then draws larger or smaller than the box it now gets, so lines clip or end in "…".
 * Text keyed by the density mounts again and is measured at the new one. Only a density change
 * does this, not every resize.
 */
export function useDensity(): number {
  return useSyncExternalStore(subscribeDensity, densityNow);
}
// One Dimensions listener for all text, telling them only when the density itself changed.
let density = Dimensions.get("window").scale;
const densityListeners = new Set<() => void>();
Dimensions.addEventListener("change", ({ window }: { window: ScaledSize }) => {
  if (window.scale === density) return;
  density = window.scale;
  densityListeners.forEach((l) => l());
});
const densityNow = () => density;
const subscribeDensity = (onChange: () => void) => {
  densityListeners.add(onChange);
  return () => void densityListeners.delete(onChange);
};

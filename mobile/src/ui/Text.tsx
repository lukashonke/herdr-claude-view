import { Text as RNText, type TextProps as RNTextProps } from "react-native";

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
  return <RNText maxFontSizeMultiplier={1.6} {...props} className={cn(ROLE[variant], family, TONE[tone], className)} />;
}

// The design tokens. This file is the single source of truth: `npm run gen:theme` writes
// src/theme/theme.generated.css from it (the Tailwind/Uniwind side), and code that needs a raw
// value (icon colors, the status bar, Reanimated) reads it through useColors()/useType().
// Keep it free of React Native imports: the theme generator and the unit tests run it in Node.
// See DESIGN.md for the rules behind these values.

export type Appearance = "light" | "dark";

/** Semantic colors. Every key becomes `--color-<key>`, so `bg-<key>`, `text-<key>`, `border-<key>`. */
export interface Palette {
  /** Page background. */
  screen: string;
  /** Raised surfaces: cards, sheets, the app bar on scroll. */
  surface: string;
  /** Quiet fills: chips, inputs, grouped rows, user bubbles. */
  "surface-2": string;
  /** Pressed state of surface-2, skeleton highlight. */
  "surface-3": string;
  border: string;
  "border-strong": string;
  /** Hairlines between list rows. */
  separator: string;
  /** The selected segment of a segmented control (sits on surface-2). */
  control: string;
  /** Switch thumb. */
  thumb: string;

  fg: string;
  "fg-muted": string;
  "fg-subtle": string;
  /** Text on top of `fg` (inverted buttons). */
  "fg-inverse": string;

  /** The one accent color: primary actions, links, focus, the working state. */
  accent: string;
  /** Text and icons on `accent`. */
  "accent-fg": string;
  /** Accent tint behind accent text (selected chip, info banner). */
  "accent-soft": string;
  /** Accent used as text on screen/surface (links). */
  "accent-text": string;

  // Agent states (StatusChip, unread dots, banners). `-soft` is the tinted background,
  // `-text` the readable foreground on that background.
  working: string;
  "working-soft": string;
  "working-text": string;
  done: string;
  "done-soft": string;
  "done-text": string;
  blocked: string;
  "blocked-soft": string;
  "blocked-text": string;
  /** Text on a solid `blocked` fill (the hidden list's count badge). */
  "blocked-fg": string;
  error: string;
  "error-soft": string;
  "error-text": string;
  idle: string;
  "idle-soft": string;
  "idle-text": string;

  /** Chat: user prompt bubble. */
  bubble: string;
  "bubble-fg": string;
  /** Code blocks and terminal screen. */
  "code-bg": string;
  "code-fg": string;
  "inline-code-bg": string;

  // Syntax highlighting (code blocks) and diffs, for the chat screen.
  "hl-keyword": string;
  "hl-string": string;
  "hl-number": string;
  "hl-title": string;
  "hl-attr": string;
  "hl-comment": string;
  "hl-meta": string;
  "diff-add-bg": string;
  "diff-add-fg": string;
  "diff-del-bg": string;
  "diff-del-fg": string;

  /** A space's git state in the agent list: commits ahead of and behind its upstream. */
  "git-ahead": string;
  "git-behind": string;
  /** The letter on a space's colored avatar (spaceColors). */
  "avatar-fg": string;

  /** Dimmed backdrop behind sheets and dialogs. */
  backdrop: string;

  /** Pictures: the full-screen viewer's background and its controls (dark in both themes, as
   *  photos read best on black), and the dim over a thumbnail that shows its upload state. */
  viewer: string;
  "viewer-fg": string;
  "viewer-control": string;
  scrim: string;
}

const light: Palette = {
  screen: "#FBFBFC",
  surface: "#FFFFFF",
  "surface-2": "#F2F2F4",
  "surface-3": "#E7E7EB",
  border: "#E4E4E8",
  "border-strong": "#D2D2D8",
  separator: "#ECECEF",
  control: "#FFFFFF",
  thumb: "#FFFFFF",

  fg: "#1B1B20",
  "fg-muted": "#5F5F6B",
  "fg-subtle": "#8A8A95",
  "fg-inverse": "#FBFBFC",

  accent: "#4F46E5",
  "accent-fg": "#FFFFFF",
  "accent-soft": "#EEEDFC",
  "accent-text": "#4338CA",

  working: "#4F46E5",
  "working-soft": "#EEEDFC",
  "working-text": "#4338CA",
  done: "#16A34A",
  "done-soft": "#E7F5EC",
  "done-text": "#166534",
  blocked: "#D97706",
  "blocked-soft": "#FCF1E1",
  "blocked-text": "#9A4508",
  "blocked-fg": "#1B1B20",
  error: "#DC2626",
  "error-soft": "#FCEBEB",
  "error-text": "#B91C1C",
  idle: "#9A9AA4",
  "idle-soft": "#F0F0F3",
  "idle-text": "#5F5F6B",

  bubble: "#EFEFF2",
  "bubble-fg": "#1B1B20",
  "code-bg": "#F5F5F7",
  "code-fg": "#24242A",
  "inline-code-bg": "#EDEDF0",

  "hl-keyword": "#8A3FC7",
  "hl-string": "#2B7A3D",
  "hl-number": "#B35A12",
  "hl-title": "#2862B8",
  "hl-attr": "#137A85",
  "hl-comment": "#8A929C",
  "hl-meta": "#B0306F",
  "diff-add-bg": "#E6F4EA",
  "diff-add-fg": "#1F6B33",
  "diff-del-bg": "#FBEAEA",
  "diff-del-fg": "#9B2C2C",

  "git-ahead": "#15803D",
  "git-behind": "#BE185D",
  "avatar-fg": "#FFFFFF",

  backdrop: "rgba(10, 10, 14, 0.32)",

  viewer: "#000000",
  "viewer-fg": "#FFFFFF",
  "viewer-control": "rgba(255, 255, 255, 0.16)",
  scrim: "rgba(0, 0, 0, 0.48)",
};

const dark: Palette = {
  screen: "#0B0B0D",
  surface: "#141417",
  "surface-2": "#1B1B1F",
  "surface-3": "#25252A",
  border: "#222227",
  "border-strong": "#303037",
  separator: "#1C1C21",
  control: "#2E2E35",
  thumb: "#E6E6EA",

  fg: "#EDEDF0",
  "fg-muted": "#9B9BA6",
  "fg-subtle": "#6C6C77",
  "fg-inverse": "#0B0B0D",

  accent: "#6366F1",
  "accent-fg": "#FFFFFF",
  "accent-soft": "#1C1C3A",
  "accent-text": "#A5A8FB",

  working: "#818CF8",
  "working-soft": "#1C1C3A",
  "working-text": "#A5A8FB",
  done: "#4ADE80",
  "done-soft": "#122619",
  "done-text": "#86E0A6",
  blocked: "#FBBF24",
  "blocked-soft": "#2A2010",
  "blocked-text": "#FCD27A",
  "blocked-fg": "#0B0B0D",
  error: "#F87171",
  "error-soft": "#2C1515",
  "error-text": "#F9A3A3",
  idle: "#6C6C77",
  "idle-soft": "#1B1B1F",
  "idle-text": "#9B9BA6",

  bubble: "#1E1E23",
  "bubble-fg": "#EDEDF0",
  "code-bg": "#111114",
  "code-fg": "#E2E2E7",
  "inline-code-bg": "#202026",

  "hl-keyword": "#C99CF0",
  "hl-string": "#A5D6A7",
  "hl-number": "#F2B880",
  "hl-title": "#82B7F5",
  "hl-attr": "#7FD0D8",
  "hl-comment": "#75808C",
  "hl-meta": "#E8A8C8",
  "diff-add-bg": "#11261A",
  "diff-add-fg": "#A8DCB6",
  "diff-del-bg": "#2C1517",
  "diff-del-fg": "#EEB0B0",

  "git-ahead": "#4ADE80",
  "git-behind": "#F28FB5",
  "avatar-fg": "#FFFFFF",

  backdrop: "rgba(0, 0, 0, 0.56)",

  viewer: "#000000",
  "viewer-fg": "#FFFFFF",
  "viewer-control": "rgba(255, 255, 255, 0.16)",
  scrim: "rgba(0, 0, 0, 0.56)",
};

export const palettes: Readonly<Record<Appearance, Palette>> = { light, dark };

/**
 * The six space avatar colors, the same in both themes (a space keeps its color everywhere, like
 * on the desktop). The bridge sends each space's color; the app picks from these only for a space
 * it knows by name alone. The avatar's letter is white on all six.
 */
export const spaceColors: readonly string[] = ["#22A99A", "#E3814F", "#5B8DEF", "#8B7CF6", "#3FAE6A", "#D9649A"];

// ------------------------------------------------------------------ type

/** Bundled font families (assets/fonts, embedded by the expo-font config plugin). The family
 *  name is the file name, which is also the PostScript name, so the same string works on iOS. */
export const fonts = {
  regular: "Geist-Regular",
  italic: "Geist-Italic",
  medium: "Geist-Medium",
  semibold: "Geist-SemiBold",
  mono: "GeistMono-Regular",
  monoMedium: "GeistMono-Medium",
} as const;

export type TextRole = "micro" | "caption" | "label" | "body" | "headline" | "title" | "display" | "code";

/** Type scale at text size "default". `--text-<role>` and `--text-<role>--line-height`. */
export const typeScale: Readonly<Record<TextRole, { size: number; line: number }>> = {
  micro: { size: 11, line: 14 },
  caption: { size: 12, line: 16 },
  label: { size: 13, line: 18 },
  body: { size: 15, line: 22 },
  headline: { size: 17, line: 23 },
  title: { size: 21, line: 27 },
  display: { size: 28, line: 34 },
  code: { size: 12.5, line: 18 },
};

export type TextSize = "small" | "default" | "large" | "xlarge";

export const textSizeScale: Readonly<Record<TextSize, number>> = {
  small: 0.92,
  default: 1,
  large: 1.1,
  xlarge: 1.22,
};

/** The text variables for one text size, as Uniwind.updateCSSVariables takes them. */
export function textVariables(size: TextSize): Record<string, number> {
  const k = textSizeScale[size];
  const vars: Record<string, number> = {};
  for (const [role, { size: s, line }] of Object.entries(typeScale)) {
    vars[`--text-${role}`] = Math.round(s * k * 2) / 2;
    vars[`--text-${role}--line-height`] = Math.round(line * k);
  }
  return vars;
}

// ------------------------------------------------------------------ shape and motion

/** Corner radii, `rounded-<key>`. */
export const radii = { xs: 4, sm: 6, md: 10, lg: 14, xl: 20 } as const;

/** Durations in ms. Nothing in the app animates longer than `slow`. */
export const motion = { fast: 120, base: 200, slow: 320 } as const;

/** Minimum touch target, dp. */
export const TOUCH = 44;

/** Width at which the inbox and the chat sit side by side (unfolded Fold, tablets). */
export const WIDE_BREAKPOINT = 700;
/** Width of the inbox pane in the wide layout. */
export const LIST_PANE_WIDTH = 380;

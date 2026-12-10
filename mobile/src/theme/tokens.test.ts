import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { themeCss } from "./css";
import { palettes, textVariables, type Appearance, type Palette } from "./tokens";

describe("theme.generated.css", () => {
  it("is up to date with tokens.ts (run `npm run gen:theme`)", () => {
    const onDisk = readFileSync(new URL("./theme.generated.css", import.meta.url), "utf8");
    expect(onDisk).toBe(themeCss());
  });
});

describe("text sizes", () => {
  it("scale every role and keep line height above font size", () => {
    for (const size of ["small", "default", "large", "xlarge"] as const) {
      const v = textVariables(size);
      expect(v["--text-body"]).toBeGreaterThan(10);
      for (const [k, px] of Object.entries(v)) {
        if (k.endsWith("--line-height")) expect(px).toBeGreaterThan(v[k.replace("--line-height", "")]!);
      }
    }
  });
});

// WCAG relative luminance contrast, for solid #RRGGBB colors.
function lum(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
};

describe("contrast", () => {
  const pairs: [keyof Palette, keyof Palette, number][] = [
    ["fg", "screen", 7],
    ["fg", "surface", 7],
    ["fg-muted", "screen", 4.5],
    ["fg-muted", "surface-2", 4],
    ["fg-subtle", "screen", 3],
    ["accent-text", "screen", 4.5],
    ["accent-fg", "accent", 4.4],
    ["working-text", "working-soft", 4.5],
    ["done-text", "done-soft", 4.5],
    ["blocked-text", "blocked-soft", 4.5],
    ["blocked-fg", "blocked", 4.5],
    ["error-text", "error-soft", 4.5],
    ["idle-text", "idle-soft", 4.5],
    ["bubble-fg", "bubble", 7],
    ["code-fg", "code-bg", 7],
    ["git-ahead", "screen", 4.5],
    ["git-behind", "screen", 4.5],
  ];
  for (const appearance of ["light", "dark"] as Appearance[]) {
    for (const [fg, bg, min] of pairs) {
      it(`${appearance}: ${fg} on ${bg} >= ${min}`, () => {
        expect(contrast(palettes[appearance][fg], palettes[appearance][bg])).toBeGreaterThanOrEqual(min);
      });
    }
  }
});

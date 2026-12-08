// Renders the tokens as the CSS that Uniwind reads. Used by scripts/gen-theme-css.mts and a test.
import { fonts, palettes, radii, textVariables, type Appearance } from "./tokens.ts";

export function themeCss(): string {
  const out: string[] = ["/* Generated from src/theme/tokens.ts by `npm run gen:theme`. Do not edit. */", ""];
  out.push("@theme {");
  out.push(`  --font-sans: "${fonts.regular}";`);
  out.push(`  --font-mono: "${fonts.mono}";`);
  for (const [k, v] of Object.entries(textVariables("default"))) out.push(`  ${k}: ${v}px;`);
  for (const [k, v] of Object.entries(radii)) out.push(`  --radius-${k}: ${v}px;`);
  out.push("}", "");
  out.push("@layer theme {", "  :root {");
  for (const appearance of ["light", "dark"] as Appearance[]) {
    out.push(`    @variant ${appearance} {`);
    for (const [k, v] of Object.entries(palettes[appearance])) out.push(`      --color-${k}: ${v};`);
    out.push("    }");
  }
  out.push("  }", "}", "");
  return out.join("\n");
}

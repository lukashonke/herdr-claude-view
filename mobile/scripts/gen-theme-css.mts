// Writes src/theme/theme.generated.css from src/theme/tokens.ts. Run: npm run gen:theme
// A unit test (src/theme/tokens.test.ts) fails when the file is out of date.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { themeCss } from "../src/theme/css.ts";

const out = fileURLToPath(new URL("../src/theme/theme.generated.css", import.meta.url));
writeFileSync(out, themeCss());
console.log(`wrote ${out}`);

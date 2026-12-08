import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

import { typeScale } from "@/theme/tokens";

// tailwind-merge must know our custom font-size names (text-body, ...), or it takes them for
// colors and drops one of `text-body text-fg`.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: Object.keys(typeScale) } },
});

/** Join class names; later Tailwind classes win over earlier ones (`cn("p-2", big && "p-4")`). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

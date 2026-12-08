// Presentation of a dialog's detail text. Pure, so it is tested without React Native.
import type { Prompt } from "@/client/protocol";

/** Claude's plan approval arrives as a permission prompt with this title. */
export const PLAN_TITLE = "Would you like to proceed?";

export interface DetailParts {
  /** Shown in a monospace box: the command or path being asked about. */
  code: string | null;
  /** Shown as prose: the plan, the question's context, or the description after a command. */
  note: string | null;
}

/**
 * A permission prompt's detail is the command, then a blank line, then Claude's description of
 * it ("npm test -- src/checkout\n\nRun the checkout unit tests"). Only the part before the first
 * blank line is code; everything else, and every other kind of prompt, reads as prose.
 */
export function detailParts(p: Pick<Prompt, "kind" | "title" | "detail">): DetailParts {
  const detail = p.detail.trim();
  if (!detail) return { code: null, note: null };
  if (p.kind !== "permission" || p.title === PLAN_TITLE) return { code: null, note: detail };
  const gap = /\n[ \t]*\n/.exec(detail);
  if (!gap) return { code: detail, note: null };
  const note = detail.slice(gap.index + gap[0].length).trim();
  return { code: detail.slice(0, gap.index).trimEnd(), note: note || null };
}

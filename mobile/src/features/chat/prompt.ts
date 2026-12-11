// Presentation of a dialog's detail text. Pure, so it is tested without React Native.
import type { Prompt } from "@/client/protocol";

/** Claude's plan approval arrives as a permission prompt with this title. */
export const PLAN_TITLE = "Would you like to proceed?";

/** The last step of a dialog with several questions: the answers so far, and whether to send them. */
export const REVIEW_TITLE = "Review your answers";

/** A dialog that takes several answers: it has steps, or a multiple-choice list with its own
 *  row to go on. Each answer brings the same dialog back changed, not the next one. */
export const isStepwise = (p: Pick<Prompt, "steps" | "confirm">) => !!p.steps || !!p.confirm;

/** What the row under the options offers. `skip`: go on without answering this step. */
export function stepActions(p: Pick<Prompt, "steps" | "confirm" | "title">): { back: boolean; next: "Next" | "Submit" | "Skip" | null } {
  const review = p.title === REVIEW_TITLE;
  return { back: !!p.steps, next: p.confirm ?? (p.steps && !review ? "Skip" : null) };
}

export interface DetailParts {
  /** The dialog's own heading ("Bash command", "Create file", "Edit file"), shown small. */
  label: string | null;
  /** Prose: Claude's description of the command, the file's path, a plan, a question's context. */
  note: string | null;
  /** Shown in a monospace box: the command, the file's content or the diff. */
  code: string | null;
}

const NONE: DetailParts = { label: null, note: null, code: null };

/**
 * A permission dialog's detail, as the bridge reads it off Claude Code's screen, is its heading
 * and a description or path, then a blank line, then the framed body:
 * "Bash command\nRun the unit tests\n\nnpm test -- --watch=false", or
 * "Create file\nnotes.md\n\n 1 hello there". The body (everything after the first blank line,
 * indentation kept) is code; the part before it is a heading line and prose. Plans and questions
 * are prose throughout.
 */
export function detailParts(p: Pick<Prompt, "kind" | "title" | "detail">): DetailParts {
  const detail = p.detail.replace(/^\s*\n/, "").trimEnd();
  if (!detail.trim()) return NONE;
  if (p.kind !== "permission" || p.title === PLAN_TITLE) return { ...NONE, note: detail.trim() };
  const gap = /\n[ \t]*\n/.exec(detail);
  const head = (gap ? detail.slice(0, gap.index) : detail).trim();
  const body = gap ? detail.slice(gap.index + gap[0].length).replace(/^(\s*\n)+/, "") : "";
  const [first, ...rest] = head.split("\n");
  const label = rest.length ? first!.trim() : null;
  const note = (rest.length ? rest.join("\n") : head).trim();
  return { label, note: note || null, code: body.trim() ? body : null };
}

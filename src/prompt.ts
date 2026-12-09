// Reading a blocked Claude Code dialog off the terminal screen as buttons, only when it is one of
// the dialogs known here for sure: a permission request ("Do you want to proceed?"), a single
// question from AskUserQuestion, or plan approval. Anything else gives null and the phone shows the
// raw screen. The screen is plain text (no colors), so the shape is checked strictly: a numbered
// option list 1..N with exactly one "❯" cursor, the question right above it, and the dialog's own
// footer ("… · Esc to cancel") right below it.

import { createHash } from "crypto";
import type { BlockKind, Prompt, PromptOption } from "./protocol.ts";

const OPTION = /^(\s*)(❯\s+)?([1-9])\.\s+(\S.*)$/;
const RULE = /^\s*[─━▔╌]{10,}/; // any frame line
const TOP = /^[─▔]{20,}/; // the dialog's top edge: a rule from the left edge of the screen
const DASHES = /^\s*╌{10,}\s*$/; // frames around a command, a diff or a plan inside a dialog
const ASK_HEADER = /^\s*Ask(\s+·\s|\s{2,})/; // "Ask · Color", or tabs: "Ask  Fruits   Size   Submit"
/** Options that open a text field instead of answering: the phone can't type into them. */
const FREE_TEXT = /^(Type something|Tell Claude what to change|Chat about this)/i;

interface Status {
  state?: string;
  kind?: string | null;
}

interface Raw {
  n: number;
  label: string;
  more: string[]; // lines under the label: a wrapped label, or a question option's description
  selected: boolean;
}

const indent = (l: string) => l.length - l.trimStart().length;

/** The dialog on this screen as a Prompt, or null unless it is recognized for sure. Pass the
 *  terminal's herdr status to require that the agent says it is blocked, and on what, and a salt
 *  that names this one blocked state (herdr's status_ms and turn), so an option id never matches
 *  a later dialog that looks the same. */
export function parsePrompt(screen: string, status?: Status | null, salt = ""): Prompt | null {
  if (status && status.state !== "blocked") return null;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  let end = lines.length - 1;
  // Below the dialog: blank lines, and in a named session a rule that carries the name.
  while (end >= 0 && (!lines[end] || /^─{20,}/.test(lines[end]!))) end--;
  if (end < 1) return null;
  const footer = lines[end]!;
  if (!/·\s*Esc to cancel$/.test(footer)) return null;

  // The last option: at most a few lines (its own continuation, a blank, a wrapped footer) above the footer.
  let last = end - 1;
  while (last >= 0 && !OPTION.test(lines[last]!)) if (end - --last > 4) return null;
  if (last < 0) return null;
  const col = optionColumn(lines[last]!);

  // Walk up through options and their continuation lines (indented past the number).
  let first = last;
  for (let k = last - 1; k >= 0; k--) {
    const l = lines[k]!;
    if (OPTION.test(l) && optionColumn(l) === col) first = k;
    else if (!(l && indent(l) > col && !RULE.test(l))) break;
  }
  const raws: Raw[] = [];
  for (let k = first; k < end; k++) {
    const l = lines[k]!;
    const m = l.match(OPTION);
    if (m && optionColumn(l) === col) raws.push({ n: Number(m[3]), label: m[4]!.trim(), more: [], selected: !!m[2] });
    else if (l && indent(l) > col && !RULE.test(l)) raws.at(-1)?.more.push(l.trim());
    else if (k <= last) return null; // a stray line inside the list
  }
  if (raws.length < 2 || raws.some((r, i) => r.n !== i + 1) || raws.filter((r) => r.selected).length !== 1) return null;

  // The question: the lines right above the list (plan approval puts a blank line between), up to
  // a blank line, a frame or the Ask header.
  const q: string[] = [];
  let top = first - 1;
  if (top > 0 && !lines[top]) top--;
  for (; top >= 0 && q.length < 4; top--) {
    const l = lines[top]!;
    if (!l || RULE.test(l) || ASK_HEADER.test(l)) break;
    q.unshift(l.trim());
  }
  const title = q.join(" ");
  if (!title) return null;
  const above = lines.slice(0, top + 1);

  let kind: BlockKind;
  let detail: string | null;
  let wrapsLabel = true; // a continuation line is the label wrapped, not a description
  if (/Enter to select/.test(footer)) {
    // One question with single choice. Several questions (tabs) or multiple choice (checkboxes,
    // Space to toggle) need more than one key: the phone shows the screen for those.
    if (/to switch|to toggle/.test(footer) || raws.some((r) => /^[[☐☑◻◼✓✔]/.test(r.label))) return null;
    kind = "question";
    wrapsLabel = false;
    detail = body(above, (l) => !ASK_HEADER.test(l));
  } else if (/^Do you want to .+\?$/.test(title)) {
    kind = "permission";
    detail = body(above);
  } else if (title === "Would you like to proceed?" && above.some((l) => /Here is Claude's plan|Ready to code\?/.test(l))) {
    kind = "permission"; // herdr-core reports plan approval as a permission
    detail = planText(above);
  } else return null;
  // The dialog's top (or the plan's frame) scrolled off: what is being approved can't be shown, and
  // two different commands would look the same. The phone shows the raw screen instead.
  if (detail === null) return null;
  if (status?.kind && status.kind !== kind) return null;

  // The detail too: two Bash requests in a row ask the same question with the same options.
  const fp = fingerprint([salt, kind, title, detail, ...raws.map((r) => r.label)].join("\n"));
  const options: PromptOption[] = raws
    .filter((r) => !FREE_TEXT.test(r.label))
    .map((r) => {
      const label = wrapsLabel ? [r.label, ...r.more].join(" ") : r.label;
      const o: PromptOption = { id: `${r.n}.${fp}`, label, selected: r.selected };
      if (!wrapsLabel && r.more.length) o.description = r.more.join(" ");
      return o;
    });
  if (!options.length) return null;
  return { kind, title, detail, options };
}

/** The key that picks an option: its number. Claude Code's menus take a digit as the choice itself. */
export const optionKey = (id: string): string | null => id.match(/^([1-9])\./)?.[1] ?? null;

function optionColumn(l: string): number {
  const m = l.match(OPTION)!;
  return m[1]!.length + (m[2]?.length ?? 0);
}

/** What the dialog shows above its question, from its top edge: the command, the file, the diff.
 *  Null when the top edge isn't on the screen (scrolled off): then it isn't known. */
function body(above: string[], keep: (l: string) => boolean = () => true): string | null {
  let start = above.length - 1;
  while (start >= 0 && !TOP.test(above[start]!)) start--;
  if (start < 0) return null;
  return block(above.slice(start + 1).filter((l) => !DASHES.test(l) && !RULE.test(l) && keep(l)));
}

/** The plan between its two dashed frames, and the dialog's top edge above them; else null. */
function planText(above: string[]): string | null {
  const marks = above.flatMap((l, i) => (DASHES.test(l) ? [i] : []));
  if (marks.length < 2 || !above.slice(0, marks.at(-2)).some((l) => TOP.test(l))) return null;
  return block(above.slice(marks.at(-2)! + 1, marks.at(-1)!));
}

/** Lines as one text: common indentation removed, runs of blank lines folded, ends trimmed. */
function block(lines: string[]): string {
  const cut = Math.min(...lines.filter(Boolean).map(indent));
  return lines
    .map((l) => l.slice(Number.isFinite(cut) ? cut : 0))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** SHA-256, 64 bits of it in hex: ties an option id to the exact dialog and blocked state it was read from. */
function fingerprint(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 16);
}

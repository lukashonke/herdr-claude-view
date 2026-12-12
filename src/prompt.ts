// Reading a blocked Claude Code dialog off the terminal screen as buttons, only when it is one of
// the dialogs known here for sure: a permission request ("Do you want to proceed?"), questions from
// AskUserQuestion (one or several, single or multiple choice, with their free-text option), or plan
// approval. Anything else gives null and the phone shows the raw screen. The screen is plain text
// (no colors), so the shape is checked strictly: a numbered option list 1..N with at most one "❯"
// cursor, the question right above it, and the dialog's own footer ("… · esc to cancel") right
// below it.
//
// A dialog with several questions is read one step at a time, as the screen shows it: the phone
// answers the step on screen and gets the next one. Which step is the current one can't be told
// from plain text (the tab is only colored), so steps carry no "current" and moving is relative
// (back, next).
//
// Answering presses keys (answerPlan). A digit picks or toggles an option, but only while the
// cursor is on a plain option: on the free-text option digits are typed into its field, and on the
// "Next"/"Submit" row they do nothing. So the cursor is moved to a plain option first when needed.

import { createHash } from "crypto";
import type { BlockKind, Prompt, PromptOption } from "./protocol.ts";

const OPTION = /^(\s*)(❯\s+)?([1-9])\.\s+(\S.*)$/;
const RULE = /^\s*[─━▔╌]{10,}/; // any frame line
const TOP = /^[─▔]{20,}/; // the dialog's top edge: a rule from the left edge of the screen
const DASHES = /^\s*╌{10,}\s*$/; // frames around a command, a diff or a plan inside a dialog
const ASK_HEADER = /^\s*Ask(\s+·\s|\s{2,})/; // "Ask · Color", or tabs: "Ask  Fruits   Size   Submit"
const TABS = /^\s*Ask\s{2,}(\S.*)$/;
/** The row under a multiple-choice list that goes on: "Next" (more questions follow) or "Submit". */
const CONFIRM = /^\s*(❯\s+)?(Next|Submit)$/;
const CHECKBOX = /^\[( |✔|✓|x|X)\]\s+(\S.*)$/;
/** Options that open a text field instead of answering. */
const FREE_TEXT = /^(Type something|Tell Claude what to change)/i;
/** An option that leaves the dialog for a chat: nothing the phone's card can do. */
const LEAVES = /^Chat about this/i;
/** One line of typed text, as an answer may carry it. */
export const MAX_ANSWER_TEXT = 2000;

interface Status {
  state?: string;
  kind?: string | null;
}

interface Raw {
  n: number;
  label: string;
  more: string[]; // lines under the label: a wrapped label, or a question option's description
  selected: boolean;
  checked: boolean | null; // null: no checkbox
}

/** A dialog as read off the screen: what the phone gets, and what pressing keys needs to know. */
export interface Dialog {
  prompt: Prompt;
  /** The number of numbered options on the screen (the phone may get fewer). */
  count: number;
  /** Where the cursor is: an option's number, or count + 1 for the Next/Submit row. */
  cursor: number;
  /** The free-text option's number, or null. */
  input: number | null;
  /** The list has a Next/Submit row under it. */
  confirm: boolean;
  /** Names this exact screen in this blocked state: every option id ends with it. */
  fingerprint: string;
  /** The list takes no digits: an option is picked by moving the cursor to it and pressing Enter
   *  (Antigravity, src/agyprompt.ts). */
  enter?: true;
}

const indent = (l: string) => l.length - l.trimStart().length;

/** The dialog on this screen as a Prompt, or null unless it is recognized for sure. Pass the
 *  terminal's herdr status to require that the agent says it is blocked, and on what, and a salt
 *  that names this one blocked state (herdr's status_ms and turn), so an option id never matches
 *  a later dialog that looks the same. */
export function parsePrompt(screen: string, status?: Status | null, salt = ""): Prompt | null {
  return readDialog(screen, status, salt)?.prompt ?? null;
}

export function readDialog(screen: string, status?: Status | null, salt = ""): Dialog | null {
  if (status && status.state !== "blocked") return null;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  let end = lines.length - 1;
  // Below the dialog: blank lines, and a rule (in a named session it carries the name).
  while (end >= 0 && (!lines[end] || /^─{20,}/.test(lines[end]!))) end--;
  if (end < 1) return null;
  const footer = lines[end]!;
  if (!/·\s*esc to cancel$/i.test(footer)) return null;

  // The last option: at most a few lines (its own continuation, a Next row, a blank, a wrapped
  // footer) above the footer.
  let last = end - 1;
  while (last >= 0 && !OPTION.test(lines[last]!)) if (end - --last > 5) return null;
  if (last < 0) return null;
  const col = optionColumn(lines[last]!);
  // The Next/Submit row of a multiple-choice list, under the last option.
  let confirmAt = -1;
  for (let k = last + 1; k < end; k++) if (CONFIRM.test(lines[k]!)) confirmAt = k;
  const confirm = confirmAt < 0 ? null : lines[confirmAt]!.match(CONFIRM)!;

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
    if (k === confirmAt) continue;
    if (m && optionColumn(l) === col) {
      const box = m[4]!.trim().match(CHECKBOX);
      raws.push({ n: Number(m[3]), label: box ? box[2]!.trim() : m[4]!.trim(), more: [], selected: !!m[2], checked: box ? box[1] !== " " : null });
    } else if (l && indent(l) > col && !RULE.test(l)) raws.at(-1)?.more.push(l.trim());
    else if (k <= last) return null; // a stray line inside the list
  }
  const cursors = raws.filter((r) => r.selected).length + (confirm?.[1] ? 1 : 0);
  if (raws.length < 2 || raws.some((r, i) => r.n !== i + 1) || cursors !== 1) return null;
  const multi = raws.every((r) => r.checked !== null);
  // Checkboxes on some options only, or a Next row without checkboxes, is no list known here.
  if ((!multi && raws.some((r) => r.checked !== null)) || multi !== !!confirm) return null;

  // The question: the lines right above the list (plan approval and the review step put a blank
  // line between), up to a blank line, a frame or the Ask header.
  const q: string[] = [];
  let top = first - 1;
  if (top > 0 && !lines[top]) top--;
  for (; top >= 0 && q.length < 4; top--) {
    const l = lines[top]!;
    if (!l || RULE.test(l) || ASK_HEADER.test(l)) break;
    q.unshift(l.trim());
  }
  let title = q.join(" ");
  if (!title) return null;
  const above = lines.slice(0, top + 1);

  let kind: BlockKind;
  let detail: string | null;
  let wrapsLabel = true; // a continuation line is the label wrapped, not a description
  let steps: Prompt["steps"];
  let input: Raw | null = null;
  const ask = above.findLast((l) => !!l && !RULE.test(l));
  if (ask && ASK_HEADER.test(ask) && (multi || /enter to (select|submit|confirm)/i.test(footer))) {
    kind = "question";
    wrapsLabel = false;
    detail = body(above, (l) => !ASK_HEADER.test(l));
    const tabs = ask.match(TABS)?.[1];
    if (tabs) steps = tabs.split(/\s{2,}/).map((t) => ({ label: t.replace(/\s*✔$/, ""), done: /✔$/.test(t) }));
    const onOption = raws.find((r) => r.selected);
    // On the free-text option or the Next row the footer drops its hint about the steps.
    const typing = /enter to (submit|confirm)/i.test(footer);
    if (!typing && /to switch/i.test(footer) !== !!steps) return null; // the tabs and the footer disagree
    if (steps && raws[0]!.label === "Submit answers") {
      // The last step: the answers so far, one per line, and whether to send them.
      detail = detail === null ? null : q.join("\n");
      title = "Review your answers";
    } else {
      // Claude Code ends a question's list with its free-text option. Once text is typed into it
      // (multiple choice keeps it there) only its place tells it from the others.
      input = raws.findLast((r) => FREE_TEXT.test(r.label)) ?? (multi ? raws.at(-1)! : typing && onOption ? onOption : null);
    }
  } else if (/^Do you want to .+\?$/.test(title)) {
    kind = "permission";
    detail = body(above);
  } else if (title === "Would you like to proceed?" && above.some((l) => /Here is Claude's plan|Ready to code\?/.test(l))) {
    kind = "permission"; // herdr-core reports plan approval as a permission
    detail = planText(above);
    input = raws.find((r) => FREE_TEXT.test(r.label)) ?? null;
  } else return null;
  // The dialog's top (or the plan's frame) scrolled off: what is being approved can't be shown, and
  // two different commands would look the same. The phone shows the raw screen instead.
  if (detail === null) return null;
  if (status?.kind && status.kind !== kind) return null;

  // The detail too: two Bash requests in a row ask the same question with the same options. The
  // ticks and the steps done too, so every step and every toggle is a new dialog to the phone.
  const fp = fingerprint([salt, kind, title, detail, ...(steps ?? []).map((t) => `${t.label}:${t.done}`), ...raws.map((r) => `${r.checked ?? ""}${r.label}`)].join("\n"));
  const options: PromptOption[] = raws
    .filter((r) => !LEAVES.test(r.label))
    .map((r) => {
      const o: PromptOption = { id: `${r.n}.${fp}`, label: wrapsLabel && r !== input ? [r.label, ...r.more].join(" ") : r.label, selected: r.selected };
      if (!wrapsLabel && r !== input && r.more.length) o.description = r.more.join(" ");
      if (r.checked !== null) o.checked = r.checked;
      if (r === input) {
        o.input = true;
        // Text typed into it stands where its placeholder was.
        if (!FREE_TEXT.test(r.label)) {
          o.value = r.label;
          o.label = "Type something else";
        }
      }
      return o;
    });
  if (!options.length) return null;
  const prompt: Prompt = { kind, title, detail, options };
  if (steps) prompt.steps = steps;
  if (confirm) prompt.confirm = confirm[2] as "Next" | "Submit";
  return { prompt, count: raws.length, cursor: confirm?.[1] ? raws.length + 1 : raws.find((r) => r.selected)!.n, input: input?.n ?? null, confirm: !!confirm, fingerprint: fp };
}

/** What the phone asks for: an option (with the text for a free-text one), or a move between the
 *  steps of a dialog with several questions ("next" is also a multiple-choice list's Next/Submit). */
export type Answer = { option: string; text?: string } | { move: "back" | "next" };

/** A request body as an Answer, or what is wrong with it. */
export function checkAnswer(b: unknown): Answer | string {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  if (o.move === "back" || o.move === "next") return { move: o.move };
  if (typeof o.option !== "string" || !optionKey(o.option)) return "no option";
  if (o.text === undefined) return { option: o.option };
  if (typeof o.text !== "string" || o.text.length > MAX_ANSWER_TEXT || /[\u0000-\u001f\u007f]/.test(o.text)) return `text must be one line of at most ${MAX_ANSWER_TEXT} characters`;
  return { option: o.option, text: o.text.trim() };
}

/** The keys to press for an answer, in order, and the text to type after them (pasted, then
 *  Enter); or why the dialog on screen can't take it. Pure: `d` is the dialog as just read. */
export function answerPlan(d: Dialog, a: Answer): { keys: string[]; text?: string } | { refuse: string } {
  const move = (from: number, to: number) => Array<string>(Math.abs(to - from)).fill(to > from ? "down" : "up");
  if (d.enter) {
    if ("move" in a) return { refuse: "This dialog has one step" };
    if (a.text !== undefined) return { refuse: "This option takes no text" };
    const at = d.prompt.options.findIndex((x) => x.id === a.option);
    if (at < 0) return { refuse: "The dialog changed; look at it again" };
    return { keys: [...move(d.cursor, at + 1), "enter"] };
  }
  // The nearest row above the cursor where digits and the step arrows work: a plain option.
  const plain = d.cursor > d.count ? (d.input === d.count ? d.count - 1 : d.count) : d.cursor === d.input ? d.cursor - 1 : d.cursor;
  if (plain < 1) return { refuse: "The dialog on the screen can't be read; answer it from the screen" };
  if ("move" in a) {
    if (!d.prompt.steps && !d.confirm) return { refuse: "This dialog has one step" };
    if (a.move === "next" && d.confirm) return { keys: [...move(d.cursor, d.count + 1), "enter"] };
    if (!d.prompt.steps) return { refuse: "This dialog has one step" };
    return { keys: [...move(d.cursor, plain), a.move === "next" ? "right" : "left"] };
  }
  const o = d.prompt.options.find((x) => x.id === a.option);
  if (!o) return { refuse: "The dialog changed; look at it again" };
  const n = Number(optionKey(a.option));
  if (o.input) {
    if (a.text === undefined) return { refuse: "This option takes text" };
    // Emptied: a ticked free-text answer is taken back. Else the old text goes before the new.
    if (!a.text && !o.value) return { refuse: "No text to send" };
    const keys = [...move(d.cursor, n), ...(o.value ? ["ctrl+u"] : [])];
    return a.text ? { keys, text: a.text } : { keys };
  }
  if (a.text !== undefined) return { refuse: "This option takes no text" };
  return { keys: [...move(d.cursor, plain), String(n)] };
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

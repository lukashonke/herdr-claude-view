// Reading a blocked Antigravity (agy) dialog off the terminal screen as buttons. Two dialogs are
// known here for sure, both a plain option list with one ">" cursor and agy's own hint line
// ("↑/↓ Navigate · …") under it:
//   - a permission request: a header ("Command") over a rule, what is asked for, the question,
//     and numbered options;
//   - "Do you trust the contents of this project?" when agy starts in a new folder, with
//     unnumbered options.
// Anything else gives null and the phone shows the raw screen. agy's lists take ↑/↓ and Enter, so
// an answer moves the cursor to the option and confirms it (Dialog.enter).

import { createHash } from "crypto";
import type { Dialog } from "./prompt.ts";
import type { BlockKind, Prompt } from "./protocol.ts";

const HINT = /^\s*↑\/↓ Navigate · /;
const RULE = /^─{20,}$/;
const OPTION = /^(> | {2})(?:(\d)\. )?(\S.*)$/;
const TRUST = /^Do you trust .+\?$/;
/** How far above the options the dialog's header may be: a long command wraps over many lines. */
const MAX_BODY = 60;

interface Status {
  state?: string;
  kind?: string | null;
}

export function readAgyDialog(screen: string, status?: Status | null, salt = ""): Dialog | null {
  if (status && status.state !== "blocked") return null;
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  let end = lines.length - 1;
  while (end >= 0 && !lines[end]) end--;
  // Under the hint: nothing, or one line (the "esc to cancel" line, or the mode at the right edge).
  let hint = end;
  if (hint >= 0 && !HINT.test(lines[hint]!)) hint--;
  if (hint < 2 || !HINT.test(lines[hint]!)) return null;

  // The options: the lines right above the hint (one blank line between), up to a blank line.
  let last = hint - 1;
  if (!lines[last]) last--;
  let first = last;
  while (first >= 0 && lines[first]) first--;
  first++;
  if (first > last) return null;
  const raws: { n: number | null; label: string; selected: boolean }[] = [];
  for (let k = first; k <= last; k++) {
    const l = lines[k]!;
    const m = l.match(OPTION);
    // A long numbered option wraps: its next lines are indented past the number.
    if (m && !(raws.length && raws[0]!.n !== null && !m[2] && m[1] === "  " && /^\s{3,}/.test(l))) {
      raws.push({ n: m[2] ? Number(m[2]) : null, label: m[3]!.trim(), selected: m[1] === "> " });
    } else if (raws.length && raws[0]!.n !== null && /^\s{3,}\S/.test(l)) raws.at(-1)!.label += ` ${l.trim()}`;
    else if (raws.length) return null; // a stray line inside the list
    else first = k + 1; // the question, right above a numbered list
  }
  const numbered = raws.length > 0 && raws[0]!.n !== null;
  if (raws.length < 2 || raws.length > 9 || raws.filter((r) => r.selected).length !== 1) return null;
  if (raws.some((r, i) => (numbered ? r.n !== i + 1 : r.n !== null))) return null;

  let title: string;
  let detail: string;
  if (numbered) {
    // A permission request: header, rule, what is asked for, the question right above the list.
    title = (lines[first - 1] ?? "").trim();
    if (!title || !/\?$/.test(title)) return null;
    let rule = first - 2;
    while (rule >= 0 && first - rule <= MAX_BODY && !RULE.test(lines[rule]!)) rule--;
    // The header scrolled off: what is being approved can't be shown for sure.
    if (rule < 1 || first - rule > MAX_BODY || !/^\S[^·]{0,40}$/.test(lines[rule - 1]!)) return null;
    detail = block(lines.slice(rule + 1, first - 1));
    if (!detail) return null;
  } else {
    // The folder trust question: it stands above its explanation.
    let q = first - 1;
    while (q >= 0 && first - q <= 8 && !TRUST.test(lines[q]!.trim())) q--;
    if (q < 0 || first - q > 8) return null;
    title = lines[q]!.trim();
    let top = q - 1;
    while (top >= 0 && q - top <= 6 && !/^Accessing workspace:/.test(lines[top]!.trim())) top--;
    const above = top >= 0 && q - top <= 6 ? lines.slice(top, q) : [];
    detail = block([...above, ...lines.slice(q + 1, first)]);
  }
  const kind: BlockKind = status?.kind === "question" ? "question" : "permission";
  const fp = createHash("sha256").update([salt, title, detail, ...raws.map((r) => r.label)].join("\n")).digest("hex").slice(0, 16);
  const prompt: Prompt = { kind, title, detail, options: raws.map((r, i) => ({ id: `${i + 1}.${fp}`, label: r.label, selected: r.selected })) };
  return { prompt, count: raws.length, cursor: raws.findIndex((r) => r.selected) + 1, input: null, confirm: false, fingerprint: fp, enter: true };
}

/** Lines as one text: common indentation removed, runs of blank lines folded, ends trimmed. */
function block(lines: string[]): string {
  const cut = Math.min(...lines.filter(Boolean).map((l) => l.length - l.trimStart().length));
  return lines
    .map((l) => l.slice(Number.isFinite(cut) ? cut : 0))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

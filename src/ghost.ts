// Claude Code's grey suggestion in its input box ("yes, create c.txt" after a question, or
// Try "fix lint errors") is not typed text: the first key replaces it. `hc read` gives the screen
// as plain text, where it reads exactly like a draft, so sends were refused over it. Here the
// screen is read once more with its styles (`hc attach --observe`: watch only, it never types or
// resizes) and a box whose every character is drawn dim is taken for empty.
//
// Checked on Claude Code 2.1.345: the suggestion is drawn with SGR 2 (dim), typed text with the
// default style, and the suggestion comes back when the box is cleared.
import { hcEnv } from "./hc.ts";
import { boxLines } from "./input.ts";

export interface StyledLine {
  text: string;
  /** One flag per character of `text`: drawn dim. */
  dim: boolean[];
}

/** The lines of a terminal paint with each character's dim flag. Reads what a fresh attach
 *  sends: the screen top to bottom, lines ended by CR LF, styles as SGR. Other sequences are
 *  skipped; a paint that moves the cursor about is not understood and gives lines that won't
 *  match the plain screen, which the caller treats as "can't tell". */
export function styledLines(raw: string): StyledLine[] {
  const lines: StyledLine[] = [{ text: "", dim: [] }];
  let dim = false;
  for (let i = 0; i < raw.length; ) {
    const c = raw[i]!;
    if (c === "\x1b") {
      const next = raw[i + 1];
      if (next === "[") {
        let j = i + 2;
        while (j < raw.length && !/[@-~]/.test(raw[j]!)) j++;
        const final = raw[j];
        const params = raw.slice(i + 2, j);
        if (final === "m") dim = sgrDim(params, dim);
        else if (final === "J" && (params === "2" || params === "3")) lines.splice(0, lines.length, { text: "", dim: [] }); // the screen is cleared before the paint
        i = j + 1;
      } else if (next === "]" || next === "P" || next === "_" || next === "^") {
        // OSC, DCS, APC, PM: up to BEL or ST.
        let j = i + 2;
        while (j < raw.length && raw[j] !== "\x07" && !(raw[j] === "\x1b" && raw[j + 1] === "\\")) j++;
        i = raw[j] === "\x07" ? j + 1 : j + 2;
      } else i += 2;
      continue;
    }
    if (c === "\n") lines.push({ text: "", dim: [] });
    else if (c >= " ") {
      const line = lines[lines.length - 1]!;
      line.text += c === "\xa0" ? " " : c;
      line.dim.push(dim);
    }
    i++;
  }
  return lines;
}

/** Dim after an SGR: 2 turns it on; 0 (or nothing) and 22 turn it off. The colour forms 38/48/58
 *  carry their own numbers, which are not styles. */
function sgrDim(params: string, dim: boolean): boolean {
  const p = params.split(/[;:]/).map((x) => (x === "" ? 0 : Number(x)));
  for (let k = 0; k < p.length; k++) {
    const n = p[k]!;
    if (n === 38 || n === 48 || n === 58) k += p[k + 1] === 2 ? 4 : p[k + 1] === 5 ? 2 : 0;
    else if (n === 0 || n === 22) dim = false;
    else if (n === 2) dim = true;
  }
  return dim;
}

const flat = (s: string) => s.replace(/\s+/g, "");

/** Whether the input box holds only Claude's suggestion: the paint shows the same box text as the
 *  plain screen did, and every character of it is dim. False whenever that can't be said for sure. */
export function boxIsSuggestion(raw: string, draft: string): boolean {
  const lines = styledLines(raw).map((l) => ({ ...l, text: l.text.replace(/\s+$/, "") }));
  const box = boxLines(lines.map((l) => l.text));
  if (!box || !draft.trim() || flat(box.text) !== flat(draft)) return false;
  for (let i = box.first; i < box.end; i++) {
    const { text, dim } = lines[i]!;
    for (let k = i === box.first ? 1 : 0; k < text.length; k++) if (text[k] !== " " && !dim[k]) return false;
  }
  return true;
}

/** The plain screen with the input box emptied. */
export function emptyBox(screen: string): string {
  const lines = screen.split("\n");
  const box = boxLines(lines);
  if (!box) return screen;
  lines.splice(box.first, box.end - box.first, "❯ ");
  return lines.join("\n");
}

const PAINT_MS = 1500; // the longest wait for the paint
const QUIET_MS = 120; // the paint is over when nothing more comes for this long

/** What a watch-only attach paints: the screen with its styles. Null when it can't be had. */
export async function readStyled(terminal: string): Promise<string | null> {
  try {
    const chunks: Uint8Array[] = [];
    let last = 0;
    const p = Bun.spawn(["hc", "attach", "--observe", "--", terminal], {
      env: hcEnv(),
      // hc attach wants a terminal of its own; an observer's size is never applied to the program.
      terminal: {
        cols: 200,
        rows: 60,
        data(_t: unknown, d: Uint8Array) {
          chunks.push(d);
          last = Date.now();
        },
      },
    } as any);
    const start = Date.now();
    while (Date.now() - start < PAINT_MS && !(last && Date.now() - last >= QUIET_MS)) await Bun.sleep(30);
    p.kill();
    await p.exited;
    return chunks.length ? Buffer.concat(chunks).toString("utf8") : null;
  } catch {
    return null;
  }
}

const memo = new Map<string, { draft: string; suggestion: boolean; at: number }>();

/**
 * The screen as `hc read` gave it, with the input box emptied when it holds only Claude's grey
 * suggestion. Anything that isn't a string, has no box or an empty one comes back as it is, and
 * so does a box that can't be judged (it then counts as a draft, as before).
 * `memoMs`: how long an earlier look stands for the same text in the same terminal; 0 looks again.
 */
export async function withoutSuggestion<T>(terminal: string, screen: T, memoMs = 0, read: (t: string) => Promise<string | null> = readStyled): Promise<T | string> {
  if (typeof screen !== "string") return screen;
  const draft = boxLines(screen.split("\n"))?.text;
  if (!draft) {
    memo.delete(terminal);
    return screen;
  }
  const seen = memo.get(terminal);
  let suggestion: boolean;
  if (memoMs > 0 && seen && seen.draft === draft && Date.now() - seen.at < memoMs) suggestion = seen.suggestion;
  else {
    const raw = await read(terminal);
    suggestion = raw !== null && boxIsSuggestion(raw, draft);
    memo.set(terminal, { draft, suggestion, at: Date.now() });
  }
  return suggestion ? emptyBox(screen) : screen;
}

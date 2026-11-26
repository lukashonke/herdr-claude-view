// Typing the page's message into the real Claude Code terminal, only when that can't go wrong:
// never while Claude shows a dialog or menu (typed text would pick options), never on top of the
// person's unsent draft, and never when the state can't be read for sure.

export type Gate = { ok: true; working: boolean } | { ok: false; reason: string };

export const WAITING = "Claude is waiting for you in the terminal";
export const MAX_MESSAGE = 20_000;

const no = (reason: string): Gate => ({ ok: false, reason });

/**
 * Claude Code's input box on a terminal screen: the last line that starts with "❯" right below a
 * rule, up to the next rule, with no rule further down (only the status lines). A rule is a line
 * that starts with a long run of "─"; the top one can carry the session name, cut short with "…".
 * Null when there is none: a permission prompt, a question or a menu replaces the box (their "❯"
 * cursor is indented, and their frame is a rule below anything that looks like a box).
 */
export function inputBox(screen: string): { draft: string } | null {
  const lines = screen.split("\n");
  const rule = (l: string | undefined) => /^─{20,}/.test(l ?? "");
  for (let i = lines.length - 1; i > 0; i--) {
    const m = lines[i]!.match(/^❯ ?(.*)$/);
    if (!m || !rule(lines[i - 1])) continue;
    const body = [m[1]!];
    let k = i + 1;
    for (; k < lines.length && !rule(lines[k]); k++) body.push(lines[k]!);
    if (k === lines.length || lines.slice(k + 1).some(rule)) return null; // not the bottom-most box
    const draft = body.join("\n").trim();
    // The empty box shows a suggestion such as: Try "fix lint errors". Plain text can't tell it from typing.
    return { draft: /^Try ".*"$/.test(draft) ? "" : draft };
  }
  return null;
}

/** Runs hc without this process's own terminal identity, so a send arrives as the person's text
 *  (from a terminal, hc wraps it as <hc from="t…">). */
async function hc(args: string[], timeoutMs = 4000): Promise<{ code: number; out: string; err: string }> {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  delete env.HC_TERMINAL_SOCKET;
  const p = Bun.spawn(["hc", ...args], { stdout: "pipe", stderr: "pipe", env });
  const timer = setTimeout(() => p.kill(), timeoutMs);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  return { code, out, err };
}

const json = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

/** Whether a message can be typed into the terminal now, and if not, why (for the page). */
export async function gate(terminal: string): Promise<Gate> {
  const t = json((await hc(["get", terminal, "--json"])).out);
  if (!t) return no("Can't reach this terminal");
  if (t.state !== "live" || t.status?.app !== "claude-code") return no("Claude isn't running in this terminal");
  const state = t.status?.state;
  if (state === "blocked") return no(WAITING);
  if (!["idle", "done", "working", "error"].includes(state)) return no("Can't tell what Claude is doing");
  const screen = json((await hc(["read", terminal, "--json"])).out)?.text;
  if (typeof screen !== "string") return no("Can't read the terminal's screen");
  const box = inputBox(screen);
  if (!box) return no(WAITING);
  // Claude Code's grey prompt suggestion reads the same as typed text on screen, so it blocks too.
  if (box.draft) return no("There's text in Claude's input box in the terminal (a draft, or Claude's grey suggestion)");
  return { ok: true, working: state === "working" };
}

/** Checks again, then pastes the text and presses Enter. Claude Code queues it while it works. */
export async function sendMessage(terminal: string, text: string): Promise<Gate> {
  const g = await gate(terminal);
  if (!g.ok) return g;
  // hc pastes the text as one bracketed paste, so newlines don't submit early, and refuses
  // (exit 9) if a dialog opened since the check.
  const r = await hc(["send", terminal, text, "--json"], 15_000);
  if (r.code === 0) return g;
  if (r.code === 9) return no(WAITING);
  return no(json(r.err)?.error?.message ?? (r.code === 143 || r.code === null ? "Timed out typing into the terminal" : "Couldn't type into the terminal"));
}

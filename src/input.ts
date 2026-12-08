// Typing the page's message into the real Claude Code terminal, only when that can't go wrong:
// never while Claude shows a dialog or menu (typed text would pick options), never on top of the
// person's unsent draft, and never when the state can't be read for sure.

import { hc, json, type HcResult } from "./hc.ts";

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

/** Whether a message can be typed into the terminal now, and if not, why (for the page). */
export async function gate(terminal: string): Promise<Gate> {
  const t = json((await hc(["get", terminal, "--json"])).out);
  if (!t) return no("Can't reach this terminal");
  // Only read the screen when the state alone doesn't decide.
  const early = gateOf(t, null);
  if (early) return early;
  return gateOf(t, json((await hc(["read", terminal, "--json"])).out)?.text) ?? no("Can't read the terminal's screen");
}

/** The gate from `hc get`'s terminal and `hc read`'s screen text. With no screen, null means "read the screen". */
export function gateOf(t: any, screen: unknown): Gate | null {
  if (!t) return no("Can't reach this terminal");
  if (t.state !== "live" || t.status?.app !== "claude-code") return no("Claude isn't running in this terminal");
  const state = t.status?.state;
  if (state === "blocked") return no(WAITING);
  if (!["idle", "done", "working", "error"].includes(state)) return no("Can't tell what Claude is doing");
  if (screen === null) return null;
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

// Programs other than Claude Code (codex, other agents, a shell): their screens aren't read, so
// only herdr's own guards apply. `hc send` without --force waits for the person's unsent draft
// (or ~3 s of quiet) and refuses a program that reports itself blocked.

const SEND_WAIT = 75_000; // hc holds a send up to 60 s while the person has a draft

/** Before typing into a program other than Claude Code: only its liveness and herdr's status. */
export function plainGate(t: { state?: string; status?: { state?: string } | null } | null): Gate {
  if (!t) return no("Can't reach this terminal");
  if (t.state !== "live") return no("This terminal has ended");
  if (t.status?.state === "blocked") return no("The program is waiting for an answer in the terminal");
  return { ok: true, working: t.status?.state === "working" };
}

/** The gate from what `hc send` answered. */
export function plainSendResult(r: HcResult, before: Gate & { ok: true }): Gate {
  if (r.code === 0) return before;
  const kind = json(r.err)?.error?.kind ?? json(r.err)?.error?.data?.kind;
  if (r.code === 9 || kind === "blocked") return no("The program is waiting for an answer in the terminal");
  if (kind === "finished" || kind === "not_found") return no("This terminal has ended");
  return no(json(r.err)?.error?.message ?? (r.code === 143 || r.code === null ? "Timed out typing into the terminal" : "Couldn't type into the terminal"));
}

/** Pastes the text and presses Enter in a terminal that doesn't run Claude Code. */
export async function sendPlain(t: { address: string; state?: string; status?: { state?: string } | null }, text: string): Promise<Gate> {
  const g = plainGate(t);
  if (!g.ok) return g;
  return plainSendResult(await hc(["send", t.address, text, "--json"], SEND_WAIT), g);
}

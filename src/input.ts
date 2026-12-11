// Typing the page's message into the real Claude Code terminal, only when that can't go wrong:
// never while Claude shows a dialog or menu (typed text would pick options), never on top of the
// person's unsent draft, and never when the state can't be read for sure.

import { pasteText } from "./attachments.ts";
import { hcOn, json, type HcResult } from "./hc.ts";
import type { ActionResult, Gate } from "./protocol.ts";

export type { Gate };

export const WAITING = "Claude is waiting for you in the terminal";
export const MAX_MESSAGE = 20_000;
const MAX_DRAFT = 500; // characters of the box's text the gate reports
export const DRAFT = "There's text in Claude's input box in the terminal (a draft, or Claude's grey suggestion)";

const no = (reason: string): Gate => ({ ok: false, reason });

/**
 * Claude Code's input box on a terminal screen: the last line that starts with "❯" right below a
 * rule, up to the next rule, with no rule further down (only the status lines). A rule is a line
 * that starts with a long run of "─"; the top one can carry the session name, cut short with "…".
 * Null when there is none: a permission prompt, a question or a menu replaces the box (their "❯"
 * cursor is indented, and their frame is a rule below anything that looks like a box).
 */
export function inputBox(screen: string): { draft: string } | null {
  const draft = inputBoxRaw(screen);
  if (draft === null) return null;
  // The empty box shows a suggestion such as: Try "fix lint errors". Plain text can't tell it from typing.
  return { draft: /^Try ".*"$/.test(draft) ? "" : draft };
}

/** The input box's text, trimmed, whatever it is; null when there is no box. */
export function inputBoxRaw(screen: string): string | null {
  const lines = screen.split("\n");
  const rule = (l: string | undefined) => /^─{20,}/.test(l ?? "");
  for (let i = lines.length - 1; i > 0; i--) {
    const m = lines[i]!.match(/^❯ ?(.*)$/);
    if (!m || !rule(lines[i - 1])) continue;
    const body = [m[1]!];
    let k = i + 1;
    for (; k < lines.length && !rule(lines[k]); k++) body.push(lines[k]!.replace(/^  /, "")); // the box's own indent
    if (k === lines.length || lines.slice(k + 1).some(rule)) return null; // not the bottom-most box
    return body.join("\n").trim();
  }
  return null;
}

/** Whether a message can be typed into the terminal now, and if not, why (for the page).
 *  `overDraft`: text in the input box doesn't close it. */
export async function gate(terminal: string, overDraft = false): Promise<Gate> {
  const t = json((await hcOn("get", terminal)).out);
  if (!t) return no("Can't reach this terminal");
  // Only read the screen when the state alone doesn't decide.
  const early = gateOf(t, null);
  if (early) return early;
  return gateOf(t, json((await hcOn("read", terminal)).out)?.text, overDraft) ?? no("Can't read the terminal's screen");
}

/** The gate from `hc get`'s terminal and `hc read`'s screen text. With no screen, null means "read the screen". */
export function gateOf(t: any, screen: unknown, overDraft = false): Gate | null {
  if (!t) return no("Can't reach this terminal");
  if (t.state !== "live" || t.status?.app !== "claude-code") return no("Claude isn't running in this terminal");
  const state = t.status?.state;
  if (state === "blocked") return no(WAITING);
  if (!["idle", "done", "working", "error"].includes(state)) return no("Can't tell what Claude is doing");
  if (screen === null) return null;
  if (typeof screen !== "string") return no("Can't read the terminal's screen");
  const box = inputBox(screen);
  if (!box) return no(WAITING);
  // Claude Code's grey prompt suggestion reads the same as typed text on screen, so it blocks too,
  // and says what it is: the only obstacle, which the person may choose to send over or clear.
  if (box.draft && !overDraft) return { ok: false, reason: DRAFT, draft: box.draft.slice(0, MAX_DRAFT) };
  return { ok: true, working: state === "working" };
}

/**
 * Checks again, then pastes the text and presses Enter. Claude Code queues it while it works.
 * `overDraft`: send although the input box shows text. A grey suggestion is replaced; typed text
 * stays, and the message is appended right after it (no space) and submitted with it.
 */
export async function sendMessage(terminal: string, text: string, overDraft = false): Promise<Gate> {
  const g = await gate(terminal, overDraft);
  if (!g.ok) return g;
  // hc pastes the text as one bracketed paste, so newlines don't submit early, and refuses
  // (exit 9) if a dialog opened since the check. It also holds the text while the person is
  // typing in the terminal (up to 60 s), which an overDraft send can meet.
  const r = await hcOn("send", terminal, [text], overDraft ? SEND_WAIT : 15_000);
  if (r.code === 0) return g;
  if (r.code === 9) return no(WAITING);
  return no(json(r.err)?.error?.message ?? (r.code === 143 || r.code === null ? "Timed out typing into the terminal" : "Couldn't type into the terminal"));
}

// ---------------------------------------------------------------- pictures: the lost Enter
//
// Observed in Claude Code 2.1.345: it reads and shrinks a pasted picture as it arrives, and an
// Enter that comes while it still works on a picture that is slow to shrink (a 4.4 MB noisy PNG,
// not a smoother 5.1 MB one) is lost. The message then waits in the input box, whole, and one
// more Enter sends it. So after a send with pictures the box is read until it empties, and while
// it still holds this very message, unchanged between two reads, Enter is pressed again.

export const NOT_SUBMITTED = "The message is in Claude's input box in the terminal but wasn't sent; press Enter to send it";

/** Whether the input box holds the message just pasted with pictures: a picture token, and the
 *  text at its end (Claude Code shows a long paste as a "[Pasted text #1 +20 lines]" token). */
export function holdsPaste(box: string, text: string): boolean {
  if (!/\[Image #\d+\]/.test(box)) return false;
  const flat = (s: string) => s.replace(/\s+/g, "");
  return flat(box).endsWith(flat(text)) || /\[Pasted text #\d+[^\]]*\]$/.test(box.trim());
}

export interface SubmitIO {
  /** The input box's text; null when there is none (a dialog, or the screen can't be read). */
  box: () => Promise<string | null>;
  enter: () => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

/** `sent` once the box no longer holds the message (sent, or queued while Claude works);
 *  `enters`: how many times Enter was pressed again. */
export async function ensureSubmitted(io: SubmitIO, text: string, o = { polls: 16, every: 600, enters: 3 }): Promise<{ sent: boolean; enters: number }> {
  let last: string | null = null;
  let enters = 0;
  for (let i = 0; i < o.polls; i++) {
    await io.sleep(o.every);
    const box = await io.box();
    if (box === null || !holdsPaste(box, text)) return { sent: true, enters };
    if (box === last) {
      if (enters === o.enters) return { sent: false, enters };
      await io.enter();
      enters++;
      last = null; // the next Enter only after two more matching reads
    } else last = box;
  }
  return { sent: false, enters };
}

const submitIO = (terminal: string): SubmitIO => ({
  box: async () => {
    const screen = json((await hcOn("read", terminal)).out)?.text;
    return typeof screen === "string" ? inputBoxRaw(screen) : null;
  },
  enter: async () => void (await hcOn("keys", terminal, ["enter"])),
  sleep: (ms) => Bun.sleep(ms),
});

/** Pastes the pictures' paths and the text, and makes sure Claude Code took the message;
 *  `enters`: how many times Enter had to be pressed again. */
export async function sendPictures(terminal: string, paths: string[], text: string, overDraft = false, io = submitIO(terminal)): Promise<{ gate: Gate; enters: number }> {
  const g = await sendMessage(terminal, pasteText(paths, text), overDraft);
  if (!g.ok) return { gate: g, enters: 0 };
  const { sent, enters } = await ensureSubmitted(io, text);
  return { gate: sent ? g : no(NOT_SUBMITTED), enters };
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
  return plainSendResult(await hcOn("send", t.address, [text], SEND_WAIT), g);
}

// ---------------------------------------------------------------- clearing the input box
//
// Observed in Claude Code 2.1 (the input box, with herdr's hc keys):
//   - A grey prompt suggestion shows whenever the box is empty. backspace, esc, ctrl+u and ctrl+c
//     leave it; typing a character replaces it, and it comes back once the box is empty again.
//   - esc esc on typed text clears all of it, several lines too. On an empty box (also with a
//     suggestion) it opens the Rewind menu instead; one esc closes that again.
//   - esc while Claude works interrupts it, and the text stays.
//   - ctrl+u clears only the line the cursor is on, up to the cursor. ctrl+c clears the text but
//     arms "ctrl+c again to exit".
// So: type one "x" first. If the box then shows exactly "x", nothing was typed there (at most a
// suggestion): backspace restores it. Otherwise the text is typed, wherever the cursor was:
// esc esc clears it, and the same "x" test proves the box is empty.

/** What clear-draft does next, after a key press, from the input box's text now (null: no box). */
export type ClearStep = { press: string[]; then: ClearPhase } | { done: ActionResult };
/** The key press just made: the "x" test, backspace after it, esc esc, the "x" test after that,
 *  backspace after a failed one, esc to close a menu. */
export type ClearPhase = "probed" | "restored" | "cleared" | "verified" | "undone" | "recovered";

const PROBE = "x";

/** clear-draft's decisions, one per screen read after a key press. Pure, for tests. */
export function clearStep(phase: ClearPhase, box: string | null): ClearStep {
  if (phase === "recovered")
    return { done: { ok: false, reason: box === null ? "Claude's input box isn't on the screen; look at the terminal" : "Claude showed a menu instead of clearing; it was closed again. Look at the terminal" } };
  if (box === null) return { press: ["esc"], then: "recovered" }; // a menu or dialog took the screen
  switch (phase) {
    case "probed": // "x" typed: alone in the box means nothing was typed there (at most a suggestion)
      return box === PROBE ? { press: ["backspace"], then: "restored" } : { press: ["esc", "esc"], then: "cleared" };
    case "cleared":
      return { press: [PROBE], then: "verified" };
    case "verified": // the box empty: "x" alone. Else esc esc changed nothing: both test x's come back out
      return box === PROBE ? { press: ["backspace"], then: "restored" } : { press: ["backspace", "backspace"], then: "undone" };
    case "restored":
      return { done: box === PROBE ? { ok: false, reason: "Couldn't type into Claude's input box" } : { ok: true } };
    case "undone":
      return { done: { ok: false, reason: "The text in Claude's input box couldn't be cleared; look at the terminal" } };
  }
}

/** The input box's text as typed, the suggestion placeholder included; null when there is no box. */
const boxText = (screen: unknown) => (typeof screen === "string" ? (inputBoxRaw(screen) ?? null) : null);

/**
 * Empties Claude's input box (see above), only when text in it is all that stops a send and
 * Claude isn't working. Each step reads the screen again and decides from what it shows.
 */
export async function clearDraft(terminal: string): Promise<ActionResult> {
  const t = json((await hcOn("get", terminal)).out);
  const screen = json((await hcOn("read", terminal)).out)?.text;
  const g = gateOf(t, screen ?? undefined)!; // a screen that isn't text: "Can't read the terminal's screen"
  if (g.ok) return { ok: false, reason: "Claude's input box is empty" };
  if (g.draft === undefined) return { ok: false, reason: g.reason };
  if (t.status?.state === "working") return { ok: false, reason: WORKING };
  return runClear(
    {
      press: async (keys) => (await hcOn("keys", terminal, keys, 15_000)).code === 0,
      box: async () => boxText(json((await hcOn("read", terminal)).out)?.text),
      idle: async () => ["idle", "done", "error"].includes(json((await hcOn("get", terminal)).out)?.status?.state),
    },
    boxText(screen),
  );
}

const WORKING = "Claude is working, and Esc would interrupt it: clear the text after this turn, or send anyway";

/** What clearing needs from the terminal. `box`: the input box's text now, null without a box. */
export interface ClearIO {
  press(keys: string[]): Promise<boolean>;
  box(): Promise<string | null>;
  /** Claude isn't working (Esc wouldn't interrupt it). */
  idle(): Promise<boolean>;
}

/** The clearing loop: press, wait for the screen to change, decide (clearStep). */
export async function runClear(io: ClearIO, start: string | null, settle = 200): Promise<ActionResult> {
  let before = start;
  let step: ClearStep = { press: [PROBE], then: "probed" };
  for (let i = 0; i < 8 && "press" in step; i++) {
    if (step.then === "cleared" && !(await io.idle())) {
      // esc esc is the one press that would interrupt Claude, had it started a turn meanwhile.
      await io.press(["backspace"]); // the test "x" back out
      return { ok: false, reason: "Claude started working; nothing was cleared" };
    }
    if (!(await io.press(step.press))) return { ok: false, reason: "Couldn't press keys in the terminal" };
    const box = await changed(io, before, settle);
    step = clearStep(step.then, box);
    before = box;
  }
  return "done" in step ? step.done : { ok: false, reason: "Clearing took too many steps; look at the terminal" };
}

/** The input box's text once the screen shows a change from `before` (or after 10 reads). */
async function changed(io: ClearIO, before: string | null, settle: number): Promise<string | null> {
  let box = before;
  for (let i = 0; i < 10; i++) {
    await Bun.sleep(settle);
    box = await io.box();
    if (box !== before) return box;
  }
  return box;
}

// Typing the page's message into the real Claude Code terminal, only when that can't go wrong:
// never while Claude shows a dialog or menu (typed text would pick options), never on top of the
// person's unsent draft, and never when the state can't be read for sure.

import { pasteText } from "./attachments.ts";
import { withoutSuggestion } from "./ghost.ts";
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
  // The empty box shows a suggestion such as: Try "fix lint errors". Plain text can't tell it from
  // typing; where the screen can be read with its styles, src/ghost.ts empties the box first.
  return { draft: /^Try ".*"$/.test(draft) ? "" : draft };
}

/** The input box's text, trimmed, whatever it is; null when there is no box. */
export function inputBoxRaw(screen: string): string | null {
  return boxLines(screen.split("\n"))?.text ?? null;
}

/** Where the input box is among a screen's lines: `first` is its "❯" line, `end` the rule below. */
export function boxLines(lines: readonly string[]): { first: number; end: number; text: string } | null {
  const rule = (l: string | undefined) => /^─{20,}/.test(l ?? "");
  for (let i = lines.length - 1; i > 0; i--) {
    const m = lines[i]!.match(/^❯ ?(.*)$/);
    if (!m || !rule(lines[i - 1])) continue;
    const body = [m[1]!];
    let k = i + 1;
    for (; k < lines.length && !rule(lines[k]); k++) body.push(lines[k]!.replace(/^  /, "")); // the box's own indent
    if (k === lines.length || lines.slice(k + 1).some(rule)) return null; // not the bottom-most box
    return { first: i, end: k, text: body.join("\n").trim() };
  }
  return null;
}

/** Whether a message can be typed into the terminal now, and if not, why (for the page).
 *  `overDraft`: text in the input box doesn't close it. */
export async function gate(terminal: string, overDraft = false): Promise<Gate> {
  return (await gateAndDraft(terminal, overDraft)).gate;
}

/** The gate, and the input box's text it saw ("" for none, or only a grey suggestion). */
async function gateAndDraft(terminal: string, overDraft: boolean): Promise<{ gate: Gate; draft: string }> {
  const t = json((await hcOn("get", terminal)).out);
  if (!t) return { gate: no("Can't reach this terminal"), draft: "" };
  // Only read the screen when the state alone doesn't decide.
  const early = gateOf(t, null);
  if (early) return { gate: early, draft: "" };
  const screen = await withoutSuggestion(terminal, json((await hcOn("read", terminal)).out)?.text);
  const gate = gateOf(t, screen, overDraft) ?? no("Can't read the terminal's screen");
  return { gate, draft: gate.ok && typeof screen === "string" ? (inputBox(screen)?.draft ?? "") : "" };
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
  const typed = await typeIn(terminal, text, overDraft);
  return typed.ok ? g : typed;
}

export const TIMED_OUT = "Timed out typing into the terminal; the message may be there already, so check Claude's input box before sending it again";

/** Pastes and presses Enter: hc's answer (its turn count, and whether the program started), or
 *  the refusal. A timeout may come after the paste, so it is `unconfirmed`, never "nothing typed". */
async function typeIn(terminal: string, text: string, overDraft: boolean): Promise<{ ok: true; turn: number | null; started: boolean | null } | (Gate & { ok: false })> {
  // hc pastes the text as one bracketed paste, so newlines don't submit early, and refuses
  // (exit 9) if a dialog opened since the check. It also holds the text while the person is
  // typing in the terminal (up to 60 s), which an overDraft send can meet.
  const r = await hcOn("send", terminal, [text], overDraft ? sendTimeouts.overDraft : sendTimeouts.plain);
  if (r.code === 0) {
    const o = json(r.out);
    return { ok: true, turn: typeof o?.turn === "number" ? o.turn : null, started: typeof o?.started === "boolean" ? o.started : null };
  }
  if (r.code === 9) return { ok: false, reason: WAITING };
  if (timedOut(r)) return { ok: false, reason: TIMED_OUT, unconfirmed: true };
  return { ok: false, reason: json(r.err)?.error?.message ?? "Couldn't type into the terminal" };
}

const timedOut = (r: HcResult) => r.code === 143 || r.code === null;

// ---------------------------------------------------------------- pictures: the lost Enter
//
// Observed in Claude Code 2.1.345: it reads and shrinks a pasted picture as it arrives, and an
// Enter that comes while it still works on a picture that is slow to shrink (a 4.4 MB noisy PNG,
// not a smoother 5.1 MB one) is lost. The message then waits in the input box, whole, and one
// more Enter sends it. hc can't paste without pressing Enter (send always submits; keys takes
// key names only), so the bridge checks afterwards and presses Enter again, but only while the
// box holds exactly what this send pasted and herdr says Claude is idle or done: an idle Claude
// can't open a dialog by itself, and anything else in the box is someone's own text.
//
// What the box shows after the paste (checked on 2.1.345): the draft that was there, then the
// pictures' tokens "[Image #k] [Image #k+1]" (numbers only grow), then the text, wrapped at the
// terminal's width, or for a long one (5 lines and more, or a very long line) its own token
// "[Pasted text #k+n +K lines]" ("+1 line"; no count without a line break).

export const NOT_SUBMITTED = "The message is in Claude's input box in the terminal but wasn't sent; press Enter to send it";
export const UNCONFIRMED = "Couldn't confirm the message was sent: Claude's input box changed in the terminal; check it there";

const flat = (s: string) => s.replace(/\s+/g, "");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the box holds exactly this paste, nothing added or taken away (line breaks and spaces
 *  aside: the box wraps lines). `draft`: the box's text the gate saw before the paste. */
export function isPaste(box: string, draft: string, pictures: number, text: string): boolean {
  const breaks = (text.match(/\n/g) ?? []).length;
  const count = breaks === 0 ? "" : breaks === 1 ? "\\+1line" : `\\+${breaks}lines`;
  const rest = text.trim() ? `(?:${escape(flat(text))}|\\[Pastedtext#(\\d+)${count}\\])` : "";
  const m = flat(box).match(new RegExp(`^${escape(flat(draft))}${"\\[Image#(\\d+)\\]".repeat(pictures)}${rest}$`));
  if (!m) return false;
  const numbers = m.slice(1).filter((x) => x !== undefined).map(Number);
  return numbers.every((n, i) => n === numbers[0]! + i);
}

const IMAGE = /\[Image #\d+\]/;

export interface SubmitIO {
  /** The screen's text; null when it can't be read. */
  screen: () => Promise<string | null>;
  /** herdr's word on the program: its status ("idle", "done", "working", "blocked") and how many
   *  turns it has finished; null when unknown. */
  herdr: () => Promise<{ state: string | null; turn: number | null } | null>;
  enter: () => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

export type Submitted = { result: "sent" | "stuck" | "unconfirmed"; enters: number };

/** The paste, as ensureSubmitted needs it. `working`: Claude was working at the send (the message
 *  is queued, so its turn comes later). `sent`: what hc send answered, its turn count and whether
 *  the program went working within a few seconds. */
export interface Pasted {
  draft: string;
  pictures: number;
  text: string;
  working: boolean;
  sent: { turn: number | null; started: boolean | null };
}

/**
 * After the paste. While the box holds exactly the paste and herdr says idle or done, Enter is
 * pressed (after two equal reads, then once more read right before the press); "stuck" when it
 * still does after `enters` presses or the time. Another box with a picture token, the same in two
 * reads in a row, is someone's change: "unconfirmed", never another press. A box without one (or a
 * dialog instead of the box) is "sent" only with evidence when Claude was idle at the send: hc send
 * saw it start, or herdr shows it working or past the turn of the send; else "unconfirmed" at the
 * end (the owner may have deleted just the tokens, or the screen was redrawing). Claude working at
 * the send: the box emptying is the evidence (it queued the message).
 */
export async function ensureSubmitted(io: SubmitIO, paste: Pasted, o = { polls: 16, every: 600, enters: 3 }): Promise<Submitted> {
  const look = async (): Promise<{ is: "paste" | "gone" | "changed" | "unknown"; box?: string }> => {
    const screen = await io.screen();
    if (screen === null) return { is: "unknown" };
    const box = inputBox(screen);
    if (box === null) return { is: paste.working ? "unknown" : "gone" };
    if (isPaste(box.draft, paste.draft, paste.pictures, paste.text)) return { is: "paste" };
    return { is: IMAGE.test(box.draft) ? "changed" : "gone", box: box.draft };
  };
  const started = async () => {
    if (paste.sent.started) return true;
    const h = await io.herdr();
    return h?.state === "working" || (h?.turn != null && paste.sent.turn != null && h.turn > paste.sent.turn);
  };
  let seen = 0; // reads in a row that showed the paste
  let changed: string | null = null; // the changed box of the previous read
  let enters = 0;
  let stuck = false; // the last read showed the paste
  for (let i = 0; i < o.polls; i++) {
    await io.sleep(o.every);
    const now = await look();
    stuck = now.is === "paste";
    if (now.is === "changed" && now.box === changed) return { result: "unconfirmed", enters };
    changed = now.is === "changed" ? now.box! : null;
    if (now.is !== "paste") seen = 0;
    if (now.is === "gone" && (paste.working || (await started()))) return { result: "sent", enters };
    if (now.is !== "paste") continue;
    if (++seen < 2) continue;
    if (enters === o.enters) return { result: "stuck", enters };
    const state = (await io.herdr())?.state;
    if (state !== "idle" && state !== "done") continue; // working or blocked: never press
    if ((await look()).is !== "paste") continue; // decided on the next read
    await io.enter();
    enters++;
    seen = 0;
  }
  return { result: stuck ? "stuck" : "unconfirmed", enters };
}

const submitIO = (terminal: string): SubmitIO => ({
  screen: async () => {
    const text = json((await hcOn("read", terminal)).out)?.text;
    return typeof text === "string" ? text : null;
  },
  herdr: async () => {
    const t = json((await hcOn("get", terminal)).out);
    if (t?.state !== "live" || t.status?.app !== "claude-code") return null;
    return { state: typeof t.status.state === "string" ? t.status.state : null, turn: typeof t.turn === "number" ? t.turn : null };
  },
  enter: async () => void (await hcOn("keys", terminal, ["enter"])),
  sleep: (ms) => Bun.sleep(ms),
});

const sendingPictures = new Map<string, Promise<unknown>>();

/** Pastes the pictures' paths and the text, and makes sure Claude Code took the message;
 *  `enters`: how many times Enter was pressed again. One at a time per terminal. */
export function sendPictures(terminal: string, paths: string[], text: string, overDraft = false, io = submitIO(terminal)): Promise<{ gate: Gate; enters: number }> {
  const run = (sendingPictures.get(terminal) ?? Promise.resolve()).then(() => sendPicturesNow(terminal, paths, text, overDraft, io));
  const done = run.catch(() => {});
  sendingPictures.set(terminal, done);
  void done.then(() => sendingPictures.get(terminal) === done && sendingPictures.delete(terminal));
  return run;
}

async function sendPicturesNow(terminal: string, paths: string[], text: string, overDraft: boolean, io: SubmitIO): Promise<{ gate: Gate; enters: number }> {
  const { gate: g, draft } = await gateAndDraft(terminal, overDraft);
  if (!g.ok) return { gate: g, enters: 0 };
  const typed = await typeIn(terminal, pasteText(paths, text), overDraft);
  if (!typed.ok) return { gate: typed, enters: 0 };
  const sent = await ensureSubmitted(io, { draft, pictures: paths.length, text: text.trim() ? text : "", working: g.working, sent: typed });
  const reasons: Record<Submitted["result"], Gate> = {
    sent: g,
    stuck: { ok: false, reason: NOT_SUBMITTED, unsent: true },
    unconfirmed: { ok: false, reason: UNCONFIRMED, unconfirmed: true },
  };
  return { gate: reasons[sent.result], enters: sent.enters };
}

// Programs other than Claude Code (codex, other agents, a shell): their screens aren't read, so
// only herdr's own guards apply. `hc send` without --force waits for the person's unsent draft
// (or ~3 s of quiet) and refuses a program that reports itself blocked.

/** How long `hc send` may take. Over a draft (and for other programs) hc holds a send up to 60 s
 *  while the person has a draft. Changed only by tests. */
export const sendTimeouts = { plain: 15_000, overDraft: 75_000 };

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
  if (timedOut(r)) return { ok: false, reason: TIMED_OUT.replace("Claude's input box", "the terminal"), unconfirmed: true };
  return no(json(r.err)?.error?.message ?? "Couldn't type into the terminal");
}

/** Pastes the text and presses Enter in a terminal that doesn't run Claude Code. */
export async function sendPlain(t: { address: string; state?: string; status?: { state?: string } | null }, text: string): Promise<Gate> {
  const g = plainGate(t);
  if (!g.ok) return g;
  return plainSendResult(await hcOn("send", t.address, [text], sendTimeouts.overDraft), g);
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

// Two agents side by side on the wide layout: the first pane is the router's stack (the list,
// links and notifications open agents there), the second pane sits right of it and shows any
// other agent. This module holds the rules, pure (the drag pieces are worklets, so the same code
// runs on the UI thread during a drag and under vitest):
// - widths: each pane keeps PANE_MIN; the line between them drags like the list's, double tap
//   gives halves; the list shares what is left and hides while there is no room for it;
// - which agent each pane shows: one agent is never in both, opening it in one pane where the
//   other shows it swaps the two;
// - what Back closes, and what is remembered across restarts.
import type { AgentSummary } from "@/client/protocol";
import { isShell } from "@/features/inbox/model";
import type { Active } from "@/state/machines";
import { clampListWidth, DETAIL_MIN, LIST_MIN } from "./listWidth";

/** Neither pane gets narrower than this: the width a chat needs at phone size. */
export const PANE_MIN = DETAIL_MIN;
/** One accessibility increment or decrement of the line between the panes. */
export const SPLIT_STEP = 40;
/** Past a pane's minimum the line still follows the finger at this fraction of the movement. */
const STRETCH = 0.35;

/** Whether two panes fit this window at all; below it the second pane is not offered. */
export function twoPanesFit(window: number): boolean {
  "worklet";
  return window >= 2 * PANE_MIN;
}

/** The width the list sizes against while two panes are open: the second pane's minimum is
 *  already taken, so the list's own rules (leave DETAIL_MIN for the agent) cover the first. */
export function listRoom(window: number, two: boolean): number {
  "worklet";
  return two ? window - PANE_MIN : window;
}

/** Whether the list fits beside two panes; if not, it hides while the second pane is open. */
export function listFitsBesideTwo(window: number): boolean {
  "worklet";
  return window - 2 * PANE_MIN >= LIST_MIN;
}

/** The second pane's width in the panes' `area` (window minus the list): its saved share of the
 *  area (`split`; null: halves), kept so each pane has PANE_MIN. */
export function secondWidth(split: number | null, area: number): number {
  "worklet";
  if (area < 2 * PANE_MIN) return Math.round(area / 2);
  const share = split == null || !Number.isFinite(split) ? 0.5 : split;
  return Math.round(Math.min(area - PANE_MIN, Math.max(PANE_MIN, area * share)));
}

/** What sizes the wide layout, as React has it in a render. */
export interface PaneLayoutInput {
  window: number;
  /** The list is put away (by the person, or no room beside two panes). */
  listHidden: boolean;
  /** The second pane shows. */
  two: boolean;
  /** The list's saved width; null: the default. */
  listWidth: number | null;
  /** The second pane's saved share; null: halves. */
  split: number | null;
}

/** The wide layout's widths, all from one render so every part of a frame agrees: the list's
 *  width (also while hidden, for when it returns), whether it shows, and the second pane's width
 *  (null: closed). The first pane takes the rest. */
export interface PaneLayout {
  list: number;
  listShown: boolean;
  second: number | null;
}

export function paneLayout({ window, listHidden, two, listWidth, split }: PaneLayoutInput): PaneLayout {
  const list = clampListWidth(listWidth, listRoom(window, two));
  return { list, listShown: !listHidden, second: two ? secondWidth(split, window - (listHidden ? 0 : list)) : null };
}

/** The second pane's width drawn while the finger holds the line where the second pane would be
 *  `raw` wide. Past either pane's minimum the line resists. */
export function dragSecondWidth(raw: number, area: number): number {
  "worklet";
  const max = area - PANE_MIN;
  if (raw < PANE_MIN) return PANE_MIN - (PANE_MIN - raw) * STRETCH;
  if (raw > max) return max + (raw - max) * STRETCH;
  return raw;
}

/** Letting go of the line: the second pane's share of the area, within the minimums. */
export function releaseSplit(raw: number, area: number): number {
  "worklet";
  const width = Math.min(area - PANE_MIN, Math.max(PANE_MIN, raw));
  return Math.round((width / area) * 1000) / 1000;
}

/** Accessibility's increment (the second pane wider) and decrement. */
export function stepSplit(split: number | null, direction: 1 | -1, area: number): number {
  return releaseSplit(secondWidth(split, area) + direction * SPLIT_STEP, area);
}

/** A saved share as a pref: strictly between 0 and 1, else halves. */
export function readSplit(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1 ? v : null;
}

// ------------------------------------------------------------------ which agent each pane shows

/** The second pane: an agent, and whether it shows that agent's terminal screen instead of its
 *  chat (the pane's own Screen button; the first pane pushes a page for that instead). */
export interface Beside {
  terminal: string;
  screen: boolean;
}

/**
 * The first pane changed from `before` to `first` (a tap in the list, a link, a notification, a
 * tab in the first pane). Returns what the second pane shows now:
 * - the first pane emptied (back to the list): the second closes, it only exists beside an agent;
 * - the first pane opened the second pane's agent: the panes swap, the second takes the agent the
 *   first one left (or closes if the first had none);
 * - anything else: unchanged.
 */
export function afterFirstOpens(before: string | null, first: string | null, second: Beside | null): Beside | null {
  if (!second) return null;
  if (!first) return null;
  if (first !== second.terminal) return second;
  return before && before !== first ? { terminal: before, screen: false } : null;
}

/** Where opening `terminal` in the second pane leaves both panes ("Open beside", a tab in the
 *  second pane). Opening the first pane's agent swaps the two (the first takes the second's). */
export function openSecond(first: string | null, second: Beside | null, terminal: string): { first: string | null; second: Beside | null } {
  if (first === terminal) {
    if (!second) return { first, second: null };
    return { first: second.terminal, second: { terminal, screen: false } };
  }
  return { first, second: { terminal, screen: false } };
}

/** What Android Back closes, in order: the second pane's screen (back to its chat), then the
 *  second pane; null: Back goes to the first pane's stack as always. */
export function backStep(second: Beside | null, shown: boolean): "second-screen" | "second" | null {
  if (!second || !shown) return null;
  return second.screen ? "second-screen" : "second";
}

// ------------------------------------------------------------------ remembered across restarts

/**
 * What a remembered pane's agent was, to tell it from another agent that later gets the same
 * terminal id (herdr-core numbers its terminals afresh when it restarts). When the terminal
 * started tells them apart; from a bridge that doesn't say (before 0.4.0), the space and the folder
 * it runs in do. A shell's folder changes with every cd, also while the panes don't show (folded),
 * so there a shell, or an agent that is a shell on one side, is told by its space alone.
 */
export interface PaneMark {
  terminal: string;
  spaceId: string | null;
  cwd: string | null;
  /** Taken of a shell (a terminal that ran no agent then). */
  shell: boolean;
  /** When herdr-core created the terminal, ms since the epoch; 0 when unknown. */
  started: number;
}

type Marked = Pick<AgentSummary, "terminal" | "spaceId" | "cwd" | "program" | "started">;

export function markOf(a: Marked): PaneMark {
  return { terminal: a.terminal, spaceId: a.spaceId, cwd: a.cwd, shell: isShell(a), started: a.started ?? 0 };
}

/** Whether `a`, the list's agent under the mark's id, is the agent the mark was taken of. */
export function isMarked(mark: PaneMark | null, a: Marked | undefined): boolean {
  if (!mark || !a || a.terminal !== mark.terminal) return false;
  const started = a.started ?? 0;
  if (mark.started > 0 && started > 0) return started === mark.started;
  if (a.spaceId !== mark.spaceId) return false;
  return mark.shell || isShell(a) || a.cwd === mark.cwd;
}

export function sameMark(a: PaneMark | null, b: PaneMark | null): boolean {
  return a === b || (!!a && !!b && a.terminal === b.terminal && a.spaceId === b.spaceId && a.cwd === b.cwd && a.shell === b.shell && a.started === b.started);
}

/** Which computer the app follows, as remembered with the panes: "demo" or a paired computer's
 *  id (pairing again keeps the id, and its terminals). */
export function computerOf(active: Active): string | null {
  return active === null ? null : active.kind === "demo" ? "demo" : active.id;
}

export interface SavedPanes {
  /** The first pane's agent while the second was open (restored with it on a wide launch). */
  first: string | null;
  second: Beside | null;
  /** The second pane's share of the panes' area; null: halves. */
  split: number | null;
  /** The computer the two agents were on. */
  computer: string | null;
  firstMark: PaneMark | null;
  secondMark: PaneMark | null;
}

const id = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);
const text = (v: unknown) => (typeof v === "string" ? v : null);

function readMark(v: unknown): PaneMark | null {
  const m = (v && typeof v === "object" ? v : null) as Record<string, unknown> | null;
  const terminal = id(m?.terminal);
  return m && terminal ? { terminal, spaceId: text(m.spaceId), cwd: text(m.cwd), shell: m.shell === true, started: typeof m.started === "number" && m.started > 0 ? m.started : 0 } : null;
}

export function readSavedPanes(saved: unknown): SavedPanes {
  const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const b = (s.second && typeof s.second === "object" ? s.second : null) as Record<string, unknown> | null;
  const terminal = id(b?.terminal);
  return {
    first: id(s.first),
    second: terminal ? { terminal, screen: b?.screen === true } : null,
    split: readSplit(s.split),
    computer: id(s.computer),
    firstMark: readMark(s.firstMark),
    secondMark: readMark(s.secondMark),
  };
}

/**
 * A remembered second pane about to show again: at launch, on unfolding, or with another
 * computer's list. It shows only beside the agent it was remembered with, and only when this
 * computer's list still has both, the same agents (`find`: the list's agent by id):
 * - "keep": the first pane shows that agent already;
 * - "restore": the first pane is free; open that agent there, the second pane beside it;
 * - "close": anything else (another computer, an agent gone or its id now someone else's, a link
 *   that opened another agent first); the pane closes quietly;
 * - null: wait for the list.
 */
export function checkRemembered(saved: SavedPanes, list: { received: boolean; find(terminal: string): Marked | undefined }, first: string | null, computer: string | null): "keep" | "restore" | "close" | null {
  const { second } = saved;
  if (!second || !saved.first || saved.first === second.terminal) return "close";
  if (!list.received) return null;
  if (computer === null || saved.computer !== computer) return "close";
  if (!isMarked(saved.secondMark, list.find(second.terminal)) || !isMarked(saved.firstMark, list.find(saved.first))) return "close";
  if (first === null) return "restore";
  return first === saved.first ? "keep" : "close";
}

// ------------------------------------------------------------------ routes

/** Whether `path` is a page of the panes (the list's empty pane, an agent's chat or screen), not a
 *  page that floats over them (Settings, Pair, a picture). */
export function onPanes(path: string): boolean {
  return agentOf(path) !== undefined;
}

/** The agent of a main-stack path, null for the empty pane, undefined for any other route. */
export function agentOf(path: string): string | null | undefined {
  if (path === "/") return null;
  const m = /^\/t\/([^/]+)(?:\/screen)?$/.exec(path);
  if (!m) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}

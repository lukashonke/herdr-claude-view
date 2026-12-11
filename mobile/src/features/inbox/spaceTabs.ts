// Inside a space: the tab strip on top of an open agent, and which agent a tap on a space's header
// in the list opens. Pure. Both read every agent of the space: the list's search, chips and
// "hide idle"-style options shape the list, not the space.
import type { AgentSummary, Sidebar } from "@/client/protocol";
import { byUrgency, needsYou } from "./model";
import { SpaceIndex, type SpaceInfo } from "./spaces";

export interface SpaceTab {
  agent: AgentSummary;
  /** Sits right after its parent's tab. */
  helper: boolean;
}

export interface SpaceTabs {
  space: SpaceInfo;
  tabs: SpaceTab[];
}

/**
 * The space of `terminal` and a tab per agent in it, or null when the desktop's sidebar doesn't
 * know that space (no sidebar yet, or an agent outside any space): the chat then keeps its plain
 * header.
 *
 * The order stays put while agents change state, so a tab never moves under the finger: pinned
 * agents first, then the bridge's order (herdr-core's, oldest terminal first; new ones join at the
 * end). Each helper follows its parent, helpers of helpers flattened under the top one, as in the
 * list.
 */
export function spaceTabs(agents: readonly AgentSummary[], sidebar: Sidebar | null, terminal: string, index = new SpaceIndex(sidebar)): SpaceTabs | null {
  const open = agents.find((a) => a.terminal === terminal);
  if (!open) return null;
  const space = index.of(open);
  if (!space.known) return null;
  const members = agents.filter((a) => index.of(a).key === space.key);
  const byTerminal = new Map(members.map((a) => [a.terminal, a]));
  const rootOf = (a: AgentSummary): AgentSummary => {
    const seen = new Set([a.terminal]);
    let cur = a;
    while (cur.parent && byTerminal.has(cur.parent) && !seen.has(cur.parent)) {
      cur = byTerminal.get(cur.parent)!;
      seen.add(cur.terminal);
    }
    return cur;
  };
  const helpers = new Map<string, AgentSummary[]>();
  const heads: AgentSummary[] = [];
  for (const a of members) {
    const root = rootOf(a);
    if (root === a) heads.push(a);
    else helpers.set(root.terminal, [...(helpers.get(root.terminal) ?? []), a]);
  }
  // A stable sort: pinned to the front, the rest keep the bridge's order.
  heads.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const tabs: SpaceTab[] = [];
  for (const head of heads) {
    tabs.push({ agent: head, helper: false });
    for (const h of helpers.get(head.terminal) ?? []) tabs.push({ agent: h, helper: true });
  }
  return { space, tabs };
}

/** The agent a tap on a space's header opens: the one that most needs the person (Needs you,
 *  then Done, Working, Idle), the newest of those. Null for a space without agents. */
export function spaceEntry(agents: readonly AgentSummary[], sidebar: Sidebar | null, spaceKey: string, index = new SpaceIndex(sidebar), except?: string): AgentSummary | null {
  const members = agents.filter((a) => a.terminal !== except && index.of(a).key === spaceKey);
  return members.sort((a, b) => byUrgency(a, b) || a.terminal.localeCompare(b.terminal))[0] ?? null;
}

/** What the space bar's split button opens beside `terminal`: the most urgent other agent of its
 *  space (by the same order as a tap on the space's header), or null when it is alone there. */
export function besideCandidate(agents: readonly AgentSummary[], sidebar: Sidebar | null, terminal: string): AgentSummary | null {
  const index = new SpaceIndex(sidebar);
  const a = agents.find((x) => x.terminal === terminal);
  if (!a) return null;
  return spaceEntry(agents, sidebar, index.of(a).key, index, terminal);
}

/** Agents that need the person, in any workspace, except those on screen: the hidden list's
 *  badge, so nothing waits unseen while the list is put away. */
export function needYouElsewhere(agents: readonly AgentSummary[], ...open: (string | null | undefined)[]): number {
  return agents.reduce((n, a) => n + Number(!open.includes(a.terminal) && needsYou(a)), 0);
}

type Spot = { x: number; width: number };

/**
 * Where the tab strip scrolls to bring the open tab into view, or null when it is in view
 * already and the strip begins at a tab. Positions are in content coordinates, with `pad` before
 * the first tab and after the last. It stops where a tab starts, so the strip's left edge never
 * shows half a tab: the least scroll that shows the whole open tab and begins at a tab. When that is past the strip's end
 * (the open tab is among the last), `room` is the empty space to add after the last tab so the
 * strip can get there. More room than a quarter of the strip would leave it looking nearly empty,
 * with nothing telling of the tabs left of it: then it stops at its end, and the tab cut at its
 * left edge (which fades out) tells of them.
 */
export function tabScroll(open: Spot, tabs: readonly Spot[], view: Spot, pad: number): { x: number; room: number } | null {
  const end = open.x + open.width;
  const aligned = tabs.some((t) => Math.abs(t.x - pad - view.x) < 1);
  if (aligned && open.x >= view.x && end <= view.x + view.width) return null;
  const need = end + pad - view.width;
  const start = open.x < view.x ? open.x : (tabs.map((t) => t.x).filter((s) => s <= open.x && s - pad >= need).sort((a, b) => a - b)[0] ?? open.x);
  const x = Math.max(0, start - pad);
  const contentEnd = Math.max(...tabs.map((t) => t.x + t.width)) + pad;
  const room = Math.max(0, x + view.width - contentEnd);
  if (room > view.width / 4) return { x: Math.max(0, contentEnd - view.width), room: 0 };
  return { x, room };
}

/** One check of the tab strip, from what it shows now: stay, grow or shrink the room after the
 *  last tab (the strip scrolls once the content has that size), or scroll. A check that would ask
 *  for what the strip has already stays, so the checks that follow each change come to rest. */
export type StripStep = { kind: "stay" } | { kind: "room"; room: number } | { kind: "scroll"; x: number };

export function stripStep(open: Spot, tabs: readonly Spot[], view: Spot, room: number, pad: number): StripStep {
  const to = tabScroll(open, tabs, view, pad);
  if (to === null) return { kind: "stay" };
  if (Math.abs(to.room - room) >= 0.5) return { kind: "room", room: to.room };
  return Math.abs(to.x - view.x) < 0.5 ? { kind: "stay" } : { kind: "scroll", x: to.x };
}

/** A check the strip may not act on: the room changed `max` times in a row for one layout. */
export type StripAction = StripStep | { kind: "held" };

/**
 * The strip's checks over time: stripStep, with a hard stop on room changes in a row. The rule
 * settles after one room change for a given layout (the tests below), so the stop only matters
 * should the native strip ever disagree. The count belongs to one layout (open tab, tab count,
 * strip width): a density change or an unfold lays the strip out at several widths in a row, each
 * with its own room, and a count carried across them would stop the strip for good.
 */
export class StripSettler {
  private count = 0;
  private layout = "";

  constructor(private readonly max: number) {}

  check(open: Spot, tabs: readonly Spot[], view: Spot, room: number, pad: number, layout: string): StripAction {
    if (layout !== this.layout) {
      this.layout = layout;
      this.count = 0;
    }
    const step = stripStep(open, tabs, view, room, pad);
    if (step.kind !== "room") {
      this.count = 0;
      return step;
    }
    if (this.count >= this.max) return { kind: "held" };
    this.count += 1;
    return step;
  }
}

/** What the tab strip's edges show: whether each cuts a tab, and whether the strip is scrolled
 *  past its first tab with its left edge on a tab start (more tabs that way, none cut). */
export type StripEdges = { cutStart: boolean; moreStart: boolean; cutEnd: boolean };

/** The strip's edges at scroll `x`, for a strip `width` wide over content `contentWidth` wide. */
export function stripEdges(x: number, width: number, contentWidth: number, tabs: readonly Spot[], pad: number): StripEdges {
  const scrolled = x > 0.5;
  const onTabStart = tabs.some((t) => Math.abs(t.x - pad - x) < 1);
  return { cutStart: scrolled && !onTabStart, moreStart: scrolled && onTabStart, cutEnd: width > 0 && x + width < contentWidth - 0.5 };
}

export const sameEdges = (a: StripEdges, b: StripEdges) => a.cutStart === b.cutStart && a.moreStart === b.moreStart && a.cutEnd === b.cutEnd;

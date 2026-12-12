// The inbox as data: which section an agent belongs to, how rows are ordered and nested, what a
// row's status line says, and what a search matches. No React Native here, so vitest covers it.
//
// Sections follow herdr's attention rules (herdr-ios AttentionTracker.display): blocked and error
// need you; a finished agent nobody has looked at yet is Done (herdr counts an unseen idle the
// same way); working is Working; the rest is Idle.
//
// Helpers (agents with a `parent`) nest under their parent. A parent and its helpers form a
// family that sits in the section of its most urgent member, so a blocked helper pulls its family
// into "Needs you" instead of hiding in "Working" under a busy parent. A helper whose parent is
// not in the list (gone, or filtered out) stands alone.
import type { AgentState, AgentSummary, BlockKind, HibernatedSpace, Sidebar, Workspace } from "@/client/protocol";
import { DEFAULT_LIST_OPTIONS, type ListOptions, type ShowOptions } from "./options";
import { inWorkspace, NO_SPACE, shownWorkspace, SpaceIndex, type SpaceInfo, type WorkspaceChoice } from "./spaces";

export type SectionId = "needs" | "done" | "working" | "idle";

export const SECTION_TITLE: Readonly<Record<SectionId, string>> = {
  needs: "Needs you",
  done: "Done",
  working: "Working",
  idle: "Idle",
};

const ORDER: readonly SectionId[] = ["needs", "done", "working", "idle"];
const RANK: Readonly<Record<SectionId, number>> = { needs: 0, done: 1, working: 2, idle: 3 };

export function sectionOf(a: Pick<AgentSummary, "state" | "unread">): SectionId {
  switch (a.state) {
    case "blocked":
    case "error":
      return "needs";
    case "working":
      return "working";
    case "done":
    case "idle":
      return a.unread ? "done" : "idle";
    default:
      return "idle";
  }
}

export const needsYou = (a: Pick<AgentSummary, "state">) => a.state === "blocked" || a.state === "error";

// ------------------------------------------------------------------ status line

const KIND_LABEL: Record<NonNullable<BlockKind>, string> = {
  permission: "Needs permission",
  question: "Has a question",
  auth: "Needs sign-in",
};

export interface StatusLine {
  /** A short label in the state's color before the text ("Needs permission"), or null. */
  lead: string | null;
  leadTone: "blocked" | "error" | null;
  /** The rest of the line, or null. */
  text: string | null;
}

/** What the row's status line says: for blocked the reason and herdr's message, for working the
 *  message, otherwise the start of the last reply (or, with `preview` off, just the state). */
export function statusLine(a: Pick<AgentSummary, "state" | "kind" | "msg" | "preview"> & Partial<Pick<AgentSummary, "program">>, opts: { preview?: boolean } = {}): StatusLine {
  const msg = a.msg?.trim() || null;
  if (isShell(a)) return { lead: null, leadTone: null, text: msg ?? "No agent running" };
  const preview = opts.preview === false ? null : a.preview?.trim() || null;
  if (opts.preview === false && (a.state === "done" || a.state === "idle")) return { lead: null, leadTone: null, text: a.state === "done" ? "Finished" : "Idle" };
  if (a.state === "blocked") return { lead: a.kind ? KIND_LABEL[a.kind] : "Needs you", leadTone: "blocked", text: msg };
  if (a.state === "error") return { lead: "Error", leadTone: "error", text: msg ?? preview };
  if (a.state === "working") return { lead: null, leadTone: null, text: msg ?? "Working…" };
  if (a.state === "unknown") return { lead: null, leadTone: null, text: preview ?? msg ?? "Status unknown" };
  return { lead: null, leadTone: null, text: preview ?? msg ?? (a.state === "done" ? "Finished" : "No reply yet") };
}

/** A prompt snippet that points another agent at this one: the same text the desktop's "Copy
 *  reference" puts on the clipboard, for this agent's own terminal. Bracketed so it reads as one
 *  unit when pasted mid-sentence. */
export function agentReference(a: Pick<AgentSummary, "terminal" | "tab" | "cwd" | "title"> & Partial<Pick<AgentSummary, "tabId">>): string {
  const tab = a.tabId ? ` (tab ${a.tabId}, hc terminal ${a.terminal}` : ` (hc terminal ${a.terminal}`;
  const where = a.cwd ? `, folder ${a.cwd}` : "";
  return `[Agent running in Herdr tab "${a.tab ?? a.tabId ?? a.title}"${tab}${where}). Use the /herdr skill to read or message it (hc read ${a.terminal}, hc send ${a.terminal} "...").]`;
}

/** What the chat calls the agent: "Claude", "Codex"; "the agent" for any other program. */
export function agentName(program: string | undefined): string {
  if (program === undefined || program === "claude-code") return "Claude";
  if (program === "codex") return "Codex";
  if (program === "antigravity") return "Antigravity";
  return "the agent";
}

/** Only Claude Code takes pasted pictures; a chat of an agent not listed yet is taken for Claude's. */
export const takesPictures = (program: string | undefined) => program === undefined || program === "claude-code";

/** A terminal started from the phone that runs no agent (yet): a plain shell. */
export function isShell(a: Partial<Pick<AgentSummary, "program">>): boolean {
  return a.program === "shell";
}

/** "shop · api", or null when the agent has neither. */
export function placeLine(a: Pick<AgentSummary, "space" | "tab">): string | null {
  const parts = [a.space, a.tab].filter((p): p is string => !!p && p.trim() !== "");
  return parts.length ? parts.join(" · ") : null;
}

// ------------------------------------------------------------------ summary

/** The app bar's one-liner: "2 need you · 3 working". */
export function summaryLine(agents: readonly Pick<AgentSummary, "state" | "unread">[]): string {
  let needs = 0;
  let working = 0;
  let done = 0;
  for (const a of agents) {
    const s = sectionOf(a);
    if (s === "needs") needs++;
    else if (s === "working") working++;
    else if (s === "done") done++;
  }
  const parts: string[] = [];
  if (needs) parts.push(`${needs} ${needs === 1 ? "needs" : "need"} you`);
  if (done) parts.push(`${done} done`);
  if (working) parts.push(`${working} working`);
  if (parts.length) return parts.join(" · ");
  if (agents.length === 0) return "No agents";
  return agents.length === 1 ? "1 agent, idle" : `${agents.length} agents, all idle`;
}

/**
 * A space's row in the spaces view: `lead` is what needs the person ("2 need you"), drawn in the
 * state's color; `text` the rest ("1 done · 3 working · 2 idle"). A space where nothing goes on
 * says what is in it ("3 agents, idle"), and one with only plain shells counts terminals.
 */
export function spaceLine(c: { count: number; needs: number; done: number; working: number; shells: number }): { lead: string | null; text: string | null } {
  if (c.count === 0) return { lead: null, text: "No agents" };
  if (c.shells === c.count) return { lead: null, text: c.count === 1 ? "1 terminal" : `${c.count} terminals` };
  const lead = c.needs ? `${c.needs} ${c.needs === 1 ? "needs" : "need"} you` : null;
  const idle = c.count - c.needs - c.done - c.working;
  const parts: string[] = [];
  if (c.done) parts.push(`${c.done} done`);
  if (c.working) parts.push(`${c.working} working`);
  if (!lead && parts.length === 0) return { lead: null, text: c.count === 1 ? "1 agent, idle" : `${c.count} agents, idle` };
  if (idle) parts.push(`${idle} idle`);
  return { lead, text: parts.length ? parts.join(" · ") : null };
}

// ------------------------------------------------------------------ search

export type Range = readonly [start: number, end: number];

export interface SearchMatch {
  title: Range[];
  /** Ranges in placeLine(agent). */
  place: Range[];
  /** Ranges in the cwd; non-empty only when the cwd matched. */
  cwd: Range[];
}

export function searchTokens(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every occurrence of every token in `text`, merged and sorted. */
export function findRanges(text: string, tokens: readonly string[]): Range[] {
  const hay = text.toLowerCase();
  const found: [number, number][] = [];
  for (const t of tokens) {
    for (let i = hay.indexOf(t); i !== -1; i = hay.indexOf(t, i + t.length)) found.push([i, i + t.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of found) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** Null unless every token appears in the title, space, tab or cwd. */
export function matchAgent(a: AgentSummary, tokens: readonly string[]): SearchMatch | null {
  if (tokens.length === 0) return null;
  const place = placeLine(a) ?? "";
  const cwd = a.cwd ?? "";
  const fields = [a.title.toLowerCase(), place.toLowerCase(), cwd.toLowerCase()];
  if (!tokens.every((t) => fields.some((f) => f.includes(t)))) return null;
  return { title: findRanges(a.title, tokens), place: findRanges(place, tokens), cwd: findRanges(cwd, tokens) };
}


// ------------------------------------------------------------------ the list
//
// The spaces view (ListOptions.view "spaces") has one row per space and no agent rows: every open
// space of the shown workspace in the order of the "space" view below, also a space without
// agents, as on the desktop. A row sums up the agents the list would show (so the chips and the
// idle and low-priority toggles count), and a space left without any goes, except that with
// nothing filtered a space without agents stays. A search shows agents again, grouped by space:
// a search is for finding an agent.
//
// Agent rows come in three views (ListOptions.groupBy):
// - "space": a header per space and its agents under it, like the desktop sidebar. With "Match my
//   Mac's sidebar" on, spaces keep the desktop's order (a lowered space stays where it is, dimmed,
//   as on the desktop); off, the space with the most urgent agent comes first, then the one with
//   the newest activity. Spaces the sidebar doesn't know follow the known ones in that same
//   urgency order; agents in no space are always the last group.
// - "state": today's sections (Needs you, Done, Working, Idle).
// - "none": one flat list.
//
// Sort inside a group (ListOptions.sort), the same rule in every view:
// - "priority": pinned first, then the most urgent (Needs you, Done, Working, Idle), then (with
//   Match on) the higher space priority, then the newest. Inside a space all agents share its
//   priority and inside a section its urgency, so those steps only matter in the other views.
// - "recent": pinned first, then the newest activity of anyone in the family.
//
// Search looks at every workspace and ignores the idle and low-priority toggles: a search is
// for finding a thing that is hidden. The filter chips still apply (when the list shows them).

export type InboxFilter = "all" | "needs" | "unread";

export const FILTER_LABEL: Readonly<Record<InboxFilter, string>> = { all: "All", needs: "Needs you", unread: "Unread" };

export function passesFilter(a: AgentSummary, filter: InboxFilter): boolean {
  if (filter === "needs") return needsYou(a);
  if (filter === "unread") return a.unread;
  return true;
}

/** How a space's group looks, from the desktop's priority (only with Match on). */
export interface PriorityLook {
  /** Priority 1: the space's name in the error-text tint. */
  high: boolean;
  /** Priority below 0: the group at half opacity. */
  dim: boolean;
  /** Priority -2: an outlined grey avatar instead of the colored one. */
  outlined: boolean;
}

const PLAIN: PriorityLook = { high: false, dim: false, outlined: false };

export function priorityLook(space: SpaceInfo, matchMac: boolean): PriorityLook {
  if (!matchMac || !space.known) return PLAIN;
  return { high: space.priority > 0, dim: space.priority < 0, outlined: space.priority <= -2 };
}

export type InboxItem =
  | {
      type: "section";
      key: string;
      section: SectionId;
      title: string;
      /** Agents under this header whose own state belongs here. */
      count: number;
    }
  | {
      type: "space";
      key: string;
      space: SpaceInfo;
      look: PriorityLook;
      /** "3 agents", for screen readers only; the header shows no count. */
      label: string;
      count: number;
      /** A worktree's space right under its checkout's (Match on): drawn indented, with a branch
       *  glyph instead of the avatar, like on the desktop. */
      worktree: boolean;
    }
  | {
      type: "agent";
      key: string;
      agent: AgentSummary;
      space: SpaceInfo;
      look: PriorityLook;
      /** In a worktree space's group drawn under its checkout (indented with it). */
      worktree: boolean;
      /** 1 for a helper shown under its parent. */
      depth: 0 | 1;
      /** Shown although its parent's helpers are collapsed, because it needs you. */
      surfaced: boolean;
      /** The last helper row of its family (ends the indent guide). */
      lastHelper: boolean;
      match: SearchMatch | null;
    }
  | {
      type: "helpers";
      key: string;
      parent: string;
      look: PriorityLook;
      worktree: boolean;
      /** All helpers of the parent that are in the list. */
      total: number;
      /** Helpers not shown right now (collapsed and not surfaced). */
      hidden: number;
      collapsed: boolean;
    }
  | {
      /** A space as one row (the spaces view). */
      type: "spaceRow";
      key: string;
      space: SpaceInfo;
      look: PriorityLook;
      /** Right under its checkout's row (Match on): indented, a branch glyph for the avatar. */
      worktree: boolean;
      /** Its agents in the list, and how many of them are in each state (the rest are idle). */
      count: number;
      needs: number;
      done: number;
      working: number;
      /** How many are plain shells started from the phone. */
      shells: number;
      unread: number;
      /** The newest activity of any of them; null without agents. */
      newest: number | null;
      /** The one that most needs the person (its state is the row's dot); null without agents. */
      lead: AgentSummary | null;
    }
  | { type: "hibernated"; key: string; count: number };

export interface Inbox {
  items: InboxItem[];
  /** Indexes of the header items, for sticky headers. */
  stickyIndices: number[];
  /** Agents in the list after every filter and the search. */
  shown: number;
  /** Agents of the shown workspace left out by the idle and low-priority toggles. */
  hiddenByOptions: number;
  /** The workspace on screen ("both": everything). */
  workspace: WorkspaceChoice;
  /** Hibernated spaces of the shown workspace, newest first. */
  hibernated: HibernatedSpace[];
}

export interface InboxOptions {
  filter?: InboxFilter;
  query?: string;
  /** Parents whose helpers are folded away. */
  collapsed?: ReadonlySet<string>;
  sidebar?: Sidebar | null;
  list?: Partial<Omit<ListOptions, "show">> & { show?: Partial<ShowOptions> };
}

interface Family {
  head: AgentSummary;
  helpers: AgentSummary[];
  space: SpaceInfo;
  section: SectionId;
  /** The member that put the family in its section. */
  lead: AgentSummary;
  /** Newest `since` of any member. */
  newest: number;
}

/** Most urgent first (Needs you, Done, Working, Idle), then the newest. */
export const byUrgency = (a: AgentSummary, b: AgentSummary) => RANK[sectionOf(a)] - RANK[sectionOf(b)] || b.since - a.since;
const byNewest = (a: AgentSummary, b: AgentSummary) => b.since - a.since;

function resolveOptions(o: InboxOptions["list"]): ListOptions {
  return { ...DEFAULT_LIST_OPTIONS, ...o, show: { ...DEFAULT_LIST_OPTIONS.show, ...o?.show } };
}

/** Agents of the workspace the list shows (the header's summary and the chips count these). */
export function agentsInWorkspace(agents: readonly AgentSummary[], sidebar: Sidebar | null, list: Pick<ListOptions, "matchMac" | "workspace" | "base">): AgentSummary[] {
  const shown = shownWorkspace(sidebar, list);
  if (shown === "both") return [...agents];
  const index = new SpaceIndex(sidebar);
  return agents.filter((a) => inWorkspace(index.of(a), shown));
}

export interface WorkspaceCount {
  agents: number;
  /** Agents there that are blocked or in error. */
  needs: number;
}

/** Per workspace, for the switch. Agents in spaces the sidebar doesn't know count in both. */
export function workspaceCounts(agents: readonly AgentSummary[], sidebar: Sidebar | null): Record<Workspace, WorkspaceCount> {
  const index = new SpaceIndex(sidebar);
  const out: Record<Workspace, WorkspaceCount> = { default: { agents: 0, needs: 0 }, personal: { agents: 0, needs: 0 } };
  for (const a of agents) {
    const ws = index.of(a).workspace;
    for (const w of ["default", "personal"] as const) {
      if (ws !== null && ws !== w) continue;
      out[w].agents++;
      if (needsYou(a)) out[w].needs++;
    }
  }
  return out;
}

export function buildInbox(agents: readonly AgentSummary[], opts: InboxOptions = {}): Inbox {
  const o = resolveOptions(opts.list);
  // With the chips hidden no filter may hold the list in secret.
  const filter = o.show.chips ? (opts.filter ?? "all") : "all";
  const tokens = searchTokens(opts.query ?? "");
  const searching = tokens.length > 0;
  const collapsed = opts.collapsed ?? new Set<string>();
  const spacesOnly = o.view === "spaces" && !searching;
  const groupBy = o.view === "spaces" ? "space" : o.groupBy;
  const sidebar = opts.sidebar ?? null;
  const index = new SpaceIndex(sidebar);
  const workspace = shownWorkspace(sidebar, o);
  const spaceOf = new Map<string, SpaceInfo>();

  // 1. Who is in the list.
  const matches = new Map<string, SearchMatch | null>();
  let visible: AgentSummary[] = [];
  let hiddenByOptions = 0;
  for (const a of agents) {
    const space = index.of(a);
    spaceOf.set(a.terminal, space);
    if (!searching && !inWorkspace(space, workspace)) continue;
    if (!passesFilter(a, filter)) continue;
    if (searching) {
      const m = matchAgent(a, tokens);
      if (!m) continue;
      matches.set(a.terminal, m);
    } else if (!o.show.lowPriority && space.known && space.priority < 0) {
      hiddenByOptions++;
      continue;
    }
    visible.push(a);
  }
  // Idle agents go, except a parent whose helpers stay (they nest under it).
  if (!o.show.idle && !searching) {
    const busyParents = new Set(visible.filter((a) => a.parent && sectionOf(a) !== "idle").map((a) => a.parent!));
    const keep = visible.filter((a) => sectionOf(a) !== "idle" || (o.show.helpers && busyParents.has(a.terminal)));
    hiddenByOptions += visible.length - keep.length;
    visible = keep;
  }
  const space = (a: AgentSummary) => spaceOf.get(a.terminal)!;

  // 2. Families: a helper joins its parent when the parent is shown, else stands alone. Helpers
  // of helpers flatten into the top parent's family (herdr nests one level in practice).
  const byTerminal = new Map(visible.map((a) => [a.terminal, a]));
  const rootOf = (a: AgentSummary): AgentSummary => {
    if (!o.show.helpers) return a;
    const seen = new Set<string>([a.terminal]);
    let cur = a;
    while (cur.parent && byTerminal.has(cur.parent) && !seen.has(cur.parent)) {
      cur = byTerminal.get(cur.parent)!;
      seen.add(cur.terminal);
    }
    return cur;
  };
  const familyOf = new Map<string, Family>();
  for (const a of visible) {
    const root = rootOf(a);
    let fam = familyOf.get(root.terminal);
    if (!fam) {
      fam = { head: root, helpers: [], space: space(root), section: "idle", lead: root, newest: 0 };
      familyOf.set(root.terminal, fam);
    }
    if (a !== root) fam.helpers.push(a);
  }
  const families = [...familyOf.values()];
  for (const fam of families) {
    const members = [fam.head, ...fam.helpers];
    fam.helpers.sort(o.sort === "recent" ? byNewest : byUrgency);
    fam.lead = [...members].sort(byUrgency)[0]!;
    fam.section = sectionOf(fam.lead);
    fam.newest = Math.max(...members.map((m) => m.since));
  }

  const famOrder = (a: Family, b: Family): number => {
    const pinned = Number(b.head.pinned) - Number(a.head.pinned);
    if (pinned) return pinned;
    if (o.sort === "recent") return b.newest - a.newest || a.head.terminal.localeCompare(b.head.terminal);
    return (
      RANK[a.section] - RANK[b.section] ||
      (o.matchMac ? b.space.priority - a.space.priority : 0) ||
      b.lead.since - a.lead.since ||
      a.head.terminal.localeCompare(b.head.terminal)
    );
  };

  // 3. Rows.
  const items: InboxItem[] = [];
  const stickyIndices: number[] = [];
  const pushFamily = (fam: Family, look: (a: AgentSummary) => PriorityLook, worktree = false) => {
    const head = fam.head;
    items.push({ type: "agent", key: head.terminal, agent: head, space: space(head), look: look(head), worktree, depth: 0, surfaced: false, lastHelper: false, match: matches.get(head.terminal) ?? null });
    if (fam.helpers.length === 0) return;
    // A search shows every matching helper; folding would hide what was searched for.
    const folded = collapsed.has(head.terminal) && !searching;
    const shownHelpers = folded ? fam.helpers.filter(needsYou) : fam.helpers;
    items.push({ type: "helpers", key: `x:${head.terminal}`, parent: head.terminal, look: look(head), worktree, total: fam.helpers.length, hidden: fam.helpers.length - shownHelpers.length, collapsed: folded });
    shownHelpers.forEach((h, i) =>
      items.push({ type: "agent", key: h.terminal, agent: h, space: space(h), look: look(head), worktree, depth: 1, surfaced: folded, lastHelper: i === shownHelpers.length - 1, match: matches.get(h.terminal) ?? null }),
    );
  };
  const rowLook = (a: AgentSummary) => priorityLook(space(a), o.matchMac);
  // Spaces in the desktop's order (Match on), else the most urgent first, then the newest; spaces
  // the sidebar doesn't know after the known ones, agents in no space last.
  const spaceOrder =
    <G extends { space: SpaceInfo }>(urgency: (g: G) => number, newest: (g: G) => number) =>
    (a: G, b: G): number => {
      const last = Number(a.space === NO_SPACE) - Number(b.space === NO_SPACE);
      if (last) return last;
      if (o.matchMac) {
        const known = Number(b.space.known) - Number(a.space.known);
        if (known) return known;
        if (a.space.known) return a.space.order - b.space.order;
      }
      return urgency(a) - urgency(b) || newest(b) - newest(a) || a.space.name.localeCompare(b.space.name);
    };
  // Whether each space in turn is a worktree drawn under its checkout: the checkout is the last
  // space shown that isn't a worktree.
  const underCheckout = () => {
    let checkout: string | null = null;
    return (s: SpaceInfo): boolean => {
      const worktree = o.matchMac && s.worktreeOf !== null && s.worktreeOf === checkout;
      if (!worktree) checkout = s.worktreeOf === null ? s.key : null;
      return worktree;
    };
  };

  if (spacesOnly) {
    // By each agent's own space: a helper counts where it runs, not where its parent does.
    const groups = new Map<string, { space: SpaceInfo; members: AgentSummary[] }>();
    for (const a of visible) {
      const s = space(a);
      let g = groups.get(s.key);
      if (!g) groups.set(s.key, (g = { space: s, members: [] }));
      g.members.push(a);
    }
    if (filter === "all" && o.show.idle)
      for (const s of index.open()) {
        if (groups.has(s.key) || !inWorkspace(s, workspace) || (!o.show.lowPriority && s.priority < 0)) continue;
        groups.set(s.key, { space: s, members: [] });
      }
    const ordered = [...groups.values()].sort(
      spaceOrder(
        (g) => Math.min(ORDER.length, ...g.members.map((a) => RANK[sectionOf(a)])),
        (g) => Math.max(0, ...g.members.map((a) => a.since)),
      ),
    );
    const worktreeOf = underCheckout();
    for (const g of ordered) {
      const in_ = (s: SectionId) => g.members.filter((a) => sectionOf(a) === s).length;
      const lead = [...g.members].sort((a, b) => byUrgency(a, b) || a.terminal.localeCompare(b.terminal))[0] ?? null;
      items.push({
        type: "spaceRow",
        key: `r:${g.space.key}`,
        space: g.space,
        look: priorityLook(g.space, o.matchMac),
        worktree: worktreeOf(g.space),
        count: g.members.length,
        needs: in_("needs"),
        done: in_("done"),
        working: in_("working"),
        shells: g.members.filter(isShell).length,
        unread: g.members.filter((a) => a.unread).length,
        newest: g.members.length ? Math.max(...g.members.map((a) => a.since)) : null,
        lead,
      });
    }
  } else if (groupBy === "space") {
    const groups = new Map<string, { space: SpaceInfo; fams: Family[] }>();
    for (const fam of families) {
      let g = groups.get(fam.space.key);
      if (!g) groups.set(fam.space.key, (g = { space: fam.space, fams: [] }));
      g.fams.push(fam);
    }
    const ordered = [...groups.values()].sort(
      spaceOrder(
        (g) => Math.min(...g.fams.map((f) => RANK[f.section])),
        (g) => Math.max(...g.fams.map((f) => f.newest)),
      ),
    );
    const worktreeOf = underCheckout();
    for (const g of ordered) {
      const look = priorityLook(g.space, o.matchMac);
      const count = g.fams.reduce((n, f) => n + 1 + f.helpers.length, 0);
      const label = `${count} ${count === 1 ? "agent" : "agents"}`;
      const worktree = worktreeOf(g.space);
      stickyIndices.push(items.length);
      items.push({ type: "space", key: `s:${g.space.key}`, space: g.space, look, label, count, worktree });
      for (const fam of g.fams.sort(famOrder)) pushFamily(fam, () => look, worktree);
    }
  } else if (groupBy === "state") {
    for (const section of ORDER) {
      const fams = families.filter((f) => f.section === section).sort(famOrder);
      if (fams.length === 0) continue;
      // Agents that are in this section by their own state: a working parent pulled into "Needs
      // you" by its blocked helper doesn't count as needing you.
      const count = fams.reduce((n, f) => n + [f.head, ...f.helpers].filter((a) => sectionOf(a) === section).length, 0);
      stickyIndices.push(items.length);
      items.push({ type: "section", key: `h:${section}`, section, title: SECTION_TITLE[section], count });
      for (const fam of fams) pushFamily(fam, rowLook);
    }
  } else {
    for (const fam of families.sort(famOrder)) pushFamily(fam, rowLook);
  }

  const hibernated = (sidebar?.hibernated ?? []).filter((h) => workspace === "both" || h.workspace === workspace);
  if (o.show.hibernated && !searching && filter === "all" && hibernated.length > 0) items.push({ type: "hibernated", key: "hibernated", count: hibernated.length });

  return { items, stickyIndices, shown: visible.length, hiddenByOptions, workspace, hibernated };
}

/** Parents in `agents` that have at least one helper (to prune remembered fold state). */
export function parentsWithHelpers(agents: readonly AgentSummary[]): Set<string> {
  const terminals = new Set(agents.map((a) => a.terminal));
  const out = new Set<string>();
  for (const a of agents) if (a.parent && terminals.has(a.parent)) out.add(a.parent);
  return out;
}

export type { AgentState };

/**
 * The new list with every row that did not change swapped for its object from the last list. Every
 * agents frame rebuilds the inbox; with the rows' objects kept, a memoized row skips re-rendering
 * (and its swipe gesture and animated views with it) unless its own agent or place changed.
 */
export function keepUnchanged(prev: readonly InboxItem[] | null, next: InboxItem[]): InboxItem[] {
  if (!prev?.length) return next;
  const old = new Map(prev.map((i) => [i.key, i]));
  let kept = 0;
  const items = next.map((i) => {
    const o = old.get(i.key);
    if (!o || !sameItem(o, i)) return i;
    kept++;
    return o;
  });
  return kept === 0 ? next : items;
}

/** Same type and fields; a field's object (look, space, agent, match) may be a new one with the same values. */
function sameItem(a: InboxItem, b: InboxItem): boolean {
  const ka = Object.keys(a) as (keyof InboxItem)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x: unknown = a[k];
    const y: unknown = b[k];
    return x === y || shallowSame(x, y);
  });
}

function shallowSame(x: unknown, y: unknown): boolean {
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null || Array.isArray(x) || Array.isArray(y)) return false;
  const kx = Object.keys(x);
  if (kx.length !== Object.keys(y).length) return false;
  return kx.every((k) => (x as Record<string, unknown>)[k] === (y as Record<string, unknown>)[k]);
}

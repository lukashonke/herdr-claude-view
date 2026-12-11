// The List options sheet's settings, their defaults, and how older saved settings are read. No
// React Native here, so vitest covers it (prefs.ts persists them).
import type { Workspace } from "@/client/protocol";
import { readListWidth } from "../shell/listWidth";
import type { InboxFilter } from "./model";
import type { WorkspaceChoice } from "./spaces";

/** What a row of the list is: an agent, or a whole space (its agents are then a tap away). */
export type ListView = "agents" | "spaces";
export type GroupBy = "space" | "state" | "none";
export type SortBy = "priority" | "recent";
export type Density = "comfortable" | "compact";

export interface ShowOptions {
  /** Space color avatars (else: the program icon in rows, nothing before a space's name). */
  avatars: boolean;
  /** Branch and ahead/behind in space headers. */
  git: boolean;
  /** The start of the last reply on finished and idle rows (else just the state). */
  preview: boolean;
  /** Helpers nested under their parent (else every agent is its own row). */
  helpers: boolean;
  /** Agents with nothing going on. */
  idle: boolean;
  /** Spaces lowered on the desktop (priority below 0). */
  lowPriority: boolean;
  /** A folded "Hibernated" row at the end of the list. */
  hibernated: boolean;
  /** The All / Needs you / Unread chips above the list. Off: the list shows every agent. */
  chips: boolean;
}

export interface ListOptions {
  /** Desktop order and priority styling, and the shown workspace follows the desktop's. */
  matchMac: boolean;
  /** The phone's workspace choice (see spaces.ts shownWorkspace). */
  workspace: WorkspaceChoice;
  /** The desktop's workspace when `workspace` was picked while matching; null: no hold. */
  base: Workspace | null;
  view: ListView;
  /** How agent rows are grouped (the spaces view has no groups). */
  groupBy: GroupBy;
  sort: SortBy;
  density: Density;
  show: ShowOptions;
}

export const DEFAULT_LIST_OPTIONS: ListOptions = {
  matchMac: true,
  workspace: "default",
  base: null,
  view: "agents",
  groupBy: "space",
  sort: "priority",
  density: "comfortable",
  show: { avatars: true, git: true, preview: true, helpers: true, idle: true, lowPriority: true, hibernated: false, chips: false },
};

/** What is saved on the phone. */
export interface SavedPrefs extends ListOptions {
  /** Always "all" while the chips are hidden. */
  filter: InboxFilter;
  /** Parents whose helpers are folded away. */
  collapsed: string[];
  /** The wide layout's list width as dragged; null: never dragged (the default width). Clamped
   *  to the window when used, so it may be wider than the current window allows. */
  listWidth: number | null;
  /** The wide layout's list is put away (only while an agent is open). */
  listHidden: boolean;
}

export const PREFS_VERSION = 1;

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);

/**
 * Saved prefs of any version (or garbage) to the current shape. Version 0 had only the filter and
 * the folds; it opens grouped by space like a new install. Unknown or damaged values fall back to
 * their defaults one by one, so a bad field never costs the rest.
 */
export function readSavedPrefs(saved: unknown): SavedPrefs {
  const s = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const show = (s.show && typeof s.show === "object" ? s.show : {}) as Record<string, unknown>;
  const d = DEFAULT_LIST_OPTIONS;
  const chips = bool(show.chips, d.show.chips);
  return {
    // A filter picked before the chips could be hidden must not stay on unseen.
    filter: chips ? pick(s.filter, ["all", "needs", "unread"], "all") : "all",
    collapsed: Array.isArray(s.collapsed) ? s.collapsed.filter((p): p is string => typeof p === "string") : [],
    listWidth: readListWidth(s.listWidth),
    listHidden: bool(s.listHidden, false),
    matchMac: bool(s.matchMac, d.matchMac),
    workspace: pick(s.workspace, ["default", "personal", "both"], d.workspace),
    base: s.base === "default" || s.base === "personal" ? s.base : null,
    view: pick(s.view, ["agents", "spaces"], d.view),
    groupBy: pick(s.groupBy, ["space", "state", "none"], d.groupBy),
    sort: pick(s.sort, ["priority", "recent"], d.sort),
    density: pick(s.density, ["comfortable", "compact"], d.density),
    show: {
      avatars: bool(show.avatars, d.show.avatars),
      git: bool(show.git, d.show.git),
      preview: bool(show.preview, d.show.preview),
      helpers: bool(show.helpers, d.show.helpers),
      idle: bool(show.idle, d.show.idle),
      lowPriority: bool(show.lowPriority, d.show.lowPriority),
      hibernated: bool(show.hibernated, d.show.hibernated),
      chips,
    },
  };
}

/** A List options toggle flipped. Hiding the chips drops their filter, so the list never stays
 *  filtered out of sight. */
export function setShowOption(prefs: Pick<SavedPrefs, "show" | "filter">, key: keyof ShowOptions, value: boolean): Pick<SavedPrefs, "show" | "filter"> {
  return { show: { ...prefs.show, [key]: value }, filter: key === "chips" && !value ? "all" : prefs.filter };
}

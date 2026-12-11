// Which space an agent is in, as the desktop sidebar shows it, and which workspace the list shows.
// No React Native here, so vitest covers it.
//
// The bridge's `sidebar` frame names every open space with its color, workspace, priority and
// git state. When it is missing (an older bridge, or the Herdr app's state can't be read) or an
// agent's `spaceId` isn't in it, the space is known only by its name: it gets a color picked from
// that name, belongs to no workspace (it shows in every workspace), and has normal priority.
import type { AgentSummary, Sidebar, SpaceSummary, Workspace } from "@/client/protocol";
import { spaceColors } from "@/theme/tokens";

export type WorkspaceChoice = Workspace | "both";

export const WORKSPACE_LABEL: Readonly<Record<WorkspaceChoice, string>> = { default: "Default", personal: "Personal", both: "Both" };

export interface SpaceInfo {
  /** Stable id for list keys and remembered state: the desktop's id, else `name:<name>`, else `none`. */
  key: string;
  name: string;
  /** First letter, upper case, for the avatar. */
  letter: string;
  /** "#rrggbb". */
  color: string;
  /** Null: unknown to the sidebar, shown in every workspace. */
  workspace: Workspace | null;
  priority: SpaceSummary["priority"];
  git: SpaceSummary["git"];
  /** A worktree's space: the id of the space with the repo's main checkout (the desktop lists it
   *  right under that one, with a branch glyph instead of an avatar). */
  worktreeOf: string | null;
  /** Position in the desktop's order; unknown spaces come after every known one. */
  order: number;
  /** False for spaces known only by name, and for the "no space" group. */
  known: boolean;
}

/** The group for agents in no space at all. */
export const NO_SPACE: SpaceInfo = {
  key: "none",
  name: "No space",
  letter: "",
  color: spaceColors[0]!,
  workspace: null,
  priority: 0,
  git: null,
  worktreeOf: null,
  order: Number.MAX_SAFE_INTEGER,
  known: false,
};

/** One of the six avatar colors, the same for the same name on every launch. */
export function colorForName(name: string): string {
  let h = 0;
  for (const ch of name) h = (Math.imul(h, 31) + ch.codePointAt(0)!) | 0;
  return spaceColors[Math.abs(h) % spaceColors.length]!;
}

export function avatarLetter(name: string): string {
  return ([...name.trim()][0] ?? "?").toUpperCase();
}

/** Resolves agents to spaces. Build once per agents/sidebar change. */
export class SpaceIndex {
  private readonly byId = new Map<string, SpaceInfo>();
  private readonly byName = new Map<string, SpaceInfo>();

  constructor(readonly sidebar: Sidebar | null) {
    sidebar?.spaces.forEach((s, i) =>
      this.byId.set(s.id, {
        key: s.id,
        name: s.name,
        letter: avatarLetter(s.name),
        color: s.color,
        workspace: s.workspace,
        priority: s.priority,
        git: s.git,
        worktreeOf: s.worktreeOf,
        order: i,
        known: true,
      }),
    );
  }

  /** Every space the desktop has open, in its order, also those without agents. */
  open(): SpaceInfo[] {
    return [...this.byId.values()];
  }

  of(a: Pick<AgentSummary, "space" | "spaceId">): SpaceInfo {
    // `spaceId` is missing altogether from an older bridge's frames.
    const known = a.spaceId != null ? this.byId.get(a.spaceId) : undefined;
    if (known) return known;
    const name = a.space?.trim();
    if (!name) return NO_SPACE;
    let s = this.byName.get(name);
    if (!s) {
      s = { key: `name:${name}`, name, letter: avatarLetter(name), color: colorForName(name), workspace: null, priority: 0, git: null, worktreeOf: null, order: Number.MAX_SAFE_INTEGER - 1, known: false };
      this.byName.set(name, s);
    }
    return s;
  }
}

/**
 * What the desktop writes after a space's name: "repo · branch", then ahead/behind. Like there,
 * main and master are left out (nearly every space is on one), and so is a branch named like the
 * space (a worktree is named after its branch). The bridge sends `repo` only where it is shown.
 * Null when there is nothing to show.
 */
export function gitTail(space: Pick<SpaceInfo, "name" | "git">): { where: string; ahead: number; behind: number } | null {
  const g = space.git;
  if (!g) return null;
  const same = (s: string) => s.toLowerCase() === space.name.toLowerCase();
  const branch = g.branch === "main" || g.branch === "master" || same(g.branch) ? "" : g.branch;
  const where = [g.repo ?? "", branch].filter(Boolean).join(" · ");
  if (!where && !g.ahead && !g.behind) return null;
  return { where, ahead: g.ahead, behind: g.behind };
}

/** True when the phone can show one workspace at a time (the desktop uses Personal). */
export function hasWorkspaces(sidebar: Sidebar | null): sidebar is Sidebar {
  return !!sidebar?.workspaces;
}

/** In this workspace's list. Spaces unknown to the sidebar show in every workspace. */
export function inWorkspace(space: SpaceInfo, shown: WorkspaceChoice): boolean {
  return shown === "both" || space.workspace === null || space.workspace === shown;
}

/**
 * The phone's workspace choice. With "Match my Mac's sidebar" on, the list follows the desktop's
 * current workspace; a choice made on the phone holds while the desktop stays where it was when
 * the choice was made (`base`), and lapses when the desktop switches.
 */
export interface WorkspacePrefs {
  matchMac: boolean;
  workspace: WorkspaceChoice;
  /** The desktop's workspace when `workspace` was picked while matching; null: no hold. */
  base: Workspace | null;
}

/** The workspace the list shows. Without workspaces on the desktop: everything. */
export function shownWorkspace(sidebar: Sidebar | null, p: WorkspacePrefs): WorkspaceChoice {
  if (!hasWorkspaces(sidebar)) return "both";
  if (!p.matchMac) return p.workspace;
  return p.base === sidebar.current ? p.workspace : sidebar.current;
}

/** A pick on the phone (the switch or the List options sheet). */
export function pickWorkspace(sidebar: Sidebar | null, p: WorkspacePrefs, choice: WorkspaceChoice): WorkspacePrefs {
  if (!p.matchMac || !sidebar) return { ...p, workspace: choice, base: null };
  // Picking what the desktop shows anyway is no hold.
  if (choice === sidebar.current) return { ...p, workspace: choice, base: null };
  return { ...p, workspace: choice, base: sidebar.current };
}

/** Toggling "Match my Mac's sidebar": off keeps what is shown now as the phone's own choice;
 *  on drops any hold and follows the desktop. */
export function setMatchMac(sidebar: Sidebar | null, p: WorkspacePrefs, on: boolean): WorkspacePrefs {
  if (on) return { matchMac: true, workspace: p.workspace, base: null };
  return { matchMac: false, workspace: shownWorkspace(sidebar, p), base: null };
}

/** The desktop switched away from where a hold was made: the hold lapses (else it would come
 *  back if the desktop switched back). Returns `p` itself when nothing changes. */
export function lapseHold(sidebar: Sidebar | null, p: WorkspacePrefs): WorkspacePrefs {
  if (!p.matchMac || p.base === null || !sidebar || sidebar.current === p.base) return p;
  return { ...p, base: null };
}

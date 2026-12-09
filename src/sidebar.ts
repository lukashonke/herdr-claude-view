// The Herdr desktop sidebar's arrangement, for the phone's agent list: the app's spaces in order
// (`herdr-app ls`), their workspace, color, priority and hibernated spaces (the app's shared.json,
// as the owner's sidebar mod keeps them), and the git branch of the repo each space is in.
//
// Read only while a phone listens: `herdr-app ls` and shared.json every few seconds and on herdr
// events (about 10 ms), git only when its answer could have changed (the mod's triggers: a new
// place, a space that moved, an agent or program in it that stopped working) or once a minute.
// Every outside call runs async with a timeout, and one that never returns only loses its slot.

import { stat } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
import type { HerdrTerminal, Inbox } from "./agents.ts";
import type { HibernatedSpace, Sidebar, SpaceSummary, Workspace } from "./protocol.ts";
import { safely } from "./safe.ts";

const POLL = 3000; // herdr-app ls and shared.json, while someone listens
const SETTLE = 300; // after a herdr event, wait this long for more before reading
const CALL_TIMEOUT = 3000; // herdr-app ls, a git command
const GIT_FALLBACK = 60_000; // a repo's branch and ahead/behind are looked at again this often
const GIT_AT_ONCE = 2;
const MAX_PLACES = 64; // git is asked about at most this many folders
const MAX_SHARED = 8 * 1024 * 1024; // a bigger shared.json counts as unreadable

/** What the sidebar mod draws for a stored color name: one strong color per hue (honke-spaces). */
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" } as const;

/** A stored color as "#rrggbb": a hex color as it is, a name as the mod draws it, else its default. */
export function colorOf(c: unknown): string {
  if (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  return (typeof c === "string" && (MARK as Record<string, string>)[c]) || MARK.ansi6;
}

/** A space's priority from its `space.priority` entry: 0 once its `until` is past (the mod's `level`). */
export function priorityOf(v: unknown, now: number): SpaceSummary["priority"] {
  if (!v || typeof v !== "object") return 0;
  const { p, until } = v as { p?: unknown; until?: unknown };
  if (typeof until === "number" && now >= until) return 0;
  return p === -2 || p === -1 || p === 1 ? p : 0;
}

/** One space as `herdr-app ls` lists it. Only the fields used here. */
export interface AppSpace {
  id: string;
  name: string;
  folder?: string | null;
  machine?: string | null;
  tabs?: { terminals?: { terminal?: string }[] }[];
}

/** What git says about a place: branch and ahead/behind, and which repo it is in. */
export interface RepoGit {
  branch: string;
  ahead: number;
  behind: number;
  /** The repo's common git folder, the same for its checkout and every worktree. */
  repo: string;
  /** The repo's name: its checkout's folder name. */
  name: string;
  /** A worktree (not the main checkout). */
  linked: boolean;
}

/** The spaces on this machine from `herdr-app ls`'s output; null when it isn't that. */
export function appSpaces(ls: unknown): AppSpace[] | null {
  const spaces = (ls as { spaces?: unknown } | null)?.spaces;
  if (!Array.isArray(spaces)) return null;
  return spaces.filter((s): s is AppSpace => !!s && typeof s.id === "string" && typeof s.name === "string" && !s.machine);
}

/** The sidebar from the app's spaces, its shared.json and each space's git. Pure. Null when
 *  shared.json isn't an object (missing or broken). */
export function sidebarOf(spaces: AppSpace[], shared: unknown, gitOf: (id: string) => RepoGit | null, now: number): Sidebar | null {
  if (!shared || typeof shared !== "object" || Array.isArray(shared)) return null;
  const s = shared as Record<string, unknown>;
  const personal = new Set(Array.isArray(s["space.personal"]) ? s["space.personal"].filter((x) => typeof x === "string") : []);
  const workspace = (id: string): Workspace => (personal.has(id) ? "personal" : "default");
  const colors = obj(s["space.colors"]);
  const priority = obj(s["space.priority"]);
  const open = grouped(
    spaces.map((w) => ({ id: w.id, name: w.name, workspace: workspace(w.id), color: colorOf(colors[w.id]), priority: priorityOf(priority[w.id], now) })),
    gitOf,
  );
  const hibernated: HibernatedSpace[] = (Array.isArray(s["space.hibernated"]) ? s["space.hibernated"] : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof r.id === "string" && typeof r.name === "string" && !r.machine)
    .map((r) => ({
      id: r.id as string,
      name: r.name as string,
      workspace: workspace(r.id as string),
      color: colorOf(r.color),
      reason: typeof r.reason === "string" ? r.reason : "",
      at: typeof r.at === "number" ? r.at : 0,
    }))
    .sort((a, b) => b.at - a.at);
  return {
    spaces: open,
    hibernated,
    current: s["workspace.current"] === "personal" ? "personal" : "default",
    // Stock Herdr has no Personal workspace: only a space really in it turns the switch on.
    workspaces: open.some((w) => w.workspace === "personal") || hibernated.some((h) => h.workspace === "personal"),
  };
}

/**
 * The spaces as the sidebar mod lists them (its `ordered`): in the desktop's order, except that a
 * worktree's space goes right after the first space of its repo's main checkout in the same
 * workspace (the mod shows one workspace at a time). The repo's name shows only where the mod's
 * `gitTail` shows it: not for a worktree under its checkout, not when the space is named like it.
 */
function grouped(list: Omit<SpaceSummary, "git" | "worktreeOf">[], gitOf: (id: string) => RepoGit | null): SpaceSummary[] {
  const rows = list.map((w) => ({ w, g: gitOf(w.id) }));
  const key = (ws: string, repo: string) => JSON.stringify([ws, repo]);
  const mains = new Map<string, string>(); // workspace + repo -> the first space with its main checkout
  for (const { w, g } of rows) if (g && !g.linked && !mains.has(key(w.workspace, g.repo))) mains.set(key(w.workspace, g.repo), w.id);
  const under = (r: (typeof rows)[number]) => (r.g?.linked ? (mains.get(key(r.w.workspace, r.g.repo)) ?? null) : null);
  const out: SpaceSummary[] = [];
  const summary = (r: (typeof rows)[number], worktreeOf: string | null): SpaceSummary => {
    const g = r.g;
    const shown = !worktreeOf && g && g.name.toLowerCase() !== r.w.name.toLowerCase() ? g.name : null;
    return { ...r.w, git: g && { branch: g.branch, ahead: g.ahead, behind: g.behind, repo: shown }, worktreeOf };
  };
  for (const r of rows) {
    if (under(r)) continue;
    out.push(summary(r, null));
    if (r.g && !r.g.linked && mains.get(key(r.w.workspace, r.g.repo)) === r.w.id)
      for (const k of rows) if (under(k) === r.w.id) out.push(summary(k, r.w.id));
  }
  return out;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Where a space is now: its first terminal's folder (the program in front's), else where it was made. */
export function placeOf(w: AppSpace, terminal: (address: string) => HerdrTerminal | undefined): string | null {
  for (const tab of w.tabs ?? [])
    for (const t of tab.terminals ?? []) {
      const live = t.terminal ? terminal(t.terminal) : undefined;
      const cwd = live?.foreground?.cwd || live?.cwd;
      if (cwd) return cwd;
    }
  return w.folder || null;
}

/** `git status --porcelain=v2 --branch` output as branch and ahead/behind. */
export function parseStatus(out: string): { branch: string; ahead: number; behind: number } {
  const git = { branch: "", ahead: 0, behind: 0 };
  for (const line of out.split("\n")) {
    if (line.startsWith("# branch.head ")) git.branch = line.slice(14);
    else if (line.startsWith("# branch.ab ")) {
      const [a, b] = line.slice(12).split(" ");
      git.ahead = Math.abs(parseInt(a ?? "", 10)) || 0;
      git.behind = Math.abs(parseInt(b ?? "", 10)) || 0;
    }
  }
  return git;
}

/** A repo's identity from `git rev-parse --git-common-dir --show-toplevel` (the mod's rules). */
export function repoOf(common: string, top: string): { repo: string; name: string; linked: boolean } {
  const base = (p: string) => p.replace(/\/+$/, "").split("/").pop() ?? p;
  const name = common.endsWith("/.git") ? base(common.slice(0, -5)) : base(common).replace(/\.git$/, "");
  return { repo: common, name, linked: common !== `${top}/.git` };
}

/** A command's output, or null when it failed, couldn't start or took longer than `ms`. A process
 *  that ignores the kill (a dead mount) is left behind; the caller moves on. */
export async function run(argv: string[], opts: { cwd?: string; ms?: number } = {}): Promise<{ code: number; out: string; err: string } | null> {
  let p: ReturnType<typeof Bun.spawn<"ignore", "pipe", "pipe">>;
  try {
    p = Bun.spawn(argv, { cwd: opts.cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } });
  } catch {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      p.kill(9);
      resolve(null);
    }, opts.ms ?? CALL_TIMEOUT);
  });
  const done = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]).then(([out, err, code]) => ({ code, out, err }));
  try {
    return await Promise.race([done, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface GitEntry {
  git: RepoGit | null;
  checked: number;
  unsure: boolean; // git couldn't answer (not "not a repo"): asked again at the fallback
}

/** Each place's git, asked at most GIT_AT_ONCE at a time, each place once however often it is asked for. */
export class GitCache {
  private entries = new Map<string, GitEntry>();
  private pending = new Set<string>();
  private running = 0;
  constructor(private onDone: () => void, private ms = CALL_TIMEOUT) {}

  get(place: string): GitEntry | undefined {
    return this.entries.get(place);
  }

  has(place: string) {
    return this.entries.has(place);
  }

  /** The place and every other known one in the same repo. */
  sameRepo(place: string): string[] {
    const repo = this.entries.get(place)?.git?.repo;
    return repo ? [...this.entries].filter(([, e]) => e.git?.repo === repo).map(([k]) => k) : [place];
  }

  /** Places whose fallback is due. */
  stale(places: Iterable<string>, now: number): string[] {
    return [...places].filter((k) => {
      const e = this.entries.get(k);
      return e && (e.git || e.unsure) && now - e.checked > GIT_FALLBACK;
    });
  }

  /** Forget places no space is in any more. */
  keep(places: Set<string>) {
    for (const k of this.entries.keys()) if (!places.has(k)) this.entries.delete(k);
  }

  ask(places: Iterable<string>) {
    for (const k of places) this.pending.add(k);
    this.pump();
  }

  private pump() {
    while (this.running < GIT_AT_ONCE && this.pending.size) {
      const place = this.pending.values().next().value!;
      this.pending.delete(place);
      this.running++;
      void this.check(place)
        .catch(() => {})
        .finally(() => {
          this.running--;
          safely("sidebar git", this.onDone)();
          this.pump();
        });
    }
  }

  private async check(place: string) {
    const checked = Date.now();
    // No optional locks and no fsmonitor: nothing is written under .git (the mod's own call).
    const r = await run(["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--untracked-files=no"], { cwd: place, ms: this.ms });
    const old = this.entries.get(place);
    // Couldn't ask (timed out, didn't start): keep what it showed, ask again at the fallback.
    if (!r) return void this.entries.set(place, { git: old?.git ?? null, checked, unsure: true });
    if (r.code !== 0) {
      // Only git's own "no" is remembered as no repo; anything else is asked again later.
      this.entries.set(place, { git: null, checked, unsure: !/not a git repository/i.test(r.err) });
      return;
    }
    // The repo's own git folder names it; a worktree's top folder differs from its checkout's.
    const where = await run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd: place, ms: this.ms });
    const [repo, top] = where?.code === 0 ? where.out.trim().split("\n") : [];
    if (!repo || !top) return void this.entries.set(place, { git: old?.git ?? null, checked, unsure: true });
    this.entries.set(place, { git: { ...parseStatus(r.out), ...repoOf(repo, top) }, checked, unsure: false });
  }
}

type Listener = (sidebar: Sidebar | null) => void;

export interface SidebarOptions {
  /** The app's state folder: $HERDR_APP_HOME, default ~/.config/herdr-app. */
  appHome?: string;
  /** The command that prints the app's spaces. */
  ls?: string[];
  poll?: number;
  /** For herdr-app ls and each git command. */
  timeout?: number;
}

/** The sidebar, kept current while anyone subscribes; null while the app's state can't be read. */
export class SidebarSource {
  private listeners = new Set<Listener>();
  private value: Sidebar | null = null;
  private json = ""; // what listeners last got
  private read = false; // read at least once since the first subscriber came
  private reading = false;
  private again = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private settle: ReturnType<typeof setTimeout> | null = null;
  private offChange: (() => void) | null = null;
  private git: GitCache;
  private spaces: AppSpace[] = [];
  private shared: unknown = null;
  private at = new Map<string, string>(); // space -> its place at the last look
  private busy = new Map<string, boolean>(); // terminal -> working at the last look
  private sharedFile: string;
  private lsCommand: string[];
  private poll: number;
  private timeout: number;

  constructor(private inbox: Inbox, o: SidebarOptions = {}) {
    this.sharedFile = join(o.appHome ?? process.env.HERDR_APP_HOME ?? join(homedir(), ".config/herdr-app"), "shared.json");
    this.lsCommand = o.ls ?? ["herdr-app", "ls"];
    this.poll = o.poll ?? POLL;
    this.timeout = o.timeout ?? CALL_TIMEOUT;
    this.git = new GitCache(() => this.publish(), this.timeout);
  }

  /** `fn(sidebar)` once it has been read, then on every change, until the returned function is called. */
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    if (this.read) fn(this.value);
    if (!this.timer) this.start();
    return () => {
      this.listeners.delete(fn);
      if (!this.listeners.size) this.stop();
    };
  }

  private start() {
    this.timer = setInterval(safely("sidebar", () => this.refresh()), this.poll);
    // A herdr event (a terminal started, moved, stopped working) is a reason to look now.
    this.offChange = this.inbox.onChange(() => {
      if (this.settle) return;
      this.settle = setTimeout(safely("sidebar", () => ((this.settle = null), this.refresh())), SETTLE);
    });
    void this.refresh();
  }

  private stop() {
    if (this.timer) clearInterval(this.timer), (this.timer = null);
    if (this.settle) clearTimeout(this.settle), (this.settle = null);
    this.offChange?.();
    this.offChange = null;
    this.read = false;
    this.json = "";
  }

  /** Reads the app's state once (one read at a time; a call meanwhile reads again after). */
  async refresh(): Promise<void> {
    if (this.reading) return void (this.again = true);
    this.reading = true;
    try {
      do {
        this.again = false;
        const [ls, shared] = await Promise.all([run(this.lsCommand, { ms: this.timeout }), this.readShared()]);
        const spaces = ls?.code === 0 ? appSpaces(parse(ls.out)) : null;
        this.spaces = spaces ?? [];
        this.shared = spaces ? shared : null; // no app: no sidebar
        this.inbox.setSpaces?.(new Map(this.spaces.flatMap((w) => (w.tabs ?? []).flatMap((t) => (t.terminals ?? []).flatMap((x) => (x.terminal ? [[x.terminal, w.id] as const] : []))))));
        this.askGit();
        this.read = true;
        this.publish();
      } while (this.again && this.listeners.size);
    } catch (err) {
      console.error("sidebar:", err);
    } finally {
      this.reading = false;
    }
  }

  private async readShared(): Promise<unknown> {
    try {
      const st = await stat(this.sharedFile);
      if (!st.isFile() || st.size > MAX_SHARED) return null;
      return parse(await Bun.file(this.sharedFile).text());
    } catch {
      return null;
    }
  }

  /** The mod's triggers: a new place, a space that moved, a terminal that stopped working, the fallback. */
  private askGit() {
    const now = Date.now();
    const at = new Map<string, string>();
    for (const w of this.spaces) {
      const place = placeOf(w, (a) => this.inbox.terminal(a));
      if (place && at.size < MAX_PLACES) at.set(w.id, place);
    }
    const places = new Set(at.values());
    const due = new Set([...places].filter((k) => !this.git.has(k)));
    for (const [id, k] of at) if (this.at.has(id) && this.at.get(id) !== k) due.add(k);
    const busy = new Map<string, boolean>();
    for (const w of this.spaces)
      for (const tab of w.tabs ?? [])
        for (const x of tab.terminals ?? []) {
          const t = x.terminal ? this.inbox.terminal(x.terminal) : undefined;
          if (!t) continue;
          busy.set(t.address, t.status?.state === "working");
          const place = at.get(w.id);
          if (place && this.busy.get(t.address) && !busy.get(t.address)) for (const k of this.git.sameRepo(place)) if (places.has(k)) due.add(k);
        }
    for (const k of this.git.stale(places, now)) due.add(k);
    this.at = at;
    this.busy = busy;
    this.git.keep(places);
    if (due.size) this.git.ask(due);
  }

  private publish() {
    if (!this.read) return;
    this.value = this.shared === null ? null : sidebarOf(this.spaces, this.shared, (id) => this.git.get(this.at.get(id) ?? "")?.git ?? null, Date.now());
    const json = JSON.stringify(this.value);
    if (json === this.json) return;
    this.json = json;
    for (const fn of this.listeners) safely("sidebar", fn)(this.value);
  }
}

const parse = (s: string): unknown => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

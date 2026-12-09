// Which Claude session runs in a Herdr terminal. In order: the SessionStart hook's mapping when the
// hook ran for the Claude process now in the terminal (it follows /clear), else that process's own
// file in <config>/sessions, else the hook's last mapping, else a guess (the newest transcript in
// the terminal's project folder). A machine can have several Claude config folders (one per
// account: ~/.claude, ~/.claude-personal, or any $CLAUDE_CONFIG_DIR), so every one is searched.

import { readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const STATE_DIR = process.env.HERDR_CLAUDE_VIEW_STATE ?? join(homedir(), ".local/state/herdr-claude-view");
/** For development: read every transcript from this one folder instead. */
const PROJECTS = process.env.HERDR_CLAUDE_VIEW_PROJECTS;

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

let dirsCache: { at: number; dirs: string[] } | null = null;

/** Claude Code's config folders: ~/.claude, every ~/.claude-*, and this process's $CLAUDE_CONFIG_DIR. */
export function claudeDirs(home = homedir(), extra = process.env.CLAUDE_CONFIG_DIR): string[] {
  const cached = home === homedir() && dirsCache && Date.now() - dirsCache.at < 10_000;
  if (cached) return dirsCache!.dirs;
  let names: string[] = [];
  try {
    names = readdirSync(home).filter((n) => /^\.claude(-.+)?$/.test(n));
  } catch {}
  const dirs = [...new Set([...names.sort().map((n) => join(home, n)), ...(extra ? [extra] : [])])].filter(isDir);
  if (home === homedir()) dirsCache = { at: Date.now(), dirs };
  return dirs;
}

const projectsOf = (dir: string) => PROJECTS ?? join(dir, "projects");

/** A terminal address or name as hc takes it; never a leading "-", which a CLI could read as an option. */
export const validTerminal = (id: string) => /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(id);

export interface Session {
  path: string;
  sessionId: string;
  cwd: string;
  guess: boolean;
  at?: number; // mapping: when the hook wrote it; live: when the process started (ms)
}

export interface TerminalInfo {
  address: string;
  agent?: string;
  cwd?: string;
  name?: string;
  where?: string;
  status?: string;
  foregroundCwd?: string;
  foregroundPid?: number;
}

export function mapping(terminal: string): Session | null {
  try {
    const m = JSON.parse(readFileSync(join(STATE_DIR, "terminals", `${terminal}.json`), "utf8"));
    if (typeof m.transcript_path !== "string") return null;
    const at = Date.parse(m.updated_at ?? "") || 0;
    return { path: m.transcript_path, sessionId: String(m.session_id ?? ""), cwd: String(m.cwd ?? ""), guess: false, at };
  } catch {
    return null;
  }
}

/** The session a running Claude Code process reports in <config>/sessions/<pid>.json. */
export function liveSession(pid: number, dirs = claudeDirs()): Session | null {
  // The process's own folder when its environment can be read: a stale file of an ended process
  // that had the same pid can sit in another folder.
  const own = processConfigDir(pid);
  for (const dir of own ? [own] : dirs) {
    try {
      const s = JSON.parse(readFileSync(join(dir, "sessions", `${pid}.json`), "utf8"));
      // The id becomes a file name: a UUID, never a path.
      if (typeof s.sessionId !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(s.sessionId) || typeof s.cwd !== "string") continue;
      const path = join(projectsOf(dir), projectSlug(s.cwd), `${s.sessionId}.jsonl`);
      return { path, sessionId: s.sessionId, cwd: s.cwd, guess: false, at: Number(s.startedAt) || 0 };
    } catch {}
  }
  return null;
}

const envDirs = new Map<number, { started: string; dir: string | null; checked: number }>();
const RECHECK = 10_000; // how often a cached pid's start time is checked (a pid can be reused)

/** A running process's Claude config folder: its $CLAUDE_CONFIG_DIR, else ~/.claude. Null when its
 *  environment can't be read. Cached per pid and process start time. */
function processConfigDir(pid: number): string | null {
  const now = Date.now();
  const hit = envDirs.get(pid);
  if (hit && now - hit.checked < RECHECK) return hit.dir;
  const started = ps(["-p", String(pid), "-o", "lstart="]);
  if (hit && started && hit.started === started) return (hit.checked = now), hit.dir;
  let dir: string | null = null;
  // `ps -ww` prints the command line, `ps eww` the same followed by the environment (same user only).
  const argv = ps(["-ww", "-p", String(pid), "-o", "command="]);
  const all = ps(["eww", "-p", String(pid), "-o", "command="]);
  if (started && argv && all) dir = configDirOf(argv, all);
  if (envDirs.size > 500) envDirs.clear();
  envDirs.set(pid, { started: started ?? "", dir, checked: now });
  return dir;
}

function ps(args: string[]): string | null {
  try {
    const p = Bun.spawnSync(["ps", ...args], { stderr: "ignore" });
    const out = p.stdout.toString().replace(/\n+$/, "");
    return p.exitCode === 0 && out.trim() ? out : null;
  } catch {
    return null;
  }
}

/** $CLAUDE_CONFIG_DIR (else ~/.claude) from `ps eww`'s output, given the command line alone: only
 *  what follows the command line is the environment, so an argument can't pose as the variable.
 *  A value runs to the next ` NAME=`, so a folder with spaces in its name works. Null when the
 *  environment isn't there (another user's process). */
export function configDirOf(argv: string, all: string, home = homedir()): string | null {
  if (!all.startsWith(argv) || all.length === argv.length) return null;
  const env = all.slice(argv.length);
  const m = env.match(/ CLAUDE_CONFIG_DIR=(.*?)(?= [A-Za-z_][A-Za-z0-9_]*=|$)/);
  return m ? m[1]! || join(home, ".claude") : join(home, ".claude");
}

export function pickSession(terminal: string, info: TerminalInfo | null, current: Session | null): Session | null {
  const m = mapping(terminal);
  const live = info?.foregroundPid ? liveSession(info.foregroundPid) : null;
  if (m && live) return (m.at ?? 0) >= (live.at ?? 0) - 1000 ? m : live;
  if (m || live) return m ?? live;
  // A guess stays put once made, so other sessions in the same folder don't steal the view.
  if (current?.guess) return current;
  const cwd = info?.foregroundCwd ?? info?.cwd;
  return cwd ? newestTranscript(cwd) : null;
}

/** Claude Code's project folder name: the cwd with every non-alphanumeric character as "-". */
export const projectSlug = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

export function newestTranscript(cwd: string, dirs = claudeDirs()): Session | null {
  let best: { path: string; mtime: number; dir: string } | null = null;
  for (const dir of PROJECTS ? [PROJECTS] : dirs.map(projectsOf)) {
    const folder = join(dir, projectSlug(cwd));
    try {
      for (const f of readdirSync(folder)) {
        if (!f.endsWith(".jsonl")) continue;
        const path = join(folder, f);
        const mtime = statSync(path).mtimeMs;
        if (!best || mtime > best.mtime) best = { path, mtime, dir: folder };
      }
    } catch {}
  }
  return best && { path: best.path, sessionId: best.path.slice(best.dir.length + 1, -6), cwd, guess: true };
}

async function hc(args: string[]): Promise<any> {
  try {
    const p = Bun.spawn(["hc", ...args], { stdout: "pipe", stderr: "ignore" });
    const timer = setTimeout(() => p.kill(), 3000);
    const out = await new Response(p.stdout).text();
    clearTimeout(timer);
    return JSON.parse(out);
  } catch {
    return null;
  }
}

export async function terminalInfo(terminal: string): Promise<TerminalInfo | null> {
  const t = await hc(["get", "--json", "--", terminal]);
  if (!t) return null;
  return {
    address: t.address,
    cwd: t.cwd,
    foregroundCwd: t.foreground?.cwd,
    foregroundPid: t.foreground?.pid,
    where: t.labels?.where,
    status: t.status?.state,
    agent: t.status?.app,
  };
}

export async function listTerminals(): Promise<TerminalInfo[]> {
  const r = await hc(["ls", "--json"]);
  return Array.isArray(r?.terminals) ? r.terminals : [];
}

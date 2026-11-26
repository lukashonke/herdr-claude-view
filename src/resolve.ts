// Which Claude session runs in a Herdr terminal. In order: the SessionStart hook's mapping when the
// hook ran for the Claude process now in the terminal (it follows /clear), else that process's own
// file in ~/.claude/sessions, else the hook's last mapping, else a guess (the newest transcript in
// the terminal's project folder).

import { readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const STATE_DIR = process.env.HERDR_CLAUDE_VIEW_STATE ?? join(homedir(), ".local/state/herdr-claude-view");
const CLAUDE = join(homedir(), ".claude");
const PROJECTS = process.env.HERDR_CLAUDE_VIEW_PROJECTS ?? join(CLAUDE, "projects");

export const validTerminal = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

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

/** The session a running Claude Code process reports in ~/.claude/sessions/<pid>.json. */
function liveSession(pid: number): Session | null {
  try {
    const s = JSON.parse(readFileSync(join(CLAUDE, "sessions", `${pid}.json`), "utf8"));
    if (typeof s.sessionId !== "string" || typeof s.cwd !== "string") return null;
    const path = join(PROJECTS, projectSlug(s.cwd), `${s.sessionId}.jsonl`);
    return { path, sessionId: s.sessionId, cwd: s.cwd, guess: false, at: Number(s.startedAt) || 0 };
  } catch {
    return null;
  }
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

export function newestTranscript(cwd: string): Session | null {
  const dir = join(PROJECTS, projectSlug(cwd));
  let best: { path: string; mtime: number } | null = null;
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const path = join(dir, f);
      const mtime = statSync(path).mtimeMs;
      if (!best || mtime > best.mtime) best = { path, mtime };
    }
  } catch {
    return null;
  }
  return best && { path: best.path, sessionId: best.path.slice(dir.length + 1, -6), cwd, guess: true };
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
  const t = await hc(["get", terminal, "--json"]);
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

// Which Claude session runs in a Herdr terminal: the SessionStart hook's mapping file, or for a
// session older than the hook, a guess (the newest transcript in the terminal's project folder).

import { readdirSync, readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const STATE_DIR = process.env.HERDR_CLAUDE_VIEW_STATE ?? join(homedir(), ".local/state/herdr-claude-view");
const PROJECTS = process.env.HERDR_CLAUDE_VIEW_PROJECTS ?? join(homedir(), ".claude/projects");

export const validTerminal = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export interface Session {
  path: string;
  sessionId: string;
  cwd: string;
  guess: boolean;
}

export interface TerminalInfo {
  address: string;
  agent?: string;
  cwd?: string;
  name?: string;
  where?: string;
  status?: string;
}

export function mapping(terminal: string): Session | null {
  try {
    const m = JSON.parse(readFileSync(join(STATE_DIR, "terminals", `${terminal}.json`), "utf8"));
    if (typeof m.transcript_path !== "string") return null;
    return { path: m.transcript_path, sessionId: String(m.session_id ?? ""), cwd: String(m.cwd ?? ""), guess: false };
  } catch {
    return null;
  }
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

export async function terminalInfo(terminal: string): Promise<(TerminalInfo & { foregroundCwd?: string }) | null> {
  const t = await hc(["get", terminal, "--json"]);
  if (!t) return null;
  return {
    address: t.address,
    cwd: t.cwd,
    foregroundCwd: t.foreground?.cwd,
    where: t.labels?.where,
    status: t.status?.state,
    agent: t.status?.app,
  };
}

export async function listTerminals(): Promise<TerminalInfo[]> {
  const r = await hc(["ls", "--json"]);
  return Array.isArray(r?.terminals) ? r.terminals : [];
}

// Terminals started from the phone in the demo (POST /m/terminals on the bridge): a plain shell
// row that shows up a moment after the answer, its screen, and Claude Code starting in it when
// the Run line asks for it.
import type { AgentSummary, Screen, SpaceSummary } from "../protocol";

/** From the answer to the shell's row in the agents list (the bridge: the next agents frame). */
export const SHELL_ARRIVES_MS = 900;
/** From the row to Claude Code having started in it, when the Run line starts it. */
export const CLAUDE_STARTS_MS = 2500;

/** The first free address after the demo's own (t13, t14, …), also past ids handed out whose
 *  row hasn't arrived yet. */
export function nextShellId(agents: readonly AgentSummary[], handedOut: ReadonlySet<string>): string {
  const used = new Set([...agents.map((a) => a.terminal), ...handedOut]);
  let n = 13;
  while (used.has(`t${n}`)) n++;
  return `t${n}`;
}

/** The row of a shell just started in `space`, in the folder of the space's other terminals.
 *  Titled as the bridge does: its name, else its folder's name. */
export function shellAgent(terminal: string, space: SpaceSummary, agents: readonly AgentSummary[], name: string | undefined, now: number): AgentSummary {
  const cwd = agents.find((a) => a.spaceId === space.id && a.cwd)?.cwd ?? `/Users/demo/${space.name}`;
  return {
    terminal,
    program: "shell",
    chat: false,
    title: name ?? (cwd.split("/").filter(Boolean).pop() || space.name),
    space: space.name,
    spaceId: space.id,
    tab: name ?? null,
    cwd,
    state: "idle",
    kind: null,
    msg: null,
    since: now,
    parent: null,
    unread: false,
    pinned: false,
    preview: null,
  };
}

/** Whether a Run line starts Claude Code. */
export function startsClaude(run: string | undefined): boolean {
  return !!run && /^claude(\s|$)/.test(run.trim());
}

/** A shell's screen: its prompt, the lines typed into it, and Claude Code's welcome once it runs. */
export function shellScreen(agent: AgentSummary, typed: readonly string[]): Screen {
  const prompt = `demo@demo-mac ${(agent.cwd ?? "~").replace(/^\/Users\/demo/, "~")} % `;
  const rows = ["Last login: today on ttys004", ...typed.map((t) => prompt + t)];
  if (agent.program === "claude-code") {
    const rule = "─".repeat(64);
    rows.push("", "✻ Welcome to Claude Code", "", `  cwd: ${agent.cwd ?? "~"}`, "", rule, "❯ ", rule, "  ? for shortcuts");
  } else rows.push(prompt);
  const cols = Math.max(...rows.map((r) => r.length), 64);
  while (rows.length < 24) rows.push("");
  return { text: rows.join("\n"), cols, rows: rows.length };
}

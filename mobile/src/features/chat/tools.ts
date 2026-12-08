// How tool calls read in the chat: a one-line title per call, a summary per group of calls, and
// the line diff of an edit. Carried over from the desktop page (web/app.ts) so both views name
// the same call the same way. Pure: no React Native imports, tested in tools.test.ts.
import type { Block } from "@/client/protocol";
import type { ToolResult } from "@/state/session";

export type ToolBlock = Extract<Block, { kind: "tool" }>;
export type ThinkingBlock = Extract<Block, { kind: "thinking" }>;

/** The families a call belongs to, for icons and group summaries. */
export type ToolKind = "command" | "read" | "edit" | "search" | "web" | "skill" | "todo" | "message" | "agent" | "tool";

export function kindOf(name: string): ToolKind {
  if (/^(Bash|BashOutput|KillShell|KillBash|TaskOutput|TaskStop)$/.test(name)) return "command";
  if (name === "Read") return "read";
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) return "edit";
  if (/^(Grep|Glob|LS)$/.test(name)) return "search";
  if (/^(WebFetch|WebSearch)$/.test(name)) return "web";
  if (name === "Skill") return "skill";
  if (/^(TodoWrite|TaskCreate|TaskUpdate|TaskList)$/.test(name)) return "todo";
  if (name === "SendMessage") return "message";
  if (isAgent(name)) return "agent";
  return "tool";
}

export const isAgent = (name: string) => name === "Agent" || name === "Task";

const KINDS: Record<ToolKind, { one: string; many: (n: number) => string }> = {
  command: { one: "ran a command", many: (n) => `ran ${n} commands` },
  read: { one: "read a file", many: (n) => `read ${n} files` },
  edit: { one: "edited a file", many: (n) => `edited ${n} files` },
  search: { one: "searched the code", many: (n) => `searched ${n} times` },
  web: { one: "looked something up online", many: (n) => `made ${n} web lookups` },
  skill: { one: "loaded a skill", many: (n) => `loaded ${n} skills` },
  todo: { one: "updated the task list", many: () => "updated the task list" },
  message: { one: "sent a message", many: (n) => `sent ${n} messages` },
  agent: { one: "ran a subagent", many: (n) => `ran ${n} subagents` },
  tool: { one: "used a tool", many: (n) => `used ${n} tools` },
};

/** First line of a value, cut to `n` characters. */
export function short(s: unknown, n = 140): string {
  const t = String(s ?? "").split("\n")[0]!.trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** A path relative to the session's folder, or with the home folder as `~`. */
export function rel(p: unknown, cwd: string | null | undefined): string {
  const s = String(p ?? "");
  return cwd && s.startsWith(cwd + "/") ? s.slice(cwd.length + 1) : s.replace(/^\/Users\/[^/]+/, "~");
}

/** A path as [file name, folder]: the name is what you scan for, the folder can be cut. */
export function splitPath(p: unknown, cwd: string | null | undefined): [string, string] {
  const r = rel(p, cwd);
  const k = r.lastIndexOf("/");
  return k < 0 ? [r, ""] : [r.slice(k + 1), r.slice(0, k)];
}

export interface ToolLine {
  /** The verb: "Ran", "Read", "Edited". */
  verb: string;
  /** What it acted on: a command, a file name, a pattern. */
  target: string;
  /** Show the target in monospace (commands, paths, patterns). */
  mono: boolean;
  /** A faint extra: the file's folder. */
  detail?: string;
}

const VERBS: Record<string, string> = {
  Bash: "Ran",
  BashOutput: "Read output of",
  KillShell: "Stopped",
  Read: "Read",
  Edit: "Edited",
  MultiEdit: "Edited",
  Write: "Wrote",
  NotebookEdit: "Edited",
  Grep: "Searched for",
  Glob: "Listed",
  LS: "Listed",
  WebFetch: "Fetched",
  WebSearch: "Searched the web for",
  Skill: "Loaded skill",
  TodoWrite: "Updated the task list",
  SendMessage: "Sent a message to",
  Agent: "Ran subagent",
  Task: "Ran subagent",
};

/** The one-line description of a call. */
export function describeTool(b: ToolBlock, cwd?: string | null): ToolLine {
  const i = b.input as Record<string, unknown>;
  const verb = VERBS[b.name];
  switch (b.name) {
    case "Bash":
      return { verb: verb!, target: short(i.command, 200), mono: true };
    case "Read": {
      const range = i.offset ? `:${i.offset}${i.limit ? `–${Number(i.offset) + Number(i.limit)}` : ""}` : "";
      const [name, dir] = splitPath(i.file_path, cwd);
      return { verb: verb!, target: name + range, mono: true, detail: dir || undefined };
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      const [name, dir] = splitPath(i.file_path ?? i.notebook_path, cwd);
      return { verb: verb!, target: name, mono: true, detail: dir || undefined };
    }
    case "Grep":
      return { verb: verb!, target: short(i.pattern, 80), mono: true, detail: i.path ? rel(i.path, cwd) : undefined };
    case "Glob":
    case "LS":
      return { verb: verb!, target: short(i.pattern ?? i.path), mono: true };
    case "WebFetch":
      return { verb: verb!, target: short(i.url), mono: true };
    case "WebSearch":
      return { verb: verb!, target: short(i.query), mono: false };
    case "Skill":
      return { verb: verb!, target: short(i.skill), mono: true };
    case "TodoWrite":
      return { verb: verb!, target: "", mono: false };
    case "SendMessage":
      return { verb: verb!, target: short(i.to ?? i.recipient), mono: false };
    case "Agent":
    case "Task":
      return { verb: verb!, target: short(i.description || i.prompt), mono: false };
  }
  const m = b.name.match(/^mcp__(.+?)__(.+)$/);
  const label = m ? `${m[1]!.replace(/^(claude_ai_|plugin_[^_]+_)/, "")} · ${m[2]}` : b.name;
  const first = Object.values(i).find((v) => typeof v === "string" && v.trim());
  return { verb: label, target: short(first, 120), mono: false };
}

/** "Read cart.ts", "Ran npm test": the call as one phrase. */
export function toolTitle(b: ToolBlock, cwd?: string | null): string {
  const d = describeTool(b, cwd);
  return d.target ? `${d.verb} ${d.target}` : d.verb;
}

/**
 * One line for a run of calls and thoughts: "Thought for 4s, read 3 files, ran 2 commands".
 * A single call reads as its title ("Edited totals.ts").
 */
export function groupSummary(tools: readonly ToolBlock[], thoughts: readonly ThinkingBlock[], cwd?: string | null): string {
  const parts: string[] = [];
  if (thoughts.length) {
    const ms = thoughts.reduce((s, t) => s + (t.ms ?? 0), 0);
    parts.push(ms >= 1000 ? `thought for ${Math.round(ms / 1000)}s` : "thought");
  }
  if (tools.length === 1) {
    const title = toolTitle(tools[0]!, cwd);
    parts.push(parts.length ? title.charAt(0).toLowerCase() + title.slice(1) : title);
  }
  else {
    const counts = new Map<ToolKind, number>();
    for (const t of tools) counts.set(kindOf(t.name), (counts.get(kindOf(t.name)) ?? 0) + 1);
    for (const [k, n] of counts) parts.push(n === 1 ? KINDS[k].one : KINDS[k].many(n));
  }
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The kind that names a group's icon: the most frequent one, edits winning ties. */
export function dominantKind(tools: readonly ToolBlock[]): ToolKind | "thinking" {
  if (!tools.length) return "thinking";
  const counts = new Map<ToolKind, number>();
  for (const t of tools) counts.set(kindOf(t.name), (counts.get(kindOf(t.name)) ?? 0) + 1);
  let best: ToolKind = "tool";
  let n = 0;
  for (const [k, c] of counts) if (c > n || (c === n && k === "edit")) (best = k), (n = c);
  return best;
}

// ------------------------------------------------------------------ diffs

export type DiffLine = { sign: " " | "+" | "-"; text: string };

/** Line diff of two strings (LCS). Edit-sized inputs only: big ones fall back to all-out, all-in. */
export function diffLines(a: string, b: string): DiffLine[] {
  const split = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []);
  const x = split(a);
  const y = split(b);
  const n = x.length;
  const m = y.length;
  if (n * m > 1_000_000)
    return [...x.map((text): DiffLine => ({ sign: "-", text })), ...y.map((text): DiffLine => ({ sign: "+", text }))];
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) t[i]![j] = x[i] === y[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) out.push({ sign: " ", text: x[i++]! }), j++;
    else if (t[i + 1]![j]! >= t[i]![j + 1]!) out.push({ sign: "-", text: x[i++]! });
    else out.push({ sign: "+", text: y[j++]! });
  }
  while (i < n) out.push({ sign: "-", text: x[i++]! });
  while (j < m) out.push({ sign: "+", text: y[j++]! });
  return out;
}

export type DiffRow = DiffLine | { sign: "gap"; count: number };

/** A diff with long unchanged stretches cut to 3 lines of context around each change. */
export function diffRows(a: string, b: string, context = 3): DiffRow[] {
  const d = diffLines(a, b);
  const rows: DiffRow[] = [];
  for (let k = 0; k < d.length; ) {
    if (d[k]!.sign !== " ") {
      rows.push(d[k++]!);
      continue;
    }
    let e = k;
    while (e < d.length && d[e]!.sign === " ") e++;
    const head = k === 0 ? 0 : context;
    const tail = e === d.length ? 0 : context;
    if (e - k > head + tail + 1) {
      rows.push(...d.slice(k, k + head), { sign: "gap", count: e - k - head - tail }, ...d.slice(e - tail, e));
    } else rows.push(...d.slice(k, e));
    k = e;
  }
  return rows;
}

/** Lines added and removed by an Edit, MultiEdit or Write; null for other calls. */
export function editStats(b: ToolBlock): { add: number; del: number } | null {
  const i = b.input as Record<string, unknown>;
  const count = (a: string, c: string) => {
    const d = diffLines(a, c);
    return { add: d.filter((l) => l.sign === "+").length, del: d.filter((l) => l.sign === "-").length };
  };
  if (b.name === "Edit") return count(String(i.old_string ?? ""), String(i.new_string ?? ""));
  if (b.name === "MultiEdit" && Array.isArray(i.edits))
    return (i.edits as Record<string, unknown>[]).reduce<{ add: number; del: number }>(
      (acc, e) => {
        const s = count(String(e.old_string ?? ""), String(e.new_string ?? ""));
        return { add: acc.add + s.add, del: acc.del + s.del };
      },
      { add: 0, del: 0 },
    );
  if (b.name === "Write") return count("", String(i.content ?? ""));
  return null;
}

/** The edits a call makes, as old/new pairs (Edit: one, MultiEdit: several, Write: from nothing). */
export function editPairs(b: ToolBlock): { old: string; new: string }[] {
  const i = b.input as Record<string, unknown>;
  if (b.name === "Edit") return [{ old: String(i.old_string ?? ""), new: String(i.new_string ?? "") }];
  if (b.name === "MultiEdit" && Array.isArray(i.edits))
    return (i.edits as Record<string, unknown>[]).map((e) => ({ old: String(e.old_string ?? ""), new: String(e.new_string ?? "") }));
  if (b.name === "Write") return [{ old: "", new: String(i.content ?? "") }];
  return [];
}

/** A successful edit's result ("The file has been updated") says nothing the diff doesn't. */
export function resultWorthShowing(b: ToolBlock, r: ToolResult | undefined): boolean {
  if (!r) return false;
  if (/^(Edit|MultiEdit|Write)$/.test(b.name) && !r.isError) return false;
  return true;
}

// Codex in a Herdr terminal: which conversation file it writes, and that file as display ops.
//
// Codex (0.153 and later) keeps each conversation in
// <codex home>/sessions/<yyyy>/<mm>/<dd>/rollout-<local time>-<thread id>.jsonl, written by its
// background app server, not by the program in the terminal, and only from the first message on.
// Nothing ties the terminal's process to the file, so the file is found by what both share: the
// folder Codex was started in and the time. The format is internal to Codex and undocumented: an
// item of a kind not known here shows as a tool call under its own name instead of vanishing.

import { closeSync, openSync, readdirSync, readSync, statSync } from "fs";
import { homedir } from "os";
import { basename, join } from "path";
import { duration, userTextOps, type Block, type Op } from "./parse.ts";
import type { Session } from "./resolve.ts";

const MAX_OUTPUT = 8_000;
const MAX_INPUT = 20_000;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters not shown)` : s);
const block = (b: Block): Op => ({ op: "block", block: b });
const notice = (id: string, text: string, tone: "info" | "error" | "compact" | "duration" = "info"): Op => block({ kind: "notice", id, text, tone });

// ------------------------------------------------------------------ the conversation as ops

/** Same shape as Transcript (src/parse.ts), for a Codex conversation file. Codex only appends. */
export class CodexTranscript {
  firstPrompt = "";
  badLines = 0;
  private seen = new Set<string>();
  private n = 0;

  get title() {
    return this.firstPrompt;
  }

  push(lines: string[]): { reset: boolean; ops: Op[]; again: Op[] } {
    const ops: Op[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        this.badLines++;
        continue;
      }
      if (e?.type !== "event_msg" || !e.payload) continue;
      for (const op of eventOps(e.payload, e.timestamp, `c${this.n++}`)) {
        const id = op.op === "block" ? op.block.id : `r:${op.id}`;
        if (this.seen.has(id)) continue; // an item written twice
        this.seen.add(id);
        if (!this.firstPrompt && op.op === "block" && op.block.kind === "user") this.firstPrompt = op.block.text.slice(0, 200);
        ops.push(op);
      }
    }
    return { reset: false, ops, again: [] };
  }
}

/** One `event_msg` line's payload as ops. `fallback`: an id for what carries none. */
export function eventOps(p: any, ts: string | undefined, fallback: string): Op[] {
  switch (p.type) {
    case "item_completed":
      return p.item && typeof p.item === "object" ? itemOps(p.item, ts, fallback) : [];
    case "task_complete": {
      const ops: Op[] = [];
      const err = p.error?.message;
      if (err) ops.push(notice(`${fallback}:e`, errorText(err), "error"));
      if (typeof p.duration_ms === "number") ops.push(notice(fallback, `Worked for ${duration(p.duration_ms)}`, "duration"));
      return ops;
    }
    case "turn_aborted":
      return [notice(fallback, p.reason === "interrupted" || !p.reason ? "Interrupted" : `Stopped: ${p.reason}`)];
    case "context_compacted":
      return [notice(fallback, "Context compacted", "compact")];
    case "error":
    case "stream_error":
      return p.message ? [notice(fallback, errorText(p.message), "error")] : [];
    default:
      return []; // task_started, token_count, thread_settings_applied, …
  }
}

/** Codex wraps an API error as JSON text: its message when there is one. */
function errorText(raw: unknown): string {
  const s = String(raw);
  try {
    const j = JSON.parse(s);
    return String(j?.error?.message ?? j?.message ?? s);
  } catch {
    return s;
  }
}

const texts = (content: unknown): string =>
  Array.isArray(content) ? content.map((c: any) => (typeof c?.text === "string" ? c.text : "")).join("") : "";

function itemOps(item: any, ts: string | undefined, fallback: string): Op[] {
  const id = typeof item.id === "string" && item.id ? item.id : fallback;
  switch (item.type) {
    case "UserMessage": {
      const content = Array.isArray(item.content) ? item.content : [];
      const images = content.filter((c: any) => /image/i.test(String(c?.type))).length;
      return userTextOps(id, texts(content), images, ts);
    }
    case "AgentMessage": {
      const text = texts(item.content).trim();
      return text ? [block({ kind: "text", id, text, ts })] : [];
    }
    case "Reasoning": {
      const text = (Array.isArray(item.summary_text) ? item.summary_text : []).filter((s: unknown) => typeof s === "string").join("\n\n").trim();
      return text ? [block({ kind: "thinking", id, text })] : []; // Codex keeps most reasoning to itself
    }
    case "CommandExecution": {
      const failed = item.status === "failed" || item.status === "declined" || (typeof item.exit_code === "number" && item.exit_code !== 0);
      const out = String(item.aggregated_output ?? "");
      const text = item.status === "declined" ? out || "Declined" : out;
      return [
        block({ kind: "tool", id, name: "Bash", input: { command: clip(commandLine(item.command), MAX_INPUT) } }),
        { op: "result", id, text: clip(text, MAX_OUTPUT), isError: failed },
      ];
    }
    case "FileChange":
      return fileChangeOps(item, id);
    case "ImageView":
      return [block({ kind: "tool", id, name: "Read", input: { file_path: filePath(item.path) } }), { op: "result", id, text: "", isError: false }];
    case "WebSearch":
      return [block({ kind: "tool", id, name: "WebSearch", input: { query: String(item.query ?? item.action?.query ?? "") } }), { op: "result", id, text: "", isError: false }];
    case "McpToolCall": {
      const name = `mcp__${item.server ?? "mcp"}__${item.tool ?? "tool"}`;
      const input = item.arguments && typeof item.arguments === "object" ? clipAll(item.arguments) : {};
      const failed = item.status === "failed" || !!item.error;
      const out = item.error?.message ?? texts(item.result?.content) ?? "";
      return [block({ kind: "tool", id, name, input }), { op: "result", id, text: clip(String(out), MAX_OUTPUT), isError: failed }];
    }
    case "ContextCompaction":
      return [notice(id, "Context compacted", "compact")];
    case "Extension":
      if (item.kind === "image_gen.generation") {
        // The picture itself is in the line too (base64): only where it was saved is kept.
        const failed = item.status === "failed" || !!item.failure;
        const text = failed ? String(item.failure?.message ?? item.failure ?? "Failed") : item.savedPath ? `Saved at ${item.savedPath}` : "";
        return [
          block({ kind: "tool", id, name: "ImageGen", input: { prompt: clip(String(item.revisedPrompt ?? ""), MAX_INPUT) } }),
          { op: "result", id, text: clip(text, MAX_OUTPUT), isError: failed },
        ];
      }
      return [block({ kind: "tool", id, name: String(item.kind ?? "Extension"), input: {} }), { op: "result", id, text: "", isError: item.status === "failed" }];
    default: {
      // Unknown to this bridge: shown by its own name, with its fields.
      const { type, id: _id, ...rest } = item;
      return [block({ kind: "tool", id, name: String(type ?? "Item"), input: clipAll(rest) }), { op: "result", id, text: "", isError: item.status === "failed" }];
    }
  }
}

/** `["/bin/zsh","-lc","ls -la"]` reads as `ls -la`. */
export function commandLine(command: unknown): string {
  if (typeof command === "string") return command;
  if (!Array.isArray(command)) return "";
  const c = command.map(String);
  if (c.length === 3 && /(^|\/)(ba|z|da)?sh$/.test(c[0]!) && /^-l?c$/.test(c[1]!)) return c[2]!;
  return c.join(" ");
}

const filePath = (p: unknown) => String(p ?? "").replace(/^file:\/\//, "");

/** One call per changed file, as the edit the app already draws: a new file is a Write, a change
 *  is a MultiEdit with one edit per hunk of Codex's diff, a deletion is a Delete. */
function fileChangeOps(item: any, id: string): Op[] {
  const failed = item.status === "failed" || item.status === "declined";
  const ops: Op[] = [];
  const changes = item.changes && typeof item.changes === "object" ? Object.entries(item.changes as Record<string, any>) : [];
  changes.forEach(([path, ch], i) => {
    const cid = changes.length > 1 ? `${id}:${i}` : id;
    let b: Block;
    if (ch?.type === "add") b = { kind: "tool", id: cid, name: "Write", input: { file_path: path, content: clip(String(ch.content ?? ""), MAX_INPUT) } };
    else if (ch?.type === "delete") b = { kind: "tool", id: cid, name: "Delete", input: { file_path: path } };
    else {
      const input: Record<string, unknown> = { file_path: path, edits: hunks(clip(String(ch?.unified_diff ?? ""), MAX_INPUT)) };
      if (ch?.move_path) input.moved_to = String(ch.move_path);
      b = { kind: "tool", id: cid, name: "MultiEdit", input };
    }
    ops.push(block(b), { op: "result", id: cid, text: failed ? clip(String(item.stderr || item.stdout || "Failed"), MAX_OUTPUT) : "", isError: failed });
  });
  return ops;
}

/** A unified diff as old/new text pairs, one per hunk. */
export function hunks(diff: string): { old_string: string; new_string: string }[] {
  const out: { old: string[]; new: string[] }[] = [];
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) out.push({ old: [], new: [] });
    else if (!out.length || line.startsWith("\\")) continue; // file headers; "\ No newline at end of file"
    else if (line.startsWith("-")) out.at(-1)!.old.push(line.slice(1));
    else if (line.startsWith("+")) out.at(-1)!.new.push(line.slice(1));
    else if (line.startsWith(" ")) out.at(-1)!.old.push(line.slice(1)), out.at(-1)!.new.push(line.slice(1));
  }
  return out.map((h) => ({ old_string: h.old.join("\n"), new_string: h.new.join("\n") }));
}

function clipAll(v: any): any {
  if (typeof v === "string") return clip(v, MAX_INPUT);
  if (Array.isArray(v)) return v.map(clipAll);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clipAll(x)]));
  return v;
}

// ------------------------------------------------------------------ which file a terminal writes

/** Codex's home: $CODEX_HOME, else ~/.codex. `HERDR_CLAUDE_VIEW_CODEX` overrides it (development). */
export const codexHome = () => process.env.HERDR_CLAUDE_VIEW_CODEX ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");

export interface Proc {
  pid: number;
  ppid: number;
  started: number; // ms
  command: string; // the whole command line
}

/** A conversation file's own facts, from its first line. */
export interface Rollout {
  path: string;
  id: string;
  cwd: string;
  created: number; // ms: when Codex made the thread (the file appears later, with the first message)
  mtime: number;
}

/** The program a person talks to: `codex …`, not its background `codex app-server`. */
export const isCodex = (p: Proc) => basename(p.command.split(/\s/)[0] ?? "") === "codex" && !/\sapp-server(\s|$)/.test(p.command);

/** Every process, from `ps`. */
export function parsePs(out: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of out.split("\n")) {
    // pid ppid "Sat Dec 12 21:54:16 2026" command line
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d{4})\s+(.+)$/);
    if (!m) continue;
    const started = Date.parse(m[3]!);
    if (Number.isFinite(started)) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), started, command: m[4]!.trim() });
  }
  return procs;
}

/** The Codex program under a terminal's root process: the root itself, or its nearest descendant. */
export const codexUnder = (procs: Proc[], root: number) => under(procs, root, isCodex);

/** The first process, from `root` down its descendants level by level, that `is` the program. */
export function under(procs: Proc[], root: number, is: (p: Proc) => boolean): Proc | null {
  const kids = new Map<number, Proc[]>();
  for (const p of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  let level = procs.filter((p) => p.pid === root);
  for (let depth = 0; level.length && depth < 8; depth++) {
    const hit = level.find(is);
    if (hit) return hit;
    level = level.flatMap((p) => kids.get(p.pid) ?? []);
  }
  return null;
}

const SLACK = 5_000; // clocks: ps counts whole seconds, and Codex names a thread a moment after it starts

/**
 * The conversation of the Codex process `me`, among the conversation files of its folder.
 * `others`: when the other Codex programs running in the same folder started. A thread made after
 * `me` started belongs to the program that started last before it; of `me`'s own the newest wins
 * (a `/new` moves on). Without one, `me` resumed an older thread: the file written last since it
 * started. `guess`: more than one answer was possible.
 */
export function chooseRollout(rollouts: Rollout[], me: number, others: number[] = []): { rollout: Rollout; guess: boolean } | null {
  const mine = rollouts
    .filter((r) => r.created >= me - SLACK && !others.some((o) => o > me && o - SLACK <= r.created))
    .sort((a, b) => b.created - a.created);
  if (mine.length) return { rollout: mine[0]!, guess: others.length > 0 };
  const resumed = rollouts.filter((r) => r.created < me - SLACK && r.mtime >= me - SLACK).sort((a, b) => b.mtime - a.mtime);
  return resumed.length ? { rollout: resumed[0]!, guess: resumed.length > 1 || others.length > 0 } : null;
}

const ROLLOUT = /^rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;

const metas = new Map<string, { cwd: string; created: number; user: boolean } | null>();

/** The first line of a conversation file (it can be long: read until its end, at most 4 MB). */
function metaOf(path: string): { cwd: string; created: number; user: boolean } | null {
  if (metas.has(path)) return metas.get(path)!;
  let meta: { cwd: string; created: number; user: boolean } | null = null;
  try {
    const fd = openSync(path, "r");
    try {
      const chunks: Buffer[] = [];
      for (let at = 0; at < 4 * 1024 * 1024; ) {
        const buf = Buffer.alloc(64 * 1024);
        const n = readSync(fd, buf, 0, buf.length, at);
        if (!n) break;
        const nl = buf.subarray(0, n).indexOf(0x0a);
        chunks.push(buf.subarray(0, nl < 0 ? n : nl));
        if (nl >= 0) {
          const p = JSON.parse(Buffer.concat(chunks).toString("utf8"))?.payload;
          if (typeof p?.cwd === "string")
            meta = { cwd: p.cwd, created: Date.parse(p.timestamp ?? "") || 0, user: (p.thread_source ?? "user") === "user" && typeof (p.source ?? "") === "string" };
          break;
        }
        at += n;
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    return null; // unreadable now: look again next time
  }
  if (metas.size > 5000) metas.clear();
  metas.set(path, meta);
  return meta;
}

const subdirs = (dir: string, re: RegExp) => {
  try {
    return readdirSync(dir).filter((n) => re.test(n)).map((n) => join(dir, n));
  } catch {
    return [];
  }
};

/** The conversation files of one folder's own (not a helper's) threads, written since `since`. */
export function rolloutsOf(cwd: string, since: number, home = codexHome()): Rollout[] {
  const out: Rollout[] = [];
  for (const y of subdirs(join(home, "sessions"), /^\d{4}$/))
    for (const m of subdirs(y, /^\d{2}$/))
      for (const d of subdirs(m, /^\d{2}$/)) {
        let names: string[];
        try {
          // A day's folder changes when a file is added, not when one is written: no shortcut by its date.
          names = readdirSync(d);
        } catch {
          continue;
        }
        for (const name of names) {
          const id = name.match(ROLLOUT)?.[1];
          if (!id) continue;
          const path = join(d, name);
          let mtime: number;
          try {
            mtime = statSync(path).mtimeMs;
          } catch {
            continue;
          }
          if (mtime < since) continue;
          const meta = metaOf(path);
          if (meta?.user && meta.cwd === cwd) out.push({ path, id, cwd, created: meta.created, mtime });
        }
      }
  return out;
}

export function run(cmd: string[]): string {
  try {
    const p = Bun.spawnSync(cmd, { stderr: "ignore" });
    return p.exitCode === 0 ? p.stdout.toString() : "";
  } catch {
    return "";
  }
}

const cwds = new Map<string, string | null>();

/** The folder a process runs in (it is fixed for Codex), from lsof. Null when it can't be read. */
function cwdOf(p: Proc): string | null {
  const key = `${p.pid}:${p.started}`;
  if (cwds.has(key)) return cwds.get(key)!;
  const dir = run(["lsof", "-a", "-d", "cwd", "-Fn", "-p", String(p.pid)]).match(/^n(.+)$/m)?.[1] ?? null;
  if (cwds.size > 500) cwds.clear();
  cwds.set(key, dir);
  return dir;
}

const FRESH = 3_000; // one look stands this long: the lookup runs ps and walks the sessions folder
const picks = new Map<string, { at: number; session: Session | null }>();
let table: { at: number; procs: Proc[] } | null = null;

/** Every process, from one `ps` that stands for a few seconds. */
export function processes(): Proc[] {
  const now = Date.now();
  if (!table || now - table.at >= FRESH) table = { at: now, procs: parsePs(run(["ps", "-ax", "-ww", "-o", "pid=,ppid=,lstart=,command="])) };
  return table.procs;
}

/** The Codex conversation in a terminal, or null (none yet: Codex writes the file with the first
 *  message). `root`: the terminal's own process. Cached for a few seconds per terminal. */
export function pickCodexSession(terminal: string, root: number | undefined, fallbackCwd?: string): Session | null {
  const now = Date.now();
  const hit = picks.get(terminal);
  if (hit && now - hit.at < FRESH) return hit.session;
  const procs = processes();
  let session: Session | null = null;
  const me = root ? codexUnder(procs, root) : null;
  const cwd = me ? (cwdOf(me) ?? fallbackCwd) : undefined;
  if (me && cwd) {
    const others = procs.filter((p) => p.pid !== me.pid && isCodex(p) && cwdOf(p) === cwd).map((p) => p.started);
    const chosen = chooseRollout(rolloutsOf(cwd, me.started - SLACK), me.started, others);
    if (chosen) session = { path: chosen.rollout.path, sessionId: chosen.rollout.id, cwd, guess: chosen.guess, at: chosen.rollout.created };
  }
  if (picks.size > 500) picks.clear();
  picks.set(terminal, { at: now, session });
  return session;
}

// ------------------------------------------------------------------ the inbox's peek

/** The start of Codex's last message in one conversation line, or null. Cheap check first. */
export function peekLine(line: string): string | null {
  if (!line.includes('"AgentMessage"')) return null;
  try {
    const p = JSON.parse(line)?.payload;
    if (p?.type !== "item_completed" || p.item?.type !== "AgentMessage") return null;
    return texts(p.item.content).trim() || null;
  } catch {
    return null;
  }
}

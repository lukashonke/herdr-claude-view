// Google Antigravity's CLI (`agy`) in a Herdr terminal: which conversation it holds, and that
// conversation as display ops.
//
// agy (1.5) keeps a conversation as <home>/conversations/<id>.db and writes a readable log of it
// next to it: <home>/brain/<id>/.system_generated/logs/transcript_full.jsonl, one finished step per
// line, appended as the steps end. <home> is ~/.gemini/antigravity-cli. The program in the
// terminal holds the .db open only while it works; its own log file (<home>/log/cli-<time>.log),
// which it holds open all its life, names the conversation each time one is made, opened or sent to. The format is internal and
// undocumented: a tool not known here shows under its own name, a step of an unknown kind as a notice.

import { closeSync, openSync, readSync, statSync } from "fs";
import { basename, dirname, join } from "path";
import { processes, run, under, type Proc } from "./codex.ts";
import { userTextOps, type Block, type Op } from "./parse.ts";
import type { Session } from "./resolve.ts";

const MAX_OUTPUT = 8_000;
const MAX_INPUT = 20_000;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters not shown)` : s);
const block = (b: Block): Op => ({ op: "block", block: b });

// ------------------------------------------------------------------ the conversation as ops

/** Same shape as Transcript (src/parse.ts), for an agy transcript. agy only appends. */
export class AntigravityTranscript {
  firstPrompt = "";
  badLines = 0;
  private waiting: string[] = []; // tool calls of the last reply, in order, that have no result yet
  private seen = new Set<number>();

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
      if (typeof e?.step_index !== "number" || this.seen.has(e.step_index)) continue;
      this.seen.add(e.step_index);
      for (const op of this.stepOps(e)) {
        if (!this.firstPrompt && op.op === "block" && op.block.kind === "user") this.firstPrompt = op.block.text.slice(0, 200);
        ops.push(op);
      }
    }
    return { reset: false, ops, again: [] };
  }

  private stepOps(e: any): Op[] {
    const id = `s${e.step_index}`;
    const content = typeof e.content === "string" ? e.content : "";
    const ts = typeof e.created_at === "string" ? e.created_at : undefined;
    switch (e.type) {
      case "USER_INPUT":
        this.waiting = [];
        return userTextOps(id, userRequest(content), 0, ts);
      case "PLANNER_RESPONSE": {
        const ops: Op[] = [];
        const thinking = typeof e.thinking === "string" ? e.thinking.trim() : "";
        if (thinking) ops.push(block({ kind: "thinking", id: `${id}:t`, text: thinking }));
        if (content.trim()) ops.push(block({ kind: "text", id, text: content.trim(), ts }));
        const calls = Array.isArray(e.tool_calls) ? e.tool_calls : [];
        this.waiting = [];
        calls.forEach((c: any, i: number) => {
          const cid = `${id}:${i}`;
          this.waiting.push(cid);
          ops.push(block({ kind: "tool", id: cid, ...toolOf(String(c?.name ?? "tool"), c?.args && typeof c.args === "object" ? c.args : {}) }));
        });
        return ops;
      }
      case "GENERIC": {
        // A tool's result: they come in the order of the reply's calls.
        const call = this.waiting.shift();
        const text = content.replace(/^(?:(?:Created|Completed) At: [^\n]*\n?)+/, "").trim();
        const failed = ["CANCELED", "CANCELLED", "ERROR", "FAILED"].includes(e.status) || (typeof e.exit_code === "number" && e.exit_code !== 0);
        if (call) return [{ op: "result", id: call, text: clip(text, MAX_OUTPUT), isError: failed }];
        return text ? [block({ kind: "notice", id, text: clip(text, 600), tone: failed ? "error" : "info" })] : [];
      }
      case "SYSTEM_MESSAGE": {
        const text = systemMessage(content);
        return text ? [block({ kind: "notice", id, text: clip(text, 600), tone: "info" })] : [];
      }
      default:
        return content.trim() ? [block({ kind: "notice", id, text: clip(content.trim(), 600), tone: "info" })] : [];
    }
  }
}

/** What the person typed: agy wraps it in <USER_REQUEST> and adds its own context after it. */
export function userRequest(content: string): string {
  const m = content.match(/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/);
  return (m ? m[1]! : content.replace(/<([A-Z_]+)>[\s\S]*?<\/\1>/g, "")).trim();
}

/** A system message's own text: a background task's result, without agy's envelope and log path. */
export function systemMessage(content: string): string {
  // The envelope's own first sentence names the tag too: the block starts where the tag ends a line.
  const inner = content.match(/<SYSTEM_MESSAGE>\n([\s\S]*?)\n?<\/SYSTEM_MESSAGE>/)?.[1] ?? content;
  return inner
    .replace(/^\[Message\][^\n]*?\bcontent=/, "")
    .replace(/Task id "[^"]*\/(task-\d+)"/, "Background $1")
    .replace(/^Log: \S+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** An argument by any of its names, whatever their case (agy writes `Path`, `CommandLine`). */
function arg(args: Record<string, unknown>, ...names: string[]): string | undefined {
  const lower = new Map(Object.entries(args).map(([k, v]) => [k.toLowerCase(), v]));
  for (const n of names) {
    const v = lower.get(n.toLowerCase());
    if (typeof v === "string" && v) return clip(v, MAX_INPUT);
  }
  return undefined;
}

/** An agy tool call as the call the app already draws, when it is one of those; else as it is. */
export function toolOf(name: string, args: Record<string, unknown>): { name: string; input: Record<string, unknown> } {
  const path = arg(args, "Path", "AbsolutePath", "TargetFile", "File", "FilePath");
  const command = arg(args, "CommandLine", "Command");
  if (command !== undefined && /command|shell|exec/.test(name)) {
    const description = arg(args, "toolSummary");
    return { name: "Bash", input: description ? { command, description } : { command } };
  }
  if (path !== undefined) {
    const target = arg(args, "Target", "TargetContent", "OldString");
    const replacement = typeof (args.Replacement ?? args.ReplacementContent ?? args.NewString) === "string" ? clip(String(args.Replacement ?? args.ReplacementContent ?? args.NewString), MAX_INPUT) : undefined;
    if (target !== undefined && replacement !== undefined) return { name: "Edit", input: { file_path: path, old_string: target, new_string: replacement } };
    const body = arg(args, "Content", "CodeContent", "Contents", "Text");
    if (body !== undefined && /write|create/.test(name)) return { name: "Write", input: { file_path: path, content: body } };
    if (/^(read|view)_/.test(name)) return { name: "Read", input: { file_path: path } };
    if (/^(list|ls)_|_dir/.test(name)) return { name: "LS", input: { path } };
  }
  const prompt = arg(args, "Prompt");
  if (prompt !== undefined && /generate_image|image_gen/.test(name)) return { name: "ImageGen", input: { prompt } };
  const query = arg(args, "query", "Query", "Pattern");
  if (query !== undefined && /web/.test(name)) return { name: "WebSearch", input: { query } };
  if (query !== undefined && /grep|search|find/.test(name)) return { name: "Grep", input: { pattern: query, ...(arg(args, "SearchPath", "SearchDirectory", "Path") ? { path: arg(args, "SearchPath", "SearchDirectory", "Path") } : {}) } };
  const url = arg(args, "Url", "URL");
  if (url !== undefined) return { name: "WebFetch", input: { url } };
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) input[k] = typeof v === "string" ? clip(v, MAX_INPUT) : v;
  return { name, input };
}

// ------------------------------------------------------------------ which conversation a terminal holds

export const isAgy = (p: Proc) => basename(p.command.split(/\s/)[0] ?? "") === "agy";

/** The conversation file among what a process holds open (lsof's `-Fn` lines); the last one wins. */
export function conversationOf(lsof: string): { home: string; id: string } | null {
  let found: { home: string; id: string } | null = null;
  for (const m of lsof.matchAll(/^n(.+)\/conversations\/([0-9a-f]{8}-[0-9a-f-]{27})\.db$/gm)) found = { home: m[1]!, id: m[2]! };
  return found;
}

export const transcriptPath = (home: string, id: string) => join(home, "brain", id, ".system_generated", "logs", "transcript_full.jsonl");

/** agy's own log file among what the process holds open. */
export const logOf = (lsof: string) => lsof.match(/^n(.+\/log\/cli-[^/\n]+\.log)$/m)?.[1] ?? null;

const NAMED = /(?:Created conversation|Streaming conversation|Sending user message to conversation|Starting conversation update stream for|Forwarding user message to conversation) ([0-9a-f]{8}-[0-9a-f-]{27})\b/g;

/** The conversation agy's log named last. */
export function lastConversation(log: string): string | null {
  let id: string | null = null;
  for (const m of log.matchAll(NAMED)) id = m[1]!;
  return id;
}

const LOG_WINDOW = 4 * 1024 * 1024;
const logs = new Map<string, { size: number; id: string | null }>();

/** `lastConversation` of a log file, read again only when the file grew: its end when it is long
 *  (an answer found before stands when the end names none). */
function conversationInLog(path: string): string | null {
  try {
    const size = statSync(path).size;
    const hit = logs.get(path);
    if (hit && hit.size === size) return hit.id;
    const from = hit && size > hit.size ? Math.max(hit.size - 200, size - LOG_WINDOW, 0) : Math.max(0, size - LOG_WINDOW);
    const buf = Buffer.alloc(size - from);
    const fd = openSync(path, "r");
    try {
      readSync(fd, buf, 0, buf.length, from);
    } finally {
      closeSync(fd);
    }
    const id = lastConversation(buf.toString("utf8")) ?? hit?.id ?? null;
    if (logs.size > 200) logs.clear();
    logs.set(path, { size, id });
    return id;
  } catch {
    return null;
  }
}

const FRESH = 5_000; // one look stands this long: it runs lsof on the agy process
const picks = new Map<string, { at: number; session: Session | null }>();

/** The agy conversation in a terminal, or null: agy opens one with the first message. */
export function pickAntigravitySession(terminal: string, root: number | undefined, cwd = ""): Session | null {
  const now = Date.now();
  const hit = picks.get(terminal);
  if (hit && now - hit.at < FRESH) return hit.session;
  let session: Session | null = null;
  const me = root ? under(processes(), root, isAgy) : null;
  const open = me ? run(["lsof", "-a", "-p", String(me.pid), "-Fn"]) : "";
  let c = conversationOf(open);
  const log = c ? null : logOf(open);
  const named = log ? conversationInLog(log) : null;
  if (log && named) c = { home: dirname(dirname(log)), id: named };
  if (c) session = { path: transcriptPath(c.home, c.id), sessionId: c.id, cwd, guess: false };
  if (picks.size > 500) picks.clear();
  picks.set(terminal, { at: now, session });
  return session;
}

/** The start of agy's last message in one transcript line, or null. Cheap check first. */
export function peekLine(line: string): string | null {
  if (!line.includes('"PLANNER_RESPONSE"') || !line.includes('"content"')) return null;
  try {
    const e = JSON.parse(line);
    return e?.type === "PLANNER_RESPONSE" && typeof e.content === "string" ? e.content.trim() || null : null;
  } catch {
    return null;
  }
}

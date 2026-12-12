// Turns the lines of a Claude Code transcript (~/.claude/projects/<slug>/<session>.jsonl) into
// display ops for the page. The format is internal to Claude Code and undocumented: anything
// unexpected inside a user or assistant message becomes a visible "unrecognized" notice instead of
// vanishing, so a format change shows up on screen. Metadata lines (titles aside) are ignored.

export type Block =
  | { kind: "user"; id: string; text: string; images: number; attachments?: string[]; from?: string; ts?: string }
  | { kind: "command"; id: string; name: string; args: string; ts?: string }
  /** `pictures`: ids of pictures the agent made, read or named here (GET /m/attachments/:id);
   *  the text is empty when the block is pictures alone. Only the phone API adds them. */
  | { kind: "text"; id: string; text: string; ts?: string; pictures?: string[] }
  | { kind: "thinking"; id: string; text: string; ms?: number }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown> }
  | { kind: "notice"; id: string; text: string; tone: Tone };

export type Tone = "info" | "error" | "compact" | "duration" | "output";

export type Op =
  | { op: "block"; block: Block }
  | { op: "result"; id: string; text: string; isError: boolean };

const MAX_INPUT = 20_000; // per string inside a tool input (Write contents, Edit strings)
const MAX_RESULT = 8_000;

interface Node {
  uuid: string;
  parent: string | null;
  human: boolean; // a prompt the person typed; siblings of these are rewound branches
  ops: Op[];
}

export interface TranscriptOptions {
  /** The attachment id of a picture file the phone sent; null for any other file. Without it,
   *  user blocks never carry `attachments`. */
  attachmentOf?: (path: string) => string | null;
}

export class Transcript {
  private nodes: Node[] = [];
  private byId = new Map<string, Node>();
  private byPrompt = new Map<string, Node>(); // a prompt with pictures, by Claude Code's promptId
  private shown = new Set<string>();
  customTitle = "";
  aiTitle = "";
  firstPrompt = "";
  badLines = 0;

  constructor(private o: TranscriptOptions = {}) {}

  get title() {
    return this.customTitle || this.aiTitle || this.firstPrompt;
  }

  /**
   * Feed complete lines; get the ops to send. `reset` means the page must drop what it has first.
   * `again`: blocks sent before that changed since (a prompt whose pictures became known): send
   * them too, but don't store them again; the stored op holds the same, now updated, block.
   */
  push(lines: string[]): { reset: boolean; ops: Op[]; again: Op[] } {
    const added = new Set<Node>();
    const changed = new Set<Node>();
    for (const line of lines) {
      if (!line.trim()) continue;
      let e: any;
      try {
        e = JSON.parse(line);
      } catch {
        this.badLines++;
        continue;
      }
      if (e?.type === "custom-title" && typeof e.customTitle === "string") this.customTitle = e.customTitle;
      if (e?.type === "ai-title" && typeof e.aiTitle === "string") this.aiTitle = e.aiTitle;
      if (typeof e?.uuid !== "string" || e.isSidechain || this.byId.has(e.uuid)) continue;
      const owner = this.picturesOf(e);
      if (owner) changed.add(owner);
      const node: Node = {
        uuid: e.uuid,
        parent: e.parentUuid ?? e.logicalParentUuid ?? null,
        human: e.type === "user" && e.origin?.kind === "human",
        ops: entryOps(e),
      };
      if (!this.firstPrompt) {
        const u = node.ops.find((o) => o.op === "block" && o.block.kind === "user");
        if (u?.op === "block" && u.block.kind === "user") this.firstPrompt = u.block.text.slice(0, 200);
      }
      this.nodes.push(node);
      this.byId.set(node.uuid, node);
      if (typeof e.promptId === "string" && !e.isMeta && node.ops.some(isUser)) this.byPrompt.set(e.promptId, node);
      added.add(node);
    }

    const hidden = this.hidden();
    // Any older node whose visibility changed (a rewind) means the page must start over.
    const reset = this.nodes.some((n) => !added.has(n) && hidden.has(n.uuid) === this.shown.has(n.uuid));
    if (reset) this.shown.clear();
    const ops: Op[] = [];
    for (const n of reset ? this.nodes : added) {
      if (hidden.has(n.uuid)) continue;
      this.shown.add(n.uuid);
      ops.push(...n.ops);
    }
    const again = reset ? [] : [...changed].filter((n) => !added.has(n) && this.shown.has(n.uuid)).flatMap((n) => n.ops.filter(isUser));
    return { reset, ops, again };
  }

  /**
   * Claude Code writes, after a prompt with pictures pasted as file paths, a meta line that names
   * those files ("[Image: source: <path>]"), in the prompt's order. It carries the prompt's
   * `promptId`; its parent is the prompt, or (on a session's first prompt) the context lines that
   * follow it. The prompt's user block gets the phone's ones as `attachments`; the node whose block
   * changed is returned.
   */
  private picturesOf(e: any): Node | null {
    if (!this.o.attachmentOf || e.type !== "user" || !e.isMeta || !Array.isArray(e.message?.content)) return null;
    const ids: string[] = [];
    for (const b of e.message.content) {
      const path = b?.type === "text" ? String(b.text ?? "").match(/^\[Image: source: (.+)\]$/)?.[1] : undefined;
      if (path === undefined) return null;
      const id = this.o.attachmentOf(path);
      if (id) ids.push(id);
    }
    let owner = typeof e.promptId === "string" ? this.byPrompt.get(e.promptId) : undefined;
    // Without a promptId: the nearest ancestor that holds a user message.
    let n = typeof e.parentUuid === "string" ? this.byId.get(e.parentUuid) : undefined;
    for (let i = 0; !owner && n && i < 50; i++, n = n.parent ? this.byId.get(n.parent) : undefined) if (n.ops.some(isUser)) owner = n;
    const user = owner?.ops.find(isUser);
    if (!ids.length || user?.op !== "block" || user.block.kind !== "user" || !user.block.images) return null;
    user.block.attachments = ids.slice(0, user.block.images);
    return owner!;
  }

  /**
   * Nodes on rewound branches. Parallel tool calls branch the parentUuid tree too, so a node off
   * the newest chain is not enough: only a typed prompt with a sibling prompt on the chain (the
   * person rewound and typed again) is abandoned, and with it everything below it.
   */
  private hidden(): Set<string> {
    const chain = new Set<string>();
    for (let n = this.nodes.at(-1); n && !chain.has(n.uuid); n = n.parent ? this.byId.get(n.parent) : undefined)
      chain.add(n.uuid);
    const keptParents = new Set(this.nodes.filter((n) => n.human && chain.has(n.uuid)).map((n) => String(n.parent)));
    const hidden = new Set<string>();
    for (const n of this.nodes) {
      const rewound = n.human && !chain.has(n.uuid) && keptParents.has(String(n.parent));
      if (rewound || (n.parent && hidden.has(n.parent))) hidden.add(n.uuid);
    }
    return hidden;
  }
}

export function entryOps(e: any): Op[] {
  switch (e.type) {
    case "assistant":
      return assistantOps(e);
    case "user":
      return userOps(e);
    case "system":
      return systemOps(e);
    case "attachment":
      return attachmentOps(e);
    default:
      return [];
  }
}

const block = (b: Block): Op => ({ op: "block", block: b });
const isUser = (o: Op) => o.op === "block" && o.block.kind === "user";
const notice = (id: string, text: string, tone: Tone = "info"): Op => block({ kind: "notice", id, text, tone });
const unrecognized = (id: string, what: string) => notice(id, `Unrecognized transcript content: ${what}`, "error");

function assistantOps(e: any): Op[] {
  const content = e.message?.content;
  if (!Array.isArray(content)) return [unrecognized(e.uuid, "assistant message without content blocks")];
  const text = content.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n").trim();
  if (e.isApiErrorMessage) return [notice(e.uuid, text || "API error", "error")];
  const ops: Op[] = [];
  content.forEach((b: any, i: number) => {
    const id = `${e.uuid}:${i}`;
    switch (b?.type) {
      case "text": {
        const t = String(b.text ?? "").trim();
        if (t && t !== "(no content)") ops.push(block({ kind: "text", id, text: t, ts: e.timestamp }));
        break;
      }
      case "thinking":
      case "redacted_thinking":
        ops.push(block({ kind: "thinking", id, text: String(b.thinking ?? "").trim(), ms: e.thinkingDurationMs }));
        break;
      case "tool_use":
        ops.push(block({ kind: "tool", id: b.id, name: String(b.name), input: clip(b.input ?? {}) }));
        break;
      default:
        ops.push(unrecognized(id, `assistant block "${b?.type}"`));
    }
  });
  return ops;
}

function userOps(e: any): Op[] {
  if (e.isMeta || e.isCompactSummary || e.isVisibleInTranscriptOnly) return [];
  const content = e.message?.content;
  if (typeof content === "string") return userTextOps(e.uuid, content, 0, e.timestamp);
  if (!Array.isArray(content)) return [unrecognized(e.uuid, "user message without content")];
  const ops: Op[] = [];
  const texts: string[] = [];
  let images = 0;
  for (const b of content) {
    if (b?.type === "tool_result")
      ops.push({ op: "result", id: b.tool_use_id, text: resultText(b.content), isError: !!b.is_error });
    else if (b?.type === "text") texts.push(String(b.text ?? ""));
    else if (b?.type === "image") images++;
    else ops.push(unrecognized(e.uuid, `user block "${b?.type}"`));
  }
  // Claude Code marks where each picture was pasted with "[Image #N]"; the block counts them instead.
  const text = images ? texts.join("\n").replace(/\[Image #\d+\] ?/g, "") : texts.join("\n");
  if (texts.length || images) ops.push(...userTextOps(e.uuid, text, images, e.timestamp));
  return ops;
}

function systemOps(e: any): Op[] {
  switch (e.subtype) {
    case "compact_boundary":
      return [notice(e.uuid, "Context compacted", "compact")];
    case "turn_duration":
      return typeof e.durationMs === "number" ? [notice(e.uuid, `Worked for ${duration(e.durationMs)}`, "duration")] : [];
    case "local_command":
      return userTextOps(e.uuid, String(e.content ?? ""), 0, e.timestamp);
    case "informational":
      return e.content ? [notice(e.uuid, String(e.content))] : [];
    default:
      return []; // stop_hook_summary, api_error retries, away_summary, ...
  }
}

function attachmentOps(e: any): Op[] {
  const a = e.attachment;
  // A prompt typed while Claude was busy is recorded only as this attachment.
  if (a?.type === "queued_command") {
    const prompt = typeof a.prompt === "string" ? a.prompt : resultText(a.prompt);
    return userTextOps(e.uuid, prompt, 0, a.timestamp ?? e.timestamp);
  }
  return [];
}

const ENVELOPES = new Set(["teammate-message", "agent-message", "cross-session-message", "hc", "app", "scheduled-task", "pasted_content"]);

const tag = (text: string, name: string) =>
  text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim();

/** A user-side text: a typed prompt, or one of the tagged things Claude Code injects as the user. */
export function userTextOps(id: string, raw: string, images: number, ts?: string): Op[] {
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!text && !images) return [];
  if (/^<command-(name|message)>/.test(text)) {
    const name = tag(text, "command-name") ?? `/${tag(text, "command-message") ?? ""}`;
    return [block({ kind: "command", id, name, args: tag(text, "command-args") ?? "", ts })];
  }
  if (text.startsWith("<local-command-caveat>")) return [];
  if (/^<local-command-std(out|err)>/.test(text)) {
    const out = stripAnsi(tag(text, "local-command-stdout") ?? tag(text, "local-command-stderr") ?? "");
    return out ? [notice(id, out, "output")] : [];
  }
  if (text.startsWith("<bash-input>")) return [block({ kind: "command", id, name: "!", args: tag(text, "bash-input") ?? "", ts })];
  if (/^<bash-std(out|err)>/.test(text)) {
    const out = stripAnsi([tag(text, "bash-stdout"), tag(text, "bash-stderr")].filter(Boolean).join("\n"));
    return out ? [notice(id, clipText(out, MAX_RESULT), "output")] : [];
  }
  if (text.startsWith("<task-notification>"))
    return [notice(id, tag(text, "summary") ?? "A background task finished")];
  if (/^\[Request interrupted/.test(text)) return [notice(id, "Interrupted")];
  if (/^<tick\b[^>]*\/>$/.test(text)) return []; // scheduler heartbeat
  // Messages wrapped in an envelope: from other agents, Herdr, apps, scheduled tasks, pastes.
  const env = text
    .replace(/^Another Claude session sent a message:\s*/, "")
    .match(/^<([a-z_-]+)((?:\s[^>]*)?)>([\s\S]*?)<\/\1\b[^>]*>$/);
  if (env && ENVELOPES.has(env[1]!)) {
    const [, name, attrs = "", inner = ""] = env;
    const from = attrs.match(/\b(?:from|teammate_id|name)="?([^"\s>]+)/)?.[1];
    if (name === "scheduled-task") return [block({ kind: "command", id, name: "scheduled task", args: from ?? "", ts })];
    if (name === "hc" && !from) return [notice(id, inner.trim())];
    return [block({ kind: "user", id, text: inner.trim(), images, from: name === "pasted_content" ? undefined : (from ?? name), ts })];
  }
  return [block({ kind: "user", id, text, images, ts })];
}

function resultText(content: unknown): string {
  if (typeof content === "string") return clipText(content, MAX_RESULT);
  if (!Array.isArray(content)) return "";
  const parts = content.map((c: any) => (c?.type === "text" ? String(c.text ?? "") : `[${c?.type ?? "?"}]`));
  return clipText(parts.join("\n"), MAX_RESULT);
}

function clip(v: any): any {
  if (typeof v === "string") return clipText(v, MAX_INPUT);
  if (Array.isArray(v)) return v.map(clip);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(x)]));
  return v;
}

function clipText(s: string, max: number) {
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters not shown)` : s;
}

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim();

export function duration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

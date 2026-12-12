// The chat as a flat list of rows, derived from a session's blocks. Pure (no React Native), so
// it is tested in feed.test.ts and the list only renders what this returns.
//
//   blocks ──turns()──▶ turns (a prompt and everything after it)
//          ──feed()───▶ rows: user bubble, assistant markdown, tool group, tool, thought,
//                        subagent, run-fold ("Worked for 5m 18s · 12 steps"), notice, command,
//                        and the person's not-yet-transcribed sends at the end.
//
// A finished turn folds its calls and thoughts behind one run-fold row; everything Claude wrote
// stays in view, also what it said between the calls. The live turn (the last one while the
// agent works or waits) shows its work, and its last group is marked live so the row can shimmer. Which folds, groups and calls are open is UI state,
// passed in as a set of row ids.
import type { Block } from "@/client/protocol";
import type { ToolResult } from "@/state/session";
import { dominantKind, groupSummary, isAgent, type ThinkingBlock, type ToolBlock, type ToolKind } from "./tools";

export type UserBlock = Extract<Block, { kind: "user" }>;
export type CommandBlock = Extract<Block, { kind: "command" }>;
export type TextBlock = Extract<Block, { kind: "text" }>;
export type NoticeBlock = Extract<Block, { kind: "notice" }>;

/** A message the person sent that the transcript doesn't show yet. */
export interface PendingSend {
  id: string;
  text: string;
  /** sending: waiting for the bridge; queued: accepted while Claude works; sent: accepted while idle. */
  state: "sending" | "queued" | "sent";
  /** How many user blocks with this exact text the session held when it was sent. */
  baseline: number;
  /** The pictures sent with it, as files on the phone. */
  pictures?: readonly { uri: string }[];
}

export type FeedEntry =
  | { type: "user"; id: string; block: UserBlock }
  | { type: "command"; id: string; block: CommandBlock }
  | { type: "text"; id: string; block: TextBlock }
  | { type: "notice"; id: string; block: NoticeBlock }
  | {
      type: "fold";
      id: string;
      /** "Worked for 5m 18s", from the turn's duration notice or its timestamps; null when unknown. */
      label: string | null;
      steps: number;
      failed: number;
      open: boolean;
    }
  | {
      type: "group";
      id: string;
      summary: string;
      kind: ToolKind | "thinking";
      count: number;
      failed: number;
      /** A call in it has no result yet. */
      pending: boolean;
      /** The live turn's newest work: shimmers while the agent works. */
      live: boolean;
      open: boolean;
    }
  | {
      type: "tool";
      id: string;
      block: ToolBlock;
      result: ToolResult | undefined;
      open: boolean;
      /** Inside an open group (indented); `last` closes the group's rail. */
      nested: boolean;
      last: boolean;
      live: boolean;
      /** No result yet in a live turn: it reads in the progressive ("Writing totals.ts…"). */
      running: boolean;
    }
  | { type: "thought"; id: string; block: ThinkingBlock; open: boolean; nested: boolean; last: boolean; live: boolean }
  | { type: "agent"; id: string; block: ToolBlock; result: ToolResult | undefined; open: boolean; live: boolean }
  | { type: "pending"; id: string; send: PendingSend };

export type FeedEntryType = FeedEntry["type"];

export interface Turn {
  /** The id of the turn's first block. */
  id: string;
  /** The prompt or slash command that started it; null for blocks before the first prompt. */
  head: UserBlock | CommandBlock | null;
  body: Block[];
}

/** Split blocks into turns. A turn starts at a user block (any sender) or a command block. */
export function turns(blocks: readonly Block[]): Turn[] {
  const out: Turn[] = [];
  let cur: Turn | null = null;
  for (const b of blocks) {
    if (b.kind === "user" || b.kind === "command") {
      cur = { id: b.id, head: b, body: [] };
      out.push(cur);
    } else {
      if (!cur) {
        cur = { id: b.id, head: null, body: [] };
        out.push(cur);
      }
      cur.body.push(b);
    }
  }
  return out;
}

export interface FeedInput {
  blocks: readonly Block[];
  results: Readonly<Record<string, ToolResult>>;
  /** The agent is working or waiting on a dialog: the last turn is still going. */
  active: boolean;
  /** Ids of the rows the person opened (folds, groups, calls, thoughts). */
  open: ReadonlySet<string>;
  pending?: readonly PendingSend[];
  cwd?: string | null;
}

const isWork = (b: Block): boolean => (b.kind === "tool" && !isAgent(b.name)) || b.kind === "thinking";

export function feed(input: FeedInput): FeedEntry[] {
  const { results, open } = input;
  const out: FeedEntry[] = [];
  const all = turns(input.blocks);

  all.forEach((turn, ti) => {
    const last = ti === all.length - 1;
    if (turn.head) out.push(turn.head.kind === "user" ? { type: "user", id: turn.head.id, block: turn.head } : { type: "command", id: turn.head.id, block: turn.head });

    const parts = stretches(turn.body);
    parts.forEach((part, pi) => {
      const live = last && input.active && pi === parts.length - 1 && !part.duration;
      const tools = part.blocks.filter((b): b is ToolBlock => b.kind === "tool");
      if (live || tools.length === 0) return pushWork(out, part.blocks, input, live);
      // The first stretch keeps the turn's id, so an open fold stays open as the turn grows.
      const id = `fold:${pi === 0 ? turn.id : part.blocks[0]!.id}`;
      const isOpen = open.has(id);
      out.push({
        type: "fold",
        id,
        label: part.duration ? part.duration.text : workedFor(pi === 0 ? [turn.head, ...part.blocks] : part.blocks),
        steps: tools.length,
        failed: tools.filter((t) => results[t.id]?.isError).length,
        open: isOpen,
      });
      if (isOpen) pushWork(out, part.blocks, input, false);
      else pushPlain(out, part.blocks);
    });
  });

  for (const p of unmatchedSends(input.pending ?? [], input.blocks)) out.push({ type: "pending", id: `pending:${p.id}`, send: p });
  return out;
}

/** A turn's body cut after each duration notice. Claude Code writes one whenever it stops, and
 *  goes on in the same turn when a background task or a watcher wakes it: every stretch of work
 *  gets its own fold, and only the one still going is live. The notices themselves are dropped. */
function stretches(body: readonly Block[]): { blocks: Block[]; duration: NoticeBlock | null }[] {
  const out: { blocks: Block[]; duration: NoticeBlock | null }[] = [];
  let cur: Block[] = [];
  for (const b of body) {
    if (b.kind === "notice" && b.tone === "duration") {
      out.push({ blocks: cur, duration: b });
      cur = [];
    } else cur.push(b);
  }
  if (cur.length || !out.length) out.push({ blocks: cur, duration: null });
  return out;
}

/** What a closed fold leaves in view: everything Claude wrote, without the calls between. */
function pushPlain(out: FeedEntry[], blocks: readonly Block[]) {
  for (const b of blocks) {
    const before = out.at(-1);
    // Pictures the agent read one after another (the calls between are folded away): one row.
    if (b.kind === "text" && !b.text && b.pictures && before?.type === "text" && !before.block.text && before.block.pictures)
      out[out.length - 1] = { ...before, block: { ...before.block, pictures: [...new Set([...before.block.pictures, ...b.pictures])] } };
    else if (b.kind === "text") out.push({ type: "text", id: b.id, block: b });
    else if (b.kind === "notice") out.push({ type: "notice", id: b.id, block: b });
  }
}

/** Work shown in place: runs of calls and thoughts become groups; text, notices and subagents stand alone. */
function pushWork(out: FeedEntry[], blocks: readonly Block[], input: FeedInput, live: boolean) {
  const { results, open } = input;
  // The newest piece of work in a live turn shimmers, unless a reply already follows it.
  let lastWork = -1;
  if (live)
    for (let k = blocks.length - 1; k >= 0 && lastWork < 0; k--) if (blocks[k]!.kind === "tool" || blocks[k]!.kind === "thinking") lastWork = k;
  const liveAt = (k: number) => live && k === lastWork && blocks.slice(k + 1).every((b) => b.kind !== "text");

  for (let k = 0; k < blocks.length; ) {
    const b = blocks[k]!;
    if (!isWork(b)) {
      if (b.kind === "text") out.push({ type: "text", id: b.id, block: b });
      else if (b.kind === "notice") out.push({ type: "notice", id: b.id, block: b });
      else if (b.kind === "tool") {
        const id = `agent:${b.id}`;
        out.push({ type: "agent", id, block: b, result: results[b.id], open: open.has(id), live: liveAt(k) });
      }
      k++;
      continue;
    }
    let e = k;
    while (e < blocks.length && isWork(blocks[e]!)) e++;
    const run = blocks.slice(k, e) as (ToolBlock | ThinkingBlock)[];
    const runLive = liveAt(e - 1);
    if (run.length === 1) pushMember(out, run[0]!, input, false, false, runLive, live);
    else {
      const tools = run.filter((m): m is ToolBlock => m.kind === "tool");
      const thoughts = run.filter((m): m is ThinkingBlock => m.kind === "thinking");
      const id = `group:${run[0]!.id}`;
      const isOpen = open.has(id);
      out.push({
        type: "group",
        id,
        summary: groupSummary(tools, thoughts, input.cwd, (t) => live && !results[t.id]),
        kind: dominantKind(tools),
        count: tools.length,
        failed: tools.filter((t) => results[t.id]?.isError).length,
        pending: tools.some((t) => !results[t.id]),
        live: runLive,
        open: isOpen,
      });
      if (isOpen) {
        // Thoughts without text have nothing to open; the summary already counts them.
        const shown = run.filter((m) => m.kind === "tool" || m.text);
        shown.forEach((m, i) => pushMember(out, m, input, true, i === shown.length - 1, runLive && i === shown.length - 1, live));
      }
    }
    k = e;
  }
}

/** `live`: the newest work of a live turn (it shimmers); `turnLive`: the turn is still going. */
function pushMember(out: FeedEntry[], m: ToolBlock | ThinkingBlock, input: FeedInput, nested: boolean, last: boolean, live: boolean, turnLive: boolean) {
  if (m.kind === "tool") {
    const id = `tool:${m.id}`;
    const result = input.results[m.id];
    out.push({ type: "tool", id, block: m, result, open: input.open.has(id), nested, last, live, running: turnLive && !result });
  } else {
    const id = `thought:${m.id}`;
    out.push({ type: "thought", id, block: m, open: input.open.has(id), nested, last, live });
  }
}

/** "Worked for 2m 4s" from the first and last timestamps of a stretch, when it has them. */
function workedFor(blocks: readonly (Block | null)[]): string | null {
  const stamps = blocks
    .map((b) => (b && "ts" in b && b.ts ? Date.parse(b.ts) : NaN))
    .filter((t) => Number.isFinite(t));
  if (stamps.length < 2) return null;
  const ms = Math.max(...stamps) - Math.min(...stamps);
  return ms >= 1000 ? `Worked for ${formatDuration(ms)}` : null;
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How many blocks are the transcript's copy of this send: a user message with the same text, or
 *  a command block for a slash command ("/model opus") or shell escape ("!ls") as typed. */
export function countUserText(blocks: readonly Block[], text: string): number {
  const t = squash(text);
  let n = 0;
  for (const b of blocks) if (sentAs(b) === t) n++;
  return n;
}

function sentAs(b: Block): string | null {
  if (b.kind === "user") return squash(b.text);
  if (b.kind === "command") return squash(b.name === "!" ? `!${b.args}` : `${b.name} ${b.args}`);
  return null;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Sends the transcript doesn't show yet: fewer matching user blocks than when sent, plus one. */
export function unmatchedSends(pending: readonly PendingSend[], blocks: readonly Block[]): PendingSend[] {
  if (!pending.length) return [];
  const counts = new Map<string, number>();
  const left: PendingSend[] = [];
  for (const p of pending) {
    const t = p.text.trim();
    // Two identical sends need two new blocks: each later send waits for one more.
    const need = p.baseline + 1 + (counts.get(t) ?? 0);
    counts.set(t, (counts.get(t) ?? 0) + 1);
    if (countUserText(blocks, t) < need) left.push(p);
  }
  return left;
}

// Small builders for the invented demo sessions. A session is a list of turns; a turn starts at
// a human prompt and is a list of display ops (the same `Op` the bridge sends).
import type { Block, Op, Tone } from "../protocol";
import type { UserBlockWithPictures } from "../userPictures";

let seq = 0;
const nextId = (p: string) => `${p}${(++seq).toString(36)}`;

export type Turn = Op[];

export class TurnBuilder {
  readonly ops: Op[] = [];
  constructor(private t: number) {}

  private ts() {
    this.t += 7_000;
    return new Date(this.t).toISOString();
  }
  private block(b: Block) {
    this.ops.push({ op: "block", block: b });
    return this;
  }

  /** A prompt; `attachments` are picture ids sent from the phone, `pasted` pictures pasted at the desktop. */
  user(text: string, from?: string, pictures?: { attachments?: string[]; pasted?: number }) {
    const attachments = pictures?.attachments ?? [];
    const block: UserBlockWithPictures = { kind: "user", id: nextId("u"), text, images: attachments.length + (pictures?.pasted ?? 0), ts: this.ts(), ...(from ? { from } : {}), ...(attachments.length ? { attachments } : {}) };
    return this.block(block);
  }
  command(name: string, args = "") {
    return this.block({ kind: "command", id: nextId("c"), name, args, ts: this.ts() });
  }
  text(text: string) {
    return this.block({ kind: "text", id: nextId("a"), text, ts: this.ts() });
  }
  thinking(ms: number, text = "") {
    return this.block({ kind: "thinking", id: nextId("k"), text, ms });
  }
  notice(text: string, tone: Tone = "info") {
    return this.block({ kind: "notice", id: nextId("n"), text, tone });
  }
  /** A tool call; pass `result` to add its result right after, or leave it open (pending). */
  tool(name: string, input: Record<string, unknown>, result?: string | { error: string }) {
    const id = nextId("toolu_");
    this.block({ kind: "tool", id, name, input });
    if (result !== undefined) {
      const isError = typeof result === "object";
      this.ops.push({ op: "result", id, text: isError ? result.error : result, isError });
    }
    return this;
  }
  /** The id of the last tool call (to answer it later). */
  get lastToolId(): string {
    for (let i = this.ops.length - 1; i >= 0; i--) {
      const op = this.ops[i]!;
      if (op.op === "block" && op.block.kind === "tool") return op.block.id;
    }
    throw new Error("no tool call yet");
  }
  done(ms: number) {
    return this.notice(`Worked for ${duration(ms)}`, "duration");
  }
}

/** Build one turn starting at `start` (ms since epoch). */
export function turn(start: number, fn: (t: TurnBuilder) => unknown): Turn {
  const t = new TurnBuilder(start);
  fn(t);
  return t.ops;
}

export function duration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

import { describe, expect, it } from "vitest";

import type { Block } from "../protocol";
import { TurnBuilder } from "./build";
import { ledgerTurn } from "./liveLedger";

/** The blocks of the first `count` live turns, one list per turn. */
function turns(count: number): Block[][] {
  return Array.from({ length: count }, (_, n) => {
    const t = new TurnBuilder(0);
    for (const step of ledgerTurn(n)) step(t);
    return t.ops.flatMap((o) => (o.op === "block" ? [o.block] : []));
  });
}

describe("the live demo session", () => {
  const all = turns(80);

  it("never repeats a prompt or a reply", () => {
    const prompts = all.flat().flatMap((b) => (b.kind === "user" ? [b.text] : []));
    const replies = all.flat().flatMap((b) => (b.kind === "text" ? [b.text] : []));
    expect(prompts.length).toBe(79);
    expect(new Set(prompts).size).toBe(prompts.length);
    expect(new Set(replies).size).toBe(replies.length);
  });

  it("continues the opening turn first, then starts every later turn with a prompt and ends it with its duration", () => {
    expect(all[0]!.some((b) => b.kind === "user")).toBe(false);
    for (const blocks of all.slice(1)) expect(blocks[0]?.kind).toBe("user");
    for (const blocks of all) expect(blocks.at(-1)).toMatchObject({ kind: "notice", tone: "duration" });
  });

  it("varies its steps: more than one tool, and a failed command along the way", () => {
    const tools = new Set(all.flat().flatMap((b) => (b.kind === "tool" ? [b.name] : [])));
    expect([...tools].sort()).toEqual(["Bash", "Edit", "Grep", "Read", "Write"]);
    const t = new TurnBuilder(0);
    for (let n = 0; n < 6; n++) for (const step of ledgerTurn(n)) step(t);
    expect(t.ops.filter((o) => o.op === "result" && o.isError).length).toBeGreaterThan(0);
  });
});

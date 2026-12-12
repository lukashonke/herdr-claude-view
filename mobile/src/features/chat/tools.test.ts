import { describe, expect, it } from "vitest";

import { describeTool, diffLines, diffRows, editStats, groupSummary, toolTitle, type ToolBlock } from "./tools";

const tool = (name: string, input: Record<string, unknown>): ToolBlock => ({ kind: "tool", id: `t-${name}`, name, input });
const CWD = "/Users/demo/shop";

describe("tool titles", () => {
  it("names each call by verb and target", () => {
    expect(toolTitle(tool("Read", { file_path: `${CWD}/src/cart.ts` }), CWD)).toBe("Read cart.ts");
    expect(toolTitle(tool("Bash", { command: "npm test\nmore" }), CWD)).toBe("Ran npm test");
    // Codex's file removal, as the bridge names it.
    expect(toolTitle(tool("Delete", { file_path: `${CWD}/src/old.ts` }), CWD)).toBe("Deleted old.ts");
    expect(toolTitle(tool("Grep", { pattern: "applyCoupon" }), CWD)).toBe("Searched for applyCoupon");
    expect(toolTitle(tool("WebSearch", { query: "expo 58" }), CWD)).toBe("Searched the web for expo 58");
    expect(toolTitle(tool("ImageGen", { prompt: "A lumber camp" }), CWD)).toBe("Generated a picture");
    expect(toolTitle(tool("mcp__claude_ai_Slack__send", { channel: "general" }), CWD)).toBe("Slack · send general");
  });

  it("keeps the folder as a faint detail and shortens home", () => {
    expect(describeTool(tool("Edit", { file_path: `${CWD}/src/checkout/totals.ts` }), CWD)).toMatchObject({ target: "totals.ts", detail: "src/checkout" });
    expect(describeTool(tool("Read", { file_path: "/Users/someone/notes.md" }), CWD)).toMatchObject({ target: "notes.md", detail: "~" });
    expect(describeTool(tool("Read", { file_path: `${CWD}/a.ts`, offset: 10, limit: 20 }), CWD).target).toBe("a.ts:10–30");
  });
});

describe("calls still running", () => {
  it("read in the progressive and end in an ellipsis", () => {
    expect(toolTitle(tool("Write", { file_path: `${CWD}/src/totals.ts` }), CWD, true)).toBe("Writing totals.ts…");
    expect(toolTitle(tool("Bash", { command: "npm test" }), CWD, true)).toBe("Running npm test…");
    expect(toolTitle(tool("Read", { file_path: `${CWD}/a.ts` }), CWD, true)).toBe("Reading a.ts…");
    expect(toolTitle(tool("Edit", { file_path: `${CWD}/a.ts` }), CWD, true)).toBe("Editing a.ts…");
    expect(toolTitle(tool("Grep", { pattern: "x" }), CWD, true)).toBe("Searching for x…");
    expect(toolTitle(tool("TodoWrite", {}), CWD, true)).toBe("Updating the task list…");
    expect(describeTool(tool("Write", { file_path: "a" }), CWD, true)).toMatchObject({ verb: "Writing", running: true });
  });

  it("make the group summary progressive for what still runs", () => {
    const run = [tool("Read", { file_path: "a" }), { ...tool("Bash", { command: "ls" }), id: "b1" }, { ...tool("Bash", { command: "pwd" }), id: "b2" }];
    expect(groupSummary(run, [], CWD, (t) => t.name === "Bash")).toBe("Read a file, running 2 commands…");
    expect(groupSummary([tool("Write", { file_path: "/x/totals.ts" })], [{ kind: "thinking", id: "k", text: "", ms: 2000 }], CWD, () => true)).toBe(
      "Thought for 2s, writing totals.ts…",
    );
    expect(groupSummary(run, [], CWD)).toBe("Read a file, ran 2 commands");
  });
});

describe("group summaries", () => {
  it("counts calls by kind and reads a single call as its title", () => {
    const reads = [tool("Read", { file_path: "a" }), tool("Read", { file_path: "b" }), tool("Bash", { command: "ls" })];
    expect(groupSummary(reads, [])).toBe("Read 2 files, ran a command");
    expect(groupSummary([tool("Edit", { file_path: "/x/y.ts" })], [{ kind: "thinking", id: "k", text: "", ms: 4200 }])).toBe("Thought for 4s, edited y.ts");
  });
});

describe("diffs", () => {
  it("diffs by line", () => {
    expect(diffLines("a\nb\nc", "a\nB\nc")).toEqual([
      { sign: " ", text: "a" },
      { sign: "-", text: "b" },
      { sign: "+", text: "B" },
      { sign: " ", text: "c" },
    ]);
  });

  it("cuts long unchanged stretches to context", () => {
    const old = Array.from({ length: 20 }, (_, i) => `l${i}`).join("\n");
    const neu = old.replace("l10", "L10");
    const rows = diffRows(old, neu);
    expect(rows[0]).toEqual({ sign: "gap", count: 7 });
    expect(rows.at(-1)).toEqual({ sign: "gap", count: 6 });
    expect(rows.filter((r) => r.sign === "-" || r.sign === "+")).toHaveLength(2);
  });

  it("counts edit stats", () => {
    expect(editStats(tool("Edit", { old_string: "a\nb", new_string: "a\nc\nd" }))).toEqual({ add: 2, del: 1 });
    expect(editStats(tool("Write", { content: "x\ny\n" }))).toEqual({ add: 2, del: 0 });
    expect(editStats(tool("Bash", { command: "ls" }))).toBeNull();
  });
});

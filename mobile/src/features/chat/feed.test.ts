import { describe, expect, it } from "vitest";

import { TurnBuilder } from "@/client/demo/build";
import type { Op } from "@/client/protocol";
import { applyOps, emptySession } from "@/state/session";
import { feed, turns, unmatchedSends, type FeedEntry, type FeedInput } from "./feed";

const T0 = Date.parse("2026-12-01T10:00:00Z");

function session(ops: Op[]) {
  return applyOps(emptySession, { reset: true, ops });
}

function rows(ops: Op[], extra: Partial<FeedInput> = {}): FeedEntry[] {
  const s = session(ops);
  return feed({ blocks: s.blocks, results: s.results, active: false, open: new Set(), ...extra });
}

const types = (e: FeedEntry[]) => e.map((x) => x.type);

function finishedTurn() {
  const t = new TurnBuilder(T0);
  t.user("Fix the bug")
    .thinking(2000)
    .tool("Read", { file_path: "/Users/demo/shop/src/a.ts" }, "x")
    .tool("Bash", { command: "npm test" }, { error: "1 failed" })
    .text("Looked at it.")
    .tool("Edit", { file_path: "/Users/demo/shop/src/a.ts", old_string: "a", new_string: "b" }, "ok")
    .text("Fixed. Tests pass.")
    .done(318_000);
  return t.ops;
}

describe("turns", () => {
  it("starts a turn at user and command blocks and keeps a headless first turn", () => {
    const t = new TurnBuilder(T0);
    t.text("left over").user("hi").text("hello").command("/compact").notice("Context compacted", "compact");
    const s = session(t.ops);
    const ts = turns(s.blocks);
    expect(ts.map((x) => [x.head?.kind ?? null, x.body.length])).toEqual([
      [null, 1],
      ["user", 1],
      ["command", 1],
    ]);
  });
});

describe("feed", () => {
  it("folds a finished turn's calls and keeps everything Claude wrote in view", () => {
    const e = rows(finishedTurn());
    expect(types(e)).toEqual(["user", "fold", "text", "text"]);
    const fold = e[1] as Extract<FeedEntry, { type: "fold" }>;
    expect(fold).toMatchObject({ label: "Worked for 5m 18s", steps: 3, failed: 1, open: false });
    expect(e.slice(2).map((x) => x.type === "text" && x.block.text)).toEqual(["Looked at it.", "Fixed. Tests pass."]);
  });

  it("shows what Claude wrote in a turn that another message cut short", () => {
    const t = new TurnBuilder(T0);
    t.user("Go").text("Checking the pipeline.").tool("Bash", { command: "glab ci status" }, "ok").text("One job failed, reading its log.").tool("Read", { file_path: "a" }, "x");
    t.user("A watcher's event").text("Noted.");
    expect(types(rows(t.ops, { active: true }))).toEqual(["user", "fold", "text", "text", "user", "text"]);
  });

  it("gives work after a duration notice its own fold, live while the agent is at it", () => {
    const t = new TurnBuilder(T0);
    t.user("Go").tool("Read", { file_path: "a" }, "x").text("Waiting for the build.").done(60_000);
    t.text("The build finished, checking it.").tool("Bash", { command: "npm test" });
    const going = rows(t.ops, { active: true });
    expect(types(going)).toEqual(["user", "fold", "text", "text", "tool"]);
    expect(going[4]).toMatchObject({ live: true, running: true });
    const stopped = rows(t.ops, { active: false });
    expect(types(stopped)).toEqual(["user", "fold", "text", "fold", "text"]);
    expect(new Set(stopped.map((x) => x.id)).size).toBe(stopped.length);
  });

  it("opens a fold into groups, text and single calls", () => {
    const ops = finishedTurn();
    const e = rows(ops);
    const opened = rows(ops, { open: new Set([e[1]!.id]) });
    expect(types(opened)).toEqual(["user", "fold", "group", "text", "tool", "text"]);
    const group = opened[2] as Extract<FeedEntry, { type: "group" }>;
    expect(group.summary).toBe("Thought for 2s, read a file, ran a command");
    expect(group).toMatchObject({ count: 2, failed: 1, pending: false, live: false, open: false });
  });

  it("lists a group's calls when the group is open, the last closing the rail", () => {
    const ops = finishedTurn();
    const first = rows(ops);
    const withFold = rows(ops, { open: new Set([first[1]!.id]) });
    const group = withFold[2]!;
    const e = rows(ops, { open: new Set([first[1]!.id, group.id]) });
    // The thought has no text, so only the two calls are listed.
    expect(types(e)).toEqual(["user", "fold", "group", "tool", "tool", "text", "tool", "text"]);
    expect(e.slice(3, 5).map((x) => x.type === "tool" && [x.nested, x.last])).toEqual([
      [true, false],
      [true, true],
    ]);
  });

  it("shows the live turn's work open, its newest group live", () => {
    const t = new TurnBuilder(T0);
    t.user("Migrate").tool("Read", { file_path: "a" }, "x").tool("Bash", { command: "npm run dry" });
    const e = rows(t.ops, { active: true });
    expect(types(e)).toEqual(["user", "group"]);
    expect(e[1]).toMatchObject({ live: true, pending: true });
    // Not live once a reply follows.
    t.text("Done.");
    const after = rows(t.ops, { active: true });
    expect(after[1]).toMatchObject({ live: false });
  });

  it("reads calls without a result in the live turn in the progressive, in rows and summaries", () => {
    const t = new TurnBuilder(T0);
    t.user("Migrate").tool("Read", { file_path: "a" }, "x").tool("Write", { file_path: "/x/totals.ts", content: "" });
    const e = rows(t.ops, { active: true });
    expect(e[1]).toMatchObject({ type: "group", summary: "Read a file, editing a file…" });
    const single = new TurnBuilder(T0);
    single.user("Go").tool("Write", { file_path: "/x/totals.ts", content: "" });
    const s = rows(single.ops, { active: true });
    expect(s[1]).toMatchObject({ type: "tool", running: true });
    // Once the agent stops, a call without a result is no longer running.
    const fold = rows(single.ops, { active: false }).find((x) => x.type === "fold")!;
    const stopped = rows(single.ops, { active: false, open: new Set([fold.id]) });
    expect(stopped.find((x) => x.type === "tool")).toMatchObject({ running: false });
  });

  it("folds the last turn once the agent stops, even without a duration notice", () => {
    const t = new TurnBuilder(T0);
    t.user("Go").tool("Bash", { command: "sleep 100" }).notice("Interrupted");
    const e = rows(t.ops, { active: false });
    expect(types(e)).toEqual(["user", "fold", "notice"]);
    expect(e[1]).toMatchObject({ steps: 1, label: null });
  });

  it("keeps a turn without tools unfolded", () => {
    const t = new TurnBuilder(T0);
    t.user("Hi").thinking(500, "short thought").text("Hello").done(2000);
    expect(types(rows(t.ops))).toEqual(["user", "thought", "text"]);
  });

  it("gives subagents their own row that breaks groups", () => {
    const t = new TurnBuilder(T0);
    t.user("Go")
      .tool("Read", { file_path: "a" }, "x")
      .tool("Task", { description: "Explore", prompt: "map it", subagent_type: "Explore" }, "report")
      .tool("Read", { file_path: "b" }, "y");
    const e = rows(t.ops, { active: true });
    expect(types(e)).toEqual(["user", "tool", "agent", "tool"]);
    expect(e[3]).toMatchObject({ live: true, nested: false });
    expect(e[2]).toMatchObject({ live: false });
  });

  it("ignores results whose call is not loaded", () => {
    const t = new TurnBuilder(T0);
    t.user("Hi").text("Hello");
    const ops: Op[] = [{ op: "result", id: "toolu_elsewhere", text: "x", isError: false }, ...t.ops];
    expect(types(rows(ops))).toEqual(["user", "text"]);
  });

  it("drops the duration notice from view; it labels the fold", () => {
    const e = rows(finishedTurn());
    expect(e.some((x) => x.type === "notice")).toBe(false);
  });
});

describe("pictures of an agent", () => {
  const pic = (id: string, pictures: string[], text = ""): Op => ({ op: "block", block: { kind: "text", id, text, pictures } });
  const read = (id: string): Op[] => [
    { op: "block", block: { kind: "tool", id, name: "Read", input: { file_path: `/w/${id}.png` } } },
    { op: "result", id, text: "", isError: false },
  ];
  const turn = (...body: Op[]): Op[] => [{ op: "block", block: { kind: "user", id: "u", text: "Draw it", images: 0 } }, ...body, { op: "block", block: { kind: "notice", id: "d", text: "Worked for 9s", tone: "duration" } }];

  it("a closed fold shows the pictures read one after another as one row", () => {
    const e = rows(turn(...read("a"), pic("a:pictures", ["1"]), ...read("b"), pic("b:pictures", ["2"]), pic("c:pictures", ["2", "3"]), pic("t", ["4"], "Here it is."), ...read("e"), pic("e:pictures", ["5"])));
    expect(types(e)).toEqual(["user", "fold", "text", "text", "text"]);
    expect(e.slice(2).map((x) => x.type === "text" && [x.id, x.block.text, x.block.pictures])).toEqual([
      ["a:pictures", "", ["1", "2", "3"]],
      ["t", "Here it is.", ["4"]],
      ["e:pictures", "", ["5"]],
    ]);
  });

  it("an open fold keeps each picture after its call", () => {
    const e = rows(turn(...read("a"), pic("a:pictures", ["1"]), ...read("b"), pic("b:pictures", ["2"])), { open: new Set(["fold:u"]) });
    expect(types(e)).toEqual(["user", "fold", "tool", "text", "tool", "text"]);
  });
});

describe("pending sends", () => {
  it("disappear once the transcript holds the message", () => {
    const t = new TurnBuilder(T0);
    t.user("again");
    const before = session(t.ops);
    const p = { id: "1", text: "again ", state: "queued" as const, baseline: 1 };
    expect(unmatchedSends([p], before.blocks)).toHaveLength(1);
    t.user("again");
    const after = session(t.ops);
    expect(unmatchedSends([p], after.blocks)).toHaveLength(0);
  });

  it("show at the end of the feed", () => {
    const t = new TurnBuilder(T0);
    t.user("Hi").text("Hello");
    const e = rows(t.ops, { pending: [{ id: "1", text: "next", state: "sending", baseline: 0 }] });
    expect(types(e)).toEqual(["user", "text", "pending"]);
  });

  it("match slash commands and shell escapes, which the transcript records as command blocks", () => {
    const blocks = [
      { kind: "command" as const, id: "c1", name: "/model", args: "opus" },
      { kind: "command" as const, id: "c2", name: "!", args: "ls  -la" },
      { kind: "command" as const, id: "c3", name: "/clear", args: "" },
    ];
    const p = [
      { id: "1", text: "/model opus", state: "sent" as const, baseline: 0 },
      { id: "2", text: "!ls -la", state: "sent" as const, baseline: 0 },
      { id: "3", text: "/clear", state: "sent" as const, baseline: 0 },
      { id: "4", text: "/compact", state: "sent" as const, baseline: 0 },
    ];
    expect(unmatchedSends(p, blocks).map((x) => x.id)).toEqual(["4"]);
  });

  it("need one new block each when the same text is sent twice", () => {
    const t = new TurnBuilder(T0);
    t.user("ok");
    const s = session(t.ops);
    const p = [
      { id: "1", text: "ok", state: "queued" as const, baseline: 0 },
      { id: "2", text: "ok", state: "queued" as const, baseline: 0 },
    ];
    expect(unmatchedSends(p, s.blocks).map((x) => x.id)).toEqual(["2"]);
  });
});

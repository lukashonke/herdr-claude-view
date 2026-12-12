// Antigravity's CLI (agy): its transcript as display ops, and which conversation a terminal holds.
// Every line here is invented, in the shape agy 1.5 writes.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "fs";
import { join } from "path";
import { AntigravityTranscript, conversationOf, isAgy, lastConversation, logOf, peekLine, systemMessage, toolOf, transcriptPath, userRequest } from "../src/antigravity.ts";
import { parsePs, under } from "../src/codex.ts";
import type { OpsPage } from "../src/protocol.ts";
import type { Session } from "../src/resolve.ts";
import { metaOf, Sessions } from "../src/session.ts";
import { agent, fakeInbox, tmp } from "./helpers.ts";

const step = (step_index: number, type: string, rest: Record<string, unknown> = {}) =>
  JSON.stringify({ step_index, source: type === "USER_INPUT" ? "USER_EXPLICIT" : "MODEL", type, status: "DONE", created_at: "2026-01-01T10:00:00Z", ...rest });
const asked = (i: number, text: string) =>
  step(i, "USER_INPUT", { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-01-01T11:00:00+01:00.\n</ADDITIONAL_METADATA>` });
const ID = "0a000000-0000-4000-8000-00000000000a";

describe("an agy transcript as ops", () => {
  test("a prompt, a reply with calls, their results in order, and the answer", () => {
    const tr = new AntigravityTranscript();
    const { ops } = tr.push([
      asked(0, "fix the cart total"),
      step(1, "PLANNER_RESPONSE", {
        thinking: "The total is computed in cart.ts.",
        content: "Looking at the cart.",
        tool_calls: [
          { name: "read_file", args: { Path: "/w/shop/cart.ts" } },
          { name: "run_command", args: { CommandLine: "npm test", WaitMsBeforeAsync: 5000, toolSummary: "Run the tests" } },
        ],
      }),
      step(2, "GENERIC", { content: "Created At: 2026-01-01T11:00:01+01:00\nCompleted At: 2026-01-01T11:00:01+01:00\nShowing lines 1-1 of 1\n1: const a = 1;" }),
      step(3, "GENERIC", { exit_code: 1, content: "Created At: 2026-01-01T11:00:02+01:00\nCompleted At: 2026-01-01T11:00:03+01:00\nCommand exited with code 1.\n\n1 failed" }),
      step(4, "PLANNER_RESPONSE", { tool_calls: [{ name: "edit_file", args: { Path: "/w/shop/cart.ts", Target: "a = 1", Replacement: "a = 2" } }] }),
      step(5, "GENERIC", { status: "CANCELED", content: "Created At: 2026-01-01T11:00:04+01:00\nCompleted At: 2026-01-01T11:00:05+01:00\nStep was canceled" }),
      step(6, "PLANNER_RESPONSE", { content: "Fixed." }),
      step(6, "PLANNER_RESPONSE", { content: "Fixed." }),
      "not json",
    ]);
    expect(ops.map((o) => (o.op === "block" ? o.block.kind : "result"))).toEqual(["user", "thinking", "text", "tool", "tool", "result", "result", "tool", "result", "text"]);
    expect(ops[0]).toMatchObject({ block: { kind: "user", id: "s0", text: "fix the cart total" } });
    expect(ops[3]).toMatchObject({ block: { id: "s1:0", name: "Read", input: { file_path: "/w/shop/cart.ts" } } });
    expect(ops[4]).toMatchObject({ block: { id: "s1:1", name: "Bash", input: { command: "npm test", description: "Run the tests" } } });
    expect(ops[5]).toEqual({ op: "result", id: "s1:0", text: "Showing lines 1-1 of 1\n1: const a = 1;", isError: false });
    expect(ops[6]).toEqual({ op: "result", id: "s1:1", text: "Command exited with code 1.\n\n1 failed", isError: true });
    expect(ops[7]).toMatchObject({ block: { name: "Edit", input: { file_path: "/w/shop/cart.ts", old_string: "a = 1", new_string: "a = 2" } } });
    expect(ops[8]).toMatchObject({ id: "s4:0", isError: true, text: "Step was canceled" });
    expect(tr.title).toBe("fix the cart total");
    expect(tr.badLines).toBe(1);
  });

  test("a message from another agent, a background task's result, and a step of an unknown kind", () => {
    const system =
      'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-01-01T10:00:09Z sender=x/task-10 priority=MESSAGE_PRIORITY_HIGH content=Task id "x/task-10" finished with result:\nDuration: 12s\nCommand exited with code 0.\n\nNo output from the command.\nLog: file:///h/brain/x/tasks/task-10.log\n</SYSTEM_MESSAGE>';
    const { ops } = new AntigravityTranscript().push([asked(0, '<hc from="t7">review the branch</hc>'), step(1, "SYSTEM_MESSAGE", { content: system }), step(2, "CHECKPOINT", { content: "Saved." }), step(3, "CHECKPOINT")]);
    expect(ops[0]).toMatchObject({ block: { kind: "user", text: "review the branch", from: "t7" } });
    expect(ops[1]).toMatchObject({ block: { kind: "notice", text: "Background task-10 finished with result:\nDuration: 12s\nCommand exited with code 0.\n\nNo output from the command." } });
    expect(ops[2]).toMatchObject({ block: { kind: "notice", text: "Saved." } });
    expect(ops).toHaveLength(3);
    expect(systemMessage("plain")).toBe("plain");
    expect(userRequest("<USER_SETTINGS_CHANGE>\nx\n</USER_SETTINGS_CHANGE>\nhello")).toBe("hello");
  });

  test("tool calls by their arguments, and the inbox's preview line", () => {
    expect(toolOf("write_to_file", { TargetFile: "/w/a.ts", CodeContent: "x" })).toEqual({ name: "Write", input: { file_path: "/w/a.ts", content: "x" } });
    expect(toolOf("search_web", { query: "expo 58", domain: "expo.dev" })).toEqual({ name: "WebSearch", input: { query: "expo 58" } });
    expect(toolOf("grep_search", { Query: "applyCoupon", SearchPath: "/w" })).toEqual({ name: "Grep", input: { pattern: "applyCoupon", path: "/w" } });
    expect(toolOf("read_url_content", { Url: "https://example.com" })).toEqual({ name: "WebFetch", input: { url: "https://example.com" } });
    expect(toolOf("browser_subagent", { Task: "open the page", Steps: 3 })).toEqual({ name: "browser_subagent", input: { Task: "open the page", Steps: 3 } });
    expect(peekLine(step(6, "PLANNER_RESPONSE", { content: "All done." }))).toBe("All done.");
    expect(peekLine(step(6, "PLANNER_RESPONSE", { tool_calls: [] }))).toBeNull();
    expect(peekLine(asked(0, 'he said "PLANNER_RESPONSE" and "content"'))).toBeNull();
  });
});

describe("which conversation an agy terminal holds", () => {
  test("the agy program under the terminal's shell", () => {
    const procs = parsePs(["  100     1 Thu Jan  1 10:00:00 2026 /bin/zsh -l", "  101   100 Thu Jan  1 10:00:01 2026 agy", "  102     1 Thu Jan  1 10:00:01 2026 /usr/bin/agynot"].join("\n"));
    expect(under(procs, 100, isAgy)?.pid).toBe(101);
    expect(under(procs, 102, isAgy)).toBeNull();
  });

  test("the conversation it holds open while working, else the one its log named last", () => {
    const open = `p101\nfcwd\nn/w/shop\nf1\nn/h/agy/log/cli-20260101_100001.log\nf113\nn/h/agy/conversations/${ID}.db\nf114\nn/h/agy/conversations/${ID}.db-wal\n`;
    expect(conversationOf(open)).toEqual({ home: "/h/agy", id: ID });
    expect(conversationOf("p101\nfcwd\nn/w/shop\n")).toBeNull();
    expect(logOf(open)).toBe("/h/agy/log/cli-20260101_100001.log");
    expect(logOf("n/h/agy/log/other.txt\n")).toBeNull();
    const other = ID.replace(/a$/, "b");
    const log = [
      `I0101 10:00:02.1 1 server.go:1432] Created conversation ${other} (backend=BACKEND_TYPE_UNSPECIFIED)`,
      `I0101 10:00:03.1 1 server.go:3378] ListConversations returning 2 summaries`,
      `I0101 10:05:00.1 1 conversation_manager.go:1811] Streaming conversation ${ID}`,
      `I0101 10:05:01.1 1 server.go:3229] Tool confirmation for conversation ${other}`,
    ].join("\n");
    expect(lastConversation(log)).toBe(ID);
    expect(lastConversation("nothing here")).toBeNull();
    expect(transcriptPath("/h/agy", ID)).toBe(`/h/agy/brain/${ID}/.system_generated/logs/transcript_full.jsonl`);
  });
});

describe("an agy terminal's feed and meta", () => {
  test("the feed pages its conversation by turns, and none yet says so", async () => {
    const path = join(tmp(), "transcript_full.jsonl");
    writeFileSync(path, [asked(0, "first"), step(1, "PLANNER_RESPONSE", { content: "one" }), asked(2, "second"), step(3, "PLANNER_RESPONSE", { content: "two" })].join("\n") + "\n");
    const t = agent("hcv-test-nowhere-agy", { status: { app: "antigravity", state: "idle" } });
    const pickAntigravity = (): Session => ({ path, sessionId: ID, cwd: "/w", guess: false });
    const feed = new Sessions(fakeInbox([t]), { pickAntigravity }).get(t.address)!;
    const last = (await feed.history(null, 1)) as OpsPage;
    expect(last.ops).toMatchObject([{ block: { kind: "user", text: "second" } }, { block: { kind: "text", text: "two" } }]);
    expect(((await feed.history(last.earlier, 1)) as OpsPage).ops[0]).toMatchObject({ block: { text: "first" } });

    const none = new Sessions(fakeInbox([t]), { pickAntigravity: () => null }).get(t.address)!;
    expect(await none.history(null, 1)).toEqual({ error: "Antigravity has no conversation yet: send its first message here" });
  });

  test("the gate is herdr's own", () => {
    expect(metaOf({ state: "live", status: { app: "antigravity", state: "idle" } }, "> \n? for shortcuts", "t")).toEqual({ title: "t", state: "idle", input: { ok: true, working: false }, prompt: null });
    expect(metaOf({ state: "live", status: { app: "antigravity", state: "blocked" } }, "Run this command?", "t").prompt).toBeNull();
  });
});

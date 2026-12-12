// Codex conversations: the file as display ops, which file belongs to which terminal, and the
// live feed and meta of a Codex terminal. Every line here is invented, in the shape Codex 0.177 writes.

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { backgroundOf } from "../src/footer.ts";
import { chooseRollout, codexUnder, CodexTranscript, commandLine, hunks, isCodex, parsePs, peekLine, rolloutsOf, type Rollout } from "../src/codex.ts";
import type { OpsPage } from "../src/protocol.ts";
import type { Session } from "../src/resolve.ts";
import { metaOf, Sessions } from "../src/session.ts";
import { agent, fakeInbox, tmp } from "./helpers.ts";

const line = (type: string, payload: unknown, ts = "2026-01-01T10:00:00.000Z") => JSON.stringify({ timestamp: ts, ordinal: 0, type, payload });
const item = (it: Record<string, unknown>) => line("event_msg", { type: "item_completed", thread_id: "th", turn_id: "tu", item: it });
const said = (id: string, text: string) => item({ type: "UserMessage", id, content: [{ type: "text", text, text_elements: [] }] });
const answered = (id: string, text: string, phase = "final_answer") => item({ type: "AgentMessage", id, content: [{ type: "Text", text }], phase });
const kinds = (ops: { op: string; block?: { kind: string } }[]) => ops.map((o) => (o.op === "block" ? o.block!.kind : "result"));

describe("a Codex conversation as ops", () => {
  test("messages, commands, file changes and the end of a turn", () => {
    const tr = new CodexTranscript();
    const { ops, reset } = tr.push([
      line("session_meta", { id: "th", cwd: "/w/shop" }),
      line("event_msg", { type: "task_started", turn_id: "tu" }),
      // What Codex sends the model is in response_item lines: instructions, the same messages again, raw tool calls.
      line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions" }] }),
      said("u1", "fix the cart total"),
      line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "fix the cart total" }] }),
      answered("a1", "I'll look at the cart first.", "commentary"),
      item({ type: "Reasoning", id: "r1", summary_text: [], raw_content: [] }),
      item({ type: "CommandExecution", id: "x1", command: ["/bin/zsh", "-lc", "npm test"], aggregated_output: "1 failed", exit_code: 1, status: "completed" }),
      item({ type: "FileChange", id: "f1", status: "completed", stdout: "", stderr: "", changes: {
        "/w/shop/new.ts": { type: "add", content: "export {}\n" },
        "/w/shop/cart.ts": { type: "update", unified_diff: "@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n", move_path: null },
        "/w/shop/old.ts": { type: "delete", content: "x\n" },
      } }),
      item({ type: "ImageView", id: "i1", path: "file:///w/shop/shot.png" }),
      answered("a2", "Fixed."),
      line("event_msg", { type: "token_count" }),
      line("event_msg", { type: "task_complete", turn_id: "tu", last_agent_message: "Fixed.", duration_ms: 75_000 }),
      "not json",
    ]);
    expect(reset).toBe(false);
    expect(kinds(ops)).toEqual(["user", "text", "tool", "result", "tool", "result", "tool", "result", "tool", "result", "tool", "result", "text", "notice"]);
    expect(ops[0]).toMatchObject({ block: { kind: "user", id: "u1", text: "fix the cart total", images: 0 } });
    expect(ops[2]).toMatchObject({ block: { name: "Bash", input: { command: "npm test" } } });
    expect(ops[3]).toEqual({ op: "result", id: "x1", text: "1 failed", isError: true });
    expect(ops[4]).toMatchObject({ block: { id: "f1:0", name: "Write", input: { file_path: "/w/shop/new.ts", content: "export {}\n" } } });
    expect(ops[6]).toMatchObject({ block: { id: "f1:1", name: "MultiEdit", input: { file_path: "/w/shop/cart.ts", edits: [{ old_string: "const a = 1;\nconst b = 2;", new_string: "const a = 1;\nconst b = 3;" }] } } });
    expect(ops[8]).toMatchObject({ block: { id: "f1:2", name: "Delete", input: { file_path: "/w/shop/old.ts" } } });
    expect(ops[10]).toMatchObject({ block: { name: "Read", input: { file_path: "/w/shop/shot.png" } } });
    expect(ops.at(-1)).toMatchObject({ block: { kind: "notice", text: "Worked for 1m 15s", tone: "duration" } });
    expect(tr.title).toBe("fix the cart total");
    expect(tr.badLines).toBe(1);
  });

  test("a message from another agent, an interrupt, an error, and an item of an unknown kind", () => {
    const { ops } = new CodexTranscript().push([
      said("u1", '<hc from="t7">review the branch</hc>'),
      line("event_msg", { type: "turn_aborted", reason: "interrupted", duration_ms: 900 }),
      said("u2", "again"),
      line("event_msg", { type: "task_complete", error: { message: '{"type":"error","error":{"message":"Model is overloaded"}}' }, duration_ms: 1200 }),
      item({ type: "CollabToolCall", id: "k1", tool: "spawn", status: "completed" }),
      item({ type: "Reasoning", id: "r1", summary_text: ["Checking the totals"] }),
      said("u2", "again"),
    ]);
    expect(ops[0]).toMatchObject({ block: { kind: "user", text: "review the branch", from: "t7" } });
    expect(ops[1]).toMatchObject({ block: { kind: "notice", text: "Interrupted" } });
    expect(ops[3]).toMatchObject({ block: { kind: "notice", text: "Model is overloaded", tone: "error" } });
    expect(ops[4]).toMatchObject({ block: { kind: "notice", text: "Worked for 1s" } });
    expect(ops[5]).toMatchObject({ block: { kind: "tool", name: "CollabToolCall", input: { tool: "spawn" } } });
    expect(ops[7]).toMatchObject({ block: { kind: "thinking", text: "Checking the totals" } });
    expect(ops).toHaveLength(8); // the item written twice shows once
  });

  test("a command line, a diff's hunks, and the inbox's preview line", () => {
    expect(commandLine(["/bin/bash", "-c", "ls -la"])).toBe("ls -la");
    expect(commandLine(["git", "status"])).toBe("git status");
    expect(hunks("--- a\n+++ b\n@@ -1 +1,2 @@\n-hi\n+hello\n+bye\n\\ No newline at end of file\n@@ -9 +10 @@\n-x\n+y\n")).toEqual([
      { old_string: "hi", new_string: "hello\nbye" },
      { old_string: "x", new_string: "y" },
    ]);
    expect(peekLine(answered("a1", "All **done**."))).toBe("All **done**.");
    expect(peekLine(said("u1", 'he said "AgentMessage"'))).toBeNull();
  });
});

describe("which conversation a Codex terminal writes", () => {
  const T = Date.parse("2026-01-01T10:00:00Z");
  const r = (id: string, createdS: number, mtimeS = createdS): Rollout => ({ path: `/s/${id}.jsonl`, id, cwd: "/w", created: T + createdS * 1000, mtime: T + mtimeS * 1000 });

  test("the Codex program under the terminal's shell, never its app server", () => {
    const procs = parsePs(
      [
        "  100     1 Thu Jan  1 10:00:00 2026 /bin/zsh -l",
        "  101   100 Thu Jan  1 10:00:01 2026 sh",
        "  102   101 Thu Jan  1 10:00:02 2026 /Users/demo/.local/bin/codex resume",
        "  200     1 Thu Jan  1 09:00:00 2026 /Users/demo/.codex/packages/bin/codex app-server --listen unix://",
        "  300     1 Thu Jan  1 09:00:00 2026 /Applications/My App.app/Contents/MacOS/app --flag",
        "garbage",
      ].join("\n"),
    );
    expect(procs).toHaveLength(5);
    expect(codexUnder(procs, 100)).toMatchObject({ pid: 102, started: new Date(2026, 0, 1, 10, 0, 2).getTime() });
    expect(codexUnder(procs, 102)?.pid).toBe(102);
    expect(codexUnder(procs, 300)).toBeNull();
    expect(procs.filter(isCodex).map((p) => p.pid)).toEqual([102]);
  });

  test("a new thread, a /new, a resumed thread, and two Codex programs in one folder", () => {
    // Started at T: the thread made 3 s later is its own; an older one touched since is not.
    expect(chooseRollout([r("old", -3600, 20), r("mine", 3)], T)).toEqual({ rollout: r("mine", 3), guess: false });
    // /new: the newest of its own.
    expect(chooseRollout([r("first", 3), r("second", 600)], T)?.rollout.id).toBe("second");
    // Nothing made since it started: it resumed the one written since.
    expect(chooseRollout([r("stale", -7200, -3000), r("resumed", -3600, 40)], T)).toEqual({ rollout: r("resumed", -3600, 40), guess: false });
    expect(chooseRollout([r("stale", -7200, -3000)], T)).toBeNull();
    // Another Codex started 100 s later in the same folder: threads from then on are taken as its own.
    const two = [r("mine", 3), r("theirs", 104)];
    expect(chooseRollout(two, T, [T + 100_000])).toEqual({ rollout: r("mine", 3), guess: true });
    expect(chooseRollout(two, T + 100_000, [T])).toEqual({ rollout: r("theirs", 104), guess: true });
  });

  test("the conversation files of a folder: the person's own threads only", () => {
    const home = tmp();
    const day = join(home, "sessions/2026/01/01");
    mkdirSync(day, { recursive: true });
    const file = (id: string, meta: Record<string, unknown>) =>
      writeFileSync(join(day, `rollout-2026-01-01T10-00-00-${id}.jsonl`), `${line("session_meta", { id, timestamp: "2026-01-01T10:00:00.000Z", ...meta })}\n`);
    const a = "01a00000-0000-7000-8000-00000000000a";
    file(a, { cwd: "/w/shop", source: "vscode", thread_source: "user", base_instructions: "x".repeat(200_000) });
    file("01a00000-0000-7000-8000-00000000000b", { cwd: "/w/other", thread_source: "user" });
    file("01a00000-0000-7000-8000-00000000000c", { cwd: "/w/shop", source: { subagent: { other: "guardian" } }, thread_source: "guardian_review" });
    writeFileSync(join(day, "notes.txt"), "x");
    const found = rolloutsOf("/w/shop", 0, home);
    expect(found.map((x) => x.id)).toEqual([a]);
    expect(found[0]!.created).toBe(Date.parse("2026-01-01T10:00:00.000Z"));
    expect(rolloutsOf("/w/shop", Date.now() + 60_000, home)).toEqual([]);
    expect(rolloutsOf("/w/shop", 0, join(home, "nowhere"))).toEqual([]);
  });
});

describe("a Codex terminal's feed and meta", () => {
  test("the feed pages a Codex conversation by turns", async () => {
    const path = join(tmp(), "rollout.jsonl");
    writeFileSync(path, [said("u1", "first"), answered("a1", "one"), said("u2", "second"), answered("a2", "two")].join("\n") + "\n");
    const t = agent("hcv-test-nowhere-codex", { status: { app: "codex", state: "idle" } });
    const pickCodex = (): Session => ({ path, sessionId: "th", cwd: "/w", guess: false });
    const feed = new Sessions(fakeInbox([t]), { pickCodex }).get(t.address)!;
    const last = (await feed.history(null, 1)) as OpsPage;
    expect(last.ops).toMatchObject([{ block: { kind: "user", text: "second" } }, { block: { kind: "text", text: "two" } }]);
    const first = (await feed.history(last.earlier, 1)) as OpsPage;
    expect(first.ops[0]).toMatchObject({ block: { text: "first" } });
    expect(first.earlier).toBeNull();
  });

  test("no conversation yet", async () => {
    const t = agent("hcv-test-nowhere-codex2", { status: { app: "codex", state: "idle" } });
    const feed = new Sessions(fakeInbox([t]), { pickCodex: () => null }).get(t.address)!;
    expect(await feed.history(null, 1)).toEqual({ ops: [], earlier: null }); // an empty chat, ready for the first message
  });

  test("the gate is herdr's own, and Codex's background terminals are counted", () => {
    const screen = "• Working (24s • esc to interrupt) · 2 background terminals running · /ps to view · /stop to close\n\n› Ask Codex to do anything\n\n  model · ~/shop\n";
    const working = metaOf({ state: "live", status: { app: "codex", state: "working" } }, screen, "t");
    expect(working).toEqual({ title: "t", state: "working", input: { ok: true, working: true }, prompt: null, background: [{ count: 2, label: "background terminals" }] });
    const blocked = metaOf({ state: "live", status: { app: "codex", state: "blocked" } }, "Allow command?", "t");
    expect(blocked.input).toEqual({ ok: false, reason: "The program is waiting for an answer in the terminal" });
    expect(blocked.prompt).toBeNull();
    expect(backgroundOf("  1 background terminal running · /ps to view · /stop to close\n› hi")).toEqual([{ count: 1, label: "background terminal" }]);
  });
});

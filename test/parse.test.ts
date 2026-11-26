import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Transcript, type Op } from "../src/parse.ts";
import { Tail } from "../src/tail.ts";
import { inputBox } from "../src/input.ts";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8").split("\n");
const summary = (ops: Op[]) =>
  ops.map((o) => {
    if (o.op === "result") return `result ${o.id}`;
    const b = o.block;
    switch (b.kind) {
      case "user":
        return `user${b.from ? `(${b.from})` : ""} ${b.text}`;
      case "command":
        return `command ${b.name} ${b.args}`;
      case "text":
        return `text ${b.text.split("\n")[0]}`;
      case "thinking":
        return `thinking ${b.ms}`;
      case "tool":
        return `tool ${b.name}`;
      case "notice":
        return `${b.tone} ${b.text}`;
    }
  });

describe("Transcript", () => {
  test("keeps the conversation and drops what Claude Code injects", () => {
    const t = new Transcript();
    const { reset, ops } = t.push(fixture("basic.jsonl"));
    expect(reset).toBe(false);
    expect(summary(ops)).toEqual([
      "command /model opus",
      "output Set model to Opus",
      "user Why does the checkout total skip the discount?",
      "thinking 4200",
      "tool Bash",
      "result toolu_bash",
      "tool Edit",
      "result toolu_edit",
      "text The discount was **hard-coded to 0**.",
      "duration Worked for 1m 15s",
      "user also add a test",
      "user(reviewer) Looks good to me.",
      'info Background command "npm test" completed',
      "info Interrupted",
      'error Unrecognized transcript content: assistant block "server_tool_use"',
      "compact Context compacted",
    ]);
    expect(t.title).toBe("Checkout discount");
  });

  test("hides a rewound branch but keeps results of parallel tool calls", () => {
    const { ops } = new Transcript().push(fixture("rewind.jsonl"));
    expect(summary(ops)).toEqual([
      "user Prompt B",
      "tool Read",
      "tool Read",
      "result t1",
      "result t2",
      "text Answer to B",
    ]);
  });

  test("live updates append, and a rewind arriving later resets the page", () => {
    const lines = fixture("rewind.jsonl").filter(Boolean);
    const t = new Transcript();
    // Before the rewind, prompt A and its answer are the conversation.
    expect(summary(t.push(lines.slice(0, 2)).ops)).toEqual(["user Prompt A, later rewound", "text Answer to A"]);
    const after = t.push(lines.slice(2));
    expect(after.reset).toBe(true);
    expect(summary(after.ops)[0]).toBe("user Prompt B");
    expect(t.push([]).ops).toEqual([]);
  });

  test("a growing file gives the same result as reading it whole", () => {
    const lines = fixture("basic.jsonl");
    const whole = new Transcript().push(lines).ops;
    const t = new Transcript();
    const parts = [...t.push(lines.slice(0, 7)).ops, ...t.push(lines.slice(7, 15)).ops, ...t.push(lines.slice(15)).ops];
    expect(parts).toEqual(whole);
  });
});

test("Tail returns only complete lines, across writes that split a line and a character", () => {
  const path = join(mkdtempSync(join(tmpdir(), "hcv-")), "s.jsonl");
  writeFileSync(path, '{"a":1}\n{"b":"pří');
  const tail = new Tail(path);
  expect(tail.read()).toEqual(['{"a":1}']);
  // "š" is two bytes; cut it in half.
  const rest = Buffer.from('liš"}\n');
  appendFileSync(path, rest.subarray(0, 3));
  expect(tail.read()).toEqual([]);
  appendFileSync(path, rest.subarray(3));
  expect(tail.read()).toEqual(['{"b":"příliš"}']);
  writeFileSync(path, "");
  expect(tail.read()).toBeNull(); // shrank: the caller starts over
});

describe("inputBox", () => {
  const rule = "─".repeat(60);
  const screen = (...lines: string[]) => ["⏺ Done.", "", ...lines, "  ⏵⏵ auto mode on"].join("\n");

  test("an empty box, or one showing a suggestion, has no draft", () => {
    expect(inputBox(screen(rule, "❯ ", rule))).toEqual({ draft: "" });
    expect(inputBox(screen(rule, '❯ Try "fix lint errors"', rule))).toEqual({ draft: "" });
  });

  test("finds the person's draft, over several lines", () => {
    expect(inputBox(screen(rule, "❯ first line", "  second line", rule))).toEqual({ draft: "first line\n  second line" });
  });

  test("reads the box under a rule that carries the session name, also cut short", () => {
    const named = (name: string) => `${"─".repeat(40)} ${name} ─`;
    const footer = ["   𖠰 main  shop  |  Opus 5.5  high", "  ⏵⏵ auto mode on · 2 shells · ↓ to manage", "  ⏺ main", "  ◯ general-purpose  waiting on 1 shell"];
    expect(inputBox(screen("  ✓ Update installed · Restart to update", named("Checkout discount"), "❯\u00a0", rule, ...footer))).toEqual({ draft: "" });
    expect(inputBox(screen(named("INC-1578: cart merge at login…"), "❯ half typed", rule, ...footer))).toEqual({ draft: "half typed" });
  });

  test("a permission prompt or menu is not a box", () => {
    const prompt = screen("❯ Run date > stamp.txt", rule, " Bash command", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", " Esc to cancel");
    expect(inputBox(prompt)).toBeNull();
    expect(inputBox(screen(rule, "❯ no closing rule"))).toBeNull();
    // A box-like shape higher up, with a dialog's frame below it, is history, not the box.
    expect(inputBox(screen(rule, "❯ ", rule, "⏺ Running…", rule, " Do you want to proceed?", " ❯ 1. Yes"))).toBeNull();
  });
});

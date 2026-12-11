import { expect, test } from "bun:test";
import { backgroundOf } from "../src/footer";

const RULE = "─".repeat(60);
const screen = (...tail: string[]) => ["⏺ Done.", "", RULE, "❯ ", RULE, "   main  |  Opus 5.5  high", "   (+0,-0)", ...tail].join("\n");

test("reads the counts off the mode line, in Claude's words", () => {
  expect(backgroundOf(screen("  ⏵⏵ auto mode on · 6 background tasks · ← 12 agents · ↓ to manage"))).toEqual([
    { count: 6, label: "background tasks" },
    { count: 12, label: "agents" },
  ]);
  expect(backgroundOf(screen("  ⏵⏵ auto mode on · 1 shell · ⧉ 2 · esc to interrupt · ← 1 agent · ↓ to manage"))).toEqual([
    { count: 1, label: "shell" },
    { count: 1, label: "agent" },
  ]);
});

test("finds the line above Claude's list of agents", () => {
  const s = screen("  ⏵⏵ auto mode on · 2 background tasks · ← 3 agents · ↓ to manage", "", "  ● main", "  ○ content-pipeline   Content build step", "  ○ content-skills     Move skills");
  expect(backgroundOf(s)).toEqual([
    { count: 2, label: "background tasks" },
    { count: 3, label: "agents" },
  ]);
});

test("nothing when the line names nothing running", () => {
  expect(backgroundOf(screen("  ⏵⏵ accept edits on (shift+tab to cycle)"))).toEqual([]);
  expect(backgroundOf(screen("  ⏵⏵ auto mode on · ⧉ 2 · esc to interrupt"))).toEqual([]);
  expect(backgroundOf("")).toEqual([]);
});

test("text in the chat is not the mode line", () => {
  const s = ["⏺ I started 4 agents · 2 shells", ...Array(20).fill("⏺ more"), RULE, "❯ ", RULE, "  ⏵⏵ auto mode on"].join("\n");
  expect(backgroundOf(s)).toEqual([]);
});

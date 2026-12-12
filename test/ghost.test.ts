import { expect, test } from "bun:test";
import { boxIsSuggestion, emptyBox, styledLines, withoutSuggestion } from "../src/ghost";
import { gateOf, inputBox } from "../src/input";

const RULE = "─".repeat(60);
const GREY = "\x1b[0m\x1b[38;2;136;136;136m";
// As `hc attach --observe` paints Claude Code 2.1.345: NBSP after the prompt, the rules grey,
// the suggestion dim, typed text in the default style.
const paint = (box: string) =>
  `\x1b]10;?\x1b\\\x1b[?1049l\x1b[H\x1b[2J\x1b[0m⏺ Should I also create c.txt?\r\n\r\n${GREY}${RULE}\x1b[0m\r\n❯\xa0${box}\r\n${GREY}${RULE}\x1b[0m\r\n  \x1b[0m\x1b[38;5;140mSonnet\xa05.5\x1b[0m\r\n  ⏵⏵ auto mode on\x1b]1337;x=y\x07`;
const plain = (box: string) => ["⏺ Should I also create c.txt?", "", RULE, `❯ ${box}`, RULE, "  Sonnet 5.5", "  ⏵⏵ auto mode on"].join("\n");

const SUGGESTED = paint("\x1b[0m\x1b[2myes, create c.txt\x1b[0m");
const TYPED = paint("yes, create c.txt");

test("reads each character's dim flag and skips other sequences", () => {
  const lines = styledLines(SUGGESTED);
  const box = lines.find((l) => l.text.startsWith("❯"))!;
  expect(box.text).toBe("❯ yes, create c.txt");
  expect(box.dim.slice(0, 2)).toEqual([false, false]);
  expect(box.dim.slice(2).every(Boolean)).toBe(true);
  // A colour's own numbers are not styles: 38;2;136;136;136 holds no "2 = dim".
  expect(lines.find((l) => l.text.startsWith("─"))!.dim.some(Boolean)).toBe(false);
  expect(lines.at(-1)!.text).toBe("  ⏵⏵ auto mode on");
});

test("a box drawn all dim is Claude's suggestion; typed text is not", () => {
  expect(boxIsSuggestion(SUGGESTED, "yes, create c.txt")).toBe(true);
  expect(boxIsSuggestion(TYPED, "yes, create c.txt")).toBe(false);
  // Typed text in front of what is left of a suggestion, or a box that changed since the plain read.
  expect(boxIsSuggestion(paint("no\x1b[2m, create c.txt\x1b[0m"), "no, create c.txt")).toBe(false);
  expect(boxIsSuggestion(SUGGESTED, "something else")).toBe(false);
  expect(boxIsSuggestion("", "yes")).toBe(false);
});

test("the suggestion no longer closes the composer", async () => {
  const t = { state: "live", status: { app: "claude-code", state: "done" } };
  const screen = plain("yes, create c.txt");
  expect(gateOf(t, screen)).toMatchObject({ ok: false, draft: "yes, create c.txt" });
  const seen = await withoutSuggestion("t1", screen, 0, async () => SUGGESTED);
  expect(inputBox(seen)).toEqual({ draft: "" });
  expect(gateOf(t, seen)).toEqual({ ok: true, working: false });
  // A real draft, and a screen that can't be read with styles, stay closed.
  expect(await withoutSuggestion("t1", screen, 0, async () => TYPED)).toBe(screen);
  expect(await withoutSuggestion("t1", screen, 0, async () => null)).toBe(screen);
});

test("looks once per text within the memo time, and not at all at an empty box", async () => {
  let reads = 0;
  const read = async () => (reads++, SUGGESTED);
  const screen = plain("yes, create c.txt");
  await withoutSuggestion("t9", screen, 10_000, read);
  await withoutSuggestion("t9", screen, 10_000, read);
  expect(reads).toBe(1);
  await withoutSuggestion("t9", plain(""), 10_000, read);
  expect(reads).toBe(1);
  await withoutSuggestion("t9", screen, 10_000, read);
  expect(reads).toBe(2);
  expect(await withoutSuggestion("t9", undefined, 0, read)).toBeUndefined();
});

test("empties a box of several lines", () => {
  const s = ["x", RULE, "❯ one", "  two", RULE, "  status"].join("\n");
  expect(emptyBox(s)).toBe(["x", RULE, "❯ ", RULE, "  status"].join("\n"));
});

// Antigravity's dialogs as buttons. The screens are invented, in the shape agy 1.5 draws them.

import { describe, expect, test } from "bun:test";
import { readAgyDialog } from "../src/agyprompt.ts";
import { answerPlan } from "../src/prompt.ts";
import { metaOf } from "../src/session.ts";

const RULE = "─".repeat(120);
const blocked = { state: "blocked", kind: "permission" };
const command = (cursor = 1, body = ["", "Requesting permission for:", "   npm run deploy", ""]) =>
  [
    "● Explored 1 file (package.json)",
    "",
    "Command",
    RULE,
    ...body,
    "Run this command?",
    ...["Yes, run command", "Yes, and always allow in this conversation for commands that start with 'npm'", "Yes, and always allow for commands that start with 'npm' (Persist to settings.json)", "No, cancel"].map(
      (l, i) => `${i + 1 === cursor ? "> " : "  "}${i + 1}. ${l}`,
    ),
    "",
    "  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command",
    `esc to cancel${" ".repeat(60)}accept-edits · Gemini · medium`,
    "",
  ].join("\n");
const trust = ["", "Accessing workspace:", "", "/w/shop", "", "Do you trust the contents of this project?", "", "Antigravity CLI requires permission to read, edit, and execute files here.", "", "> Yes, I trust this folder", "  No, exit", "", "  ↑/↓ Navigate · enter Confirm", `${" ".repeat(90)}auto · Gemini · medium`].join("\n");

describe("an agy dialog as buttons", () => {
  test("a command's permission request, and the keys of an answer", () => {
    const d = readAgyDialog(command(2), blocked, "s1")!;
    expect(d.prompt).toMatchObject({ kind: "permission", title: "Run this command?", detail: "Requesting permission for:\n   npm run deploy" });
    expect(d.prompt.options.map((o) => [o.label, o.selected])).toEqual([
      ["Yes, run command", false],
      ["Yes, and always allow in this conversation for commands that start with 'npm'", true],
      ["Yes, and always allow for commands that start with 'npm' (Persist to settings.json)", false],
      ["No, cancel", false],
    ]);
    expect(d).toMatchObject({ count: 4, cursor: 2, input: null, confirm: false, enter: true });
    // No digits: the cursor goes to the option, then Enter.
    expect(answerPlan(d, { option: d.prompt.options[3]!.id })).toEqual({ keys: ["down", "down", "enter"] });
    expect(answerPlan(d, { option: d.prompt.options[0]!.id })).toEqual({ keys: ["up", "enter"] });
    expect(answerPlan(d, { option: d.prompt.options[1]!.id })).toEqual({ keys: ["enter"] });
    expect(answerPlan(d, { option: "1.0000000000000000" })).toEqual({ refuse: "The dialog changed; look at it again" });
    expect(answerPlan(d, { option: d.prompt.options[0]!.id, text: "x" })).toEqual({ refuse: "This option takes no text" });
    expect(answerPlan(d, { move: "next" })).toEqual({ refuse: "This dialog has one step" });
  });

  test("the reason agy gives, a wrapped option, and ids that name the dialog and the blocked state", () => {
    const withReason = command(1, ["", "Reason: It overwrites a file outside the workspace.", "Requesting permission for:", "   cp a ~/b", ""]);
    const d = readAgyDialog(withReason, blocked, "s1")!;
    expect(d.prompt.detail).toBe("Reason: It overwrites a file outside the workspace.\nRequesting permission for:\n   cp a ~/b");
    const wrapped = command(1).replace("that start with 'npm' (Persist", "that\n     start with 'npm' (Persist");
    expect(readAgyDialog(wrapped, blocked)!.prompt.options[2]!.label).toBe("Yes, and always allow for commands that start with 'npm' (Persist to settings.json)");
    const id = (screen: string, salt: string) => readAgyDialog(screen, blocked, salt)!.prompt.options[0]!.id;
    expect(id(command(1), "s1")).toBe(id(command(3), "s1")); // the cursor moved: the same dialog
    expect(id(command(1), "s1")).not.toBe(id(command(1), "s2"));
    expect(id(command(1), "s1")).not.toBe(id(withReason, "s1"));
  });

  test("the folder trust question", () => {
    const d = readAgyDialog(trust, blocked)!;
    expect(d.prompt).toMatchObject({
      title: "Do you trust the contents of this project?",
      detail: "Accessing workspace:\n\n/w/shop\n\nAntigravity CLI requires permission to read, edit, and execute files here.",
    });
    expect(d.prompt.options.map((o) => o.label)).toEqual(["Yes, I trust this folder", "No, exit"]);
    expect(answerPlan(d, { option: d.prompt.options[1]!.id })).toEqual({ keys: ["down", "enter"] });
  });

  test("anything not known for sure gives null", () => {
    expect(readAgyDialog(command(1), { state: "working" })).toBeNull();
    expect(readAgyDialog(command(1).replace("> 1.", "  1."), blocked)).toBeNull(); // no cursor
    expect(readAgyDialog(command(1).replace("  2.", "> 2."), blocked)).toBeNull(); // two cursors
    expect(readAgyDialog(command(1).replace("  3.", "  5."), blocked)).toBeNull(); // not 1..N
    expect(readAgyDialog(command(1).replace(`Command\n${RULE}\n`, ""), blocked)).toBeNull(); // the header scrolled off
    expect(readAgyDialog(command(1).replace("  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command\n", ""), blocked)).toBeNull();
    expect(readAgyDialog(trust.replace("Do you trust the contents of this project?", "Pick one"), blocked)).toBeNull();
    expect(readAgyDialog("> \n? for shortcuts", blocked)).toBeNull();
  });

  test("the meta of a blocked agy terminal carries the dialog; Claude's reader stays Claude's", () => {
    const t = { state: "live", status: { app: "antigravity", state: "blocked", kind: "permission" }, status_ms: 5, turn: 2 };
    expect(metaOf(t, command(1), "x").prompt?.title).toBe("Run this command?");
    expect(metaOf({ ...t, status: { ...t.status, app: "claude-code" } }, command(1), "x").prompt).toBeNull();
    expect(metaOf({ ...t, status: { ...t.status, app: "codex" } }, command(1), "x").prompt).toBeNull();
  });
});

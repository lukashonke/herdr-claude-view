import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { answerPlan, checkAnswer, optionKey, parsePrompt, readDialog, type Dialog } from "../src/prompt.ts";

// Invented screens in the shape Claude Code draws its dialogs (as `hc read` gives them: plain
// text, trailing spaces trimmed).
const rule = "─".repeat(120);
const dashes = "╌".repeat(120);
const history = ["⏺ Checking the build.", "", "❯ make the tests pass", ""];
const blocked = (kind: string) => ({ state: "blocked", kind });

const bash = [
  ...history,
  rule,
  " Bash command",
  " Run the unit tests",
  "",
  dashes,
  " npm test -- --watch=false",
  dashes,
  "",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for npm test commands in /Users/demo/shop",
  "   3. No",
  "",
  " Tab to amend · ctrl+x r to report unwanted prompt · Esc to cancel",
].join("\n");

const question = [
  ...history,
  rule,
  "  Ask · Database",
  "  Which database should the shop use",
  "  for orders?",
  "  ❯ 1. Postgres",
  "       Relational, already used by billing.",
  "    2. SQLite",
  "       One file, no server.",
  "    3. Type something else",
  "  ↑/↓ to navigate · Enter to select · Esc to cancel",
].join("\n");

const plan = [
  "▔".repeat(120),
  "   Ready to code?",
  "   Here is Claude's plan:",
  `  ${dashes}`,
  "   1. Add a discount column to the cart table.",
  "   2. Apply it in checkout and add a test.",
  `  ${dashes}`,
  "",
  "",
  `  ${rule}`,
  "   Would you like to proceed?",
  "",
  "   ❯ 1. Yes, and use auto mode",
  "     2. Yes, manually approve edits",
  "     3. Tell Claude what to change",
  "        shift+tab to approve with this feedback",
  "",
  "   ctrl+g to edit in your editor · ~/.claude/plans/demo-plan.md · Esc to cancel",
].join("\n");

describe("parsePrompt", () => {
  test("a Bash permission request: the question, the command, every option", () => {
    const p = parsePrompt(bash, blocked("permission"))!;
    expect(p.kind).toBe("permission");
    expect(p.title).toBe("Do you want to proceed?");
    expect(p.detail).toBe("Bash command\nRun the unit tests\n\nnpm test -- --watch=false");
    expect(p.options.map((o) => [o.label, o.selected])).toEqual([
      ["Yes", true],
      ["Yes, and don't ask again for npm test commands in /Users/demo/shop", false],
      ["No", false],
    ]);
    expect(p.options.map((o) => optionKey(o.id))).toEqual(["1", "2", "3"]);
  });

  test("an option wrapped by a narrow terminal is one label", () => {
    const narrow = bash.replace(
      "   2. Yes, and don't ask again for npm test commands in /Users/demo/shop",
      "   2. Yes, and don't ask again for npm test commands in\n      /Users/demo/shop",
    );
    expect(parsePrompt(narrow, blocked("permission"))!.options[1]!.label).toBe("Yes, and don't ask again for npm test commands in /Users/demo/shop");
  });

  test("a file edit: the question names the file", () => {
    const edit = bash.replace("Do you want to proceed?", "Do you want to make this edit to cart.ts?").replace(" Bash command", " Edit file");
    const p = parsePrompt(edit, blocked("permission"))!;
    expect(p.title).toBe("Do you want to make this edit to cart.ts?");
    expect(p.detail.split("\n")[0]).toBe("Edit file");
  });

  test("a question: a wrapped question, descriptions, and its free-text option", () => {
    const p = parsePrompt(question, blocked("question"))!;
    expect(p.kind).toBe("question");
    expect(p.title).toBe("Which database should the shop use for orders?");
    expect(p.detail).toBe("");
    expect(p.options.map((o) => [o.label, o.description])).toEqual([
      ["Postgres", "Relational, already used by billing."],
      ["SQLite", "One file, no server."],
      ["Type something else", undefined],
    ]);
    expect(p.options.map((o) => o.input)).toEqual([undefined, undefined, true]);
  });

  test("plan approval: the plan as detail, its own numbered list not mistaken for options", () => {
    const p = parsePrompt(plan, blocked("permission"))!;
    expect(p.title).toBe("Would you like to proceed?");
    expect(p.detail).toBe("1. Add a discount column to the cart table.\n2. Apply it in checkout and add a test.");
    expect(p.options.map((o) => o.label)).toEqual(["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"]);
    expect(p.options[2]!.input).toBe(true);
  });

  test("a named session draws a rule with its name under the dialog", () => {
    const named = `${bash}\n${"─".repeat(100)} checkout-discount ─\n`;
    expect(parsePrompt(named, blocked("permission"))?.options).toHaveLength(3);
  });

  test("works without herdr's status too", () => {
    expect(parsePrompt(bash)?.kind).toBe("permission");
  });

  test("ids change when the dialog does, so a stale answer can be refused", () => {
    const a = parsePrompt(bash, blocked("permission"))!;
    const b = parsePrompt(bash.replace("npm test -- --watch=false", "rm -rf dist"), blocked("permission"))!;
    const c = parsePrompt(bash.replace("Do you want to proceed?", "Do you want to proceed now?"), blocked("permission"))!;
    expect(a.options[0]!.id).not.toBe(b.options[0]!.id);
    expect(a.options[0]!.id).not.toBe(c.options[0]!.id);
    expect(parsePrompt(bash.replace("❯ 1. Yes", "  1. Yes").replace("  2. Yes, and", "❯ 2. Yes, and"))!.options[0]!.id).toBe(a.options[0]!.id);
    expect(a.options[0]!.id).toMatch(/^1\.[0-9a-f]{16}$/);
  });

  test("the same dialog in a later blocked state gets new ids", () => {
    const first = parsePrompt(bash, blocked("permission"), "1700000000000:4")!;
    const again = parsePrompt(bash, blocked("permission"), "1700000000000:4")!;
    const later = parsePrompt(bash, blocked("permission"), "1700000009000:5")!;
    expect(again.options[0]!.id).toBe(first.options[0]!.id);
    expect(later.options[0]!.id).not.toBe(first.options[0]!.id);
  });

  describe("a dialog whose top scrolled off is not read (what is approved can't be shown)", () => {
    // A long command pushes the dialog's top edge off the screen: only its end is visible.
    const cut = (screen: string, from: string) => {
      const i = screen.indexOf(from);
      if (i < 0) throw new Error(`not in the screen: ${from}`);
      return screen.slice(i);
    };
    test("a permission request without its top edge", () => {
      expect(parsePrompt(cut(bash, " Run the unit tests"), blocked("permission"))).toBeNull();
      expect(parsePrompt(cut(bash, `${dashes}\n npm test`), blocked("permission"))).toBeNull();
      expect(parsePrompt(cut(bash, " Do you want to proceed?"), blocked("permission"))).toBeNull();
    });
    test("a plan without its first frame or its top", () => {
      expect(parsePrompt(cut(plan, "   1. Add a discount"), blocked("permission"))).toBeNull();
      expect(parsePrompt(cut(plan, "   Here is Claude's plan:"), blocked("permission"))).toBeNull();
    });
    test("a question without its top edge", () => {
      expect(parsePrompt(cut(question, "  Which database"), blocked("question"))).toBeNull();
    });
    test("a dialog whose body is truly empty is still read", () => {
      const bare = [rule, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend · Esc to cancel"].join("\n");
      expect(parsePrompt(bare, blocked("permission"))?.detail).toBe("");
    });
  });

  describe("anything not known for sure is null", () => {
    const cases: Record<string, [string, object | undefined]> = {
      "the agent isn't blocked": [bash, { state: "working" }],
      "herdr says it's a question, the screen a permission": [bash, blocked("question")],
      "tabs without the footer's hint about them": [question.replace("Ask · Database", "Ask  Database   Cache   Submit"), undefined],
      "checkboxes on some options only": [question.replace("1. Postgres", "1. [ ] Postgres").replace("2. SQLite", "2. [ ] SQLite"), undefined],
      "checkboxes without a Next or Submit row": [question.replace("1. Postgres", "1. [ ] Postgres").replace("2. SQLite", "2. [ ] SQLite").replace("3. Type", "3. [ ] Type"), undefined],
      "a dialog this parser doesn't know": [
        [rule, " Do you trust the files in this folder?", "", " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to exit"].join("\n"),
        undefined,
      ],
      "a numbered menu that isn't a dialog": [[rule, " Pick a model", " ❯ 1. Opus", "   2. Sonnet", " Enter to confirm · Esc to cancel"].join("\n"), undefined],
      "two cursors": [bash.replace("   2. Yes,", " ❯ 2. Yes,"), undefined],
      "a gap in the numbers": [bash.replace("3. No", "4. No"), undefined],
      "no cursor": [bash.replace("❯ 1. Yes", "  1. Yes"), undefined],
      "the input box": [[...history, rule, "❯ ", rule, "  ⏵⏵ auto mode on"].join("\n"), undefined],
    };
    for (const [name, [screen, status]] of Object.entries(cases)) test(name, () => expect(parsePrompt(screen, status as any)).toBeNull());
  });
});

// Screens captured from Claude Code 2.1.345 (lowercase footers), their content invented.
const shot = (name: string) => readFileSync(new URL(`./fixtures/dialogs/${name}.txt`, import.meta.url), "utf8");
const dialog = (name: string, kind = "question"): Dialog => {
  const d = readDialog(shot(name), blocked(kind), "s");
  if (!d) throw new Error(`not read: ${name}`);
  return d;
};
const show = (d: Dialog) => d.prompt.options.map((o) => `${o.checked === undefined ? "" : o.checked ? "[x] " : "[ ] "}${o.label}${o.input ? ` <${o.value ?? ""}>` : ""}${o.selected ? " *" : ""}`);

describe("the dialogs of Claude Code 2.1", () => {
  test("a Bash permission request", () => {
    const p = dialog("bash", "permission").prompt;
    expect(p.title).toBe("Do you want to proceed?");
    expect(p.detail).toBe("Bash command\nWrite current date to stamp2.txt and show it\n\ndate > stamp2.txt && cat stamp2.txt");
    expect(p.options.map((o) => o.label)).toEqual(["Yes", "Yes, and always allow access to /Users/demo/shop from this project", "Yes, and switch to auto mode · auto mode handles these prompts for you", "No"]);
  });

  test("a new file", () => {
    const p = dialog("create-file", "permission").prompt;
    expect(p.title).toBe("Do you want to create notes.md?");
    expect(p.detail.split("\n")).toEqual(["Create file", "notes.md", "", " 1 hello", " 2 world"]);
    expect(p.options).toHaveLength(3);
  });

  test("plan approval, with its feedback option", () => {
    const d = dialog("plan", "permission");
    expect(d.prompt.detail.startsWith("Add a README to this folder")).toBe(true);
    expect(show(d)).toEqual(["Yes, and use auto mode *", "Yes, manually approve edits", "Tell Claude what to change <>"]);
  });

  test("one question", () => {
    const d = dialog("question");
    expect(d.prompt.title).toBe("Which color?");
    expect(d.prompt.steps).toBeUndefined();
    expect(d.prompt.confirm).toBeUndefined();
    expect(show(d)).toEqual(["Red *", "Green", "Blue", "Type something else <>"]);
    expect(d.prompt.options[0]!.description).toBe("A warm, bold color");
    // With the cursor on the free-text option the footer changes: still the same dialog.
    expect(show(dialog("question-on-text"))).toEqual(["Red", "Green", "Blue", "Type something else <> *"]);
  });

  test("one multiple-choice question ends with Submit", () => {
    const d = dialog("multi");
    expect(d.prompt.confirm).toBe("Submit");
    expect(show(d)).toEqual(["[ ] Cheese *", "[ ] Ham", "[ ] Olives", "[ ] Type something else <>"]);
    const end = dialog("multi-on-submit");
    expect(show(end)).toEqual(["[ ] Cheese", "[x] Ham", "[ ] Olives", "[ ] Type something else <>"]);
    expect(end.cursor).toBe(5);
  });

  test("several questions are read a step at a time", () => {
    const one = dialog("questions-step1");
    expect(one.prompt.steps).toEqual([{ label: "Fruit", done: false }, { label: "Sizes", done: false }, { label: "Submit", done: false }]);
    expect(one.prompt.title).toBe("Which fruit do you want?");
    const two = dialog("questions-step2-multi");
    expect(two.prompt.steps!.map((s) => s.done)).toEqual([true, false, false]);
    expect(two.prompt.confirm).toBe("Next");
    expect(show(two)).toEqual(["[ ] Small *", "[ ] Medium", "[ ] Large", "[ ] Type something else <>"]);
    // Text typed into the free-text option stands in its place; the cursor went on to Next.
    expect(show(dialog("questions-step2-typed"))).toEqual(["[x] Small", "[ ] Medium", "[ ] Large", "[x] Type something else <XL>"]);
    const review = dialog("questions-review");
    expect(review.prompt.title).toBe("Review your answers");
    expect(review.prompt.detail).toBe("Fruit:  Banana\nSizes:  Small, XL");
    expect(show(review)).toEqual(["Submit answers *", "Cancel"]);
  });

  test("every step and every toggle has its own ids", () => {
    const ids = ["questions-step1", "questions-step2-multi", "questions-step2-on-text", "questions-step2-typed", "questions-review"].map((n) => dialog(n).fingerprint);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("answerPlan: the keys for an answer", () => {
  const id = (d: Dialog, n: number) => d.prompt.options[n - 1]!.id;

  test("an option is its digit", () => {
    const d = dialog("bash", "permission");
    expect(answerPlan(d, { option: id(d, 4) })).toEqual({ keys: ["4"] });
  });

  test("from the free-text option the cursor moves off first: there a digit would be typed", () => {
    const d = dialog("question-on-text");
    expect(answerPlan(d, { option: id(d, 2) })).toEqual({ keys: ["up", "2"] });
  });

  test("from the Next row too: there a digit does nothing", () => {
    const d = dialog("questions-step2-typed");
    expect(answerPlan(d, { option: id(d, 2) })).toEqual({ keys: ["up", "up", "2"] });
  });

  test("free text: the cursor goes to the option, then the text is typed", () => {
    const q = dialog("question");
    expect(answerPlan(q, { option: id(q, 4), text: "Teal" })).toEqual({ keys: ["down", "down", "down"], text: "Teal" });
    const p = dialog("plan", "permission");
    expect(answerPlan(p, { option: id(p, 3), text: "Two steps only" })).toEqual({ keys: ["down", "down"], text: "Two steps only" });
  });

  test("a typed text is cleared before a new one, and emptied to take it back", () => {
    const d = dialog("questions-step2-typed");
    expect(answerPlan(d, { option: id(d, 4), text: "XXL" })).toEqual({ keys: ["up", "ctrl+u"], text: "XXL" });
    expect(answerPlan(d, { option: id(d, 4), text: "" })).toEqual({ keys: ["up", "ctrl+u"] });
  });

  test("Next and Submit of a multiple-choice list are its last row", () => {
    expect(answerPlan(dialog("questions-step2-multi"), { move: "next" })).toEqual({ keys: ["down", "down", "down", "down", "enter"] });
    expect(answerPlan(dialog("multi-on-submit"), { move: "next" })).toEqual({ keys: ["enter"] });
  });

  test("steps: back and on with the arrows, from a plain option", () => {
    expect(answerPlan(dialog("questions-step1"), { move: "next" })).toEqual({ keys: ["right"] });
    expect(answerPlan(dialog("questions-review"), { move: "back" })).toEqual({ keys: ["left"] });
    expect(answerPlan(dialog("questions-step2-typed"), { move: "back" })).toEqual({ keys: ["up", "up", "left"] });
  });

  test("what doesn't fit the dialog is refused", () => {
    const q = dialog("question");
    const refused = (a: Parameters<typeof answerPlan>[1], d = q) => "refuse" in answerPlan(d, a);
    expect(refused({ option: "1.0000000000000000" })).toBe(true); // another dialog's id
    expect(refused({ option: id(q, 4) })).toBe(true); // free text without text
    expect(refused({ option: id(q, 4), text: "" })).toBe(true);
    expect(refused({ option: id(q, 1), text: "x" })).toBe(true); // text for a plain option
    expect(refused({ move: "next" })).toBe(true); // one step
    expect(refused({ move: "back" }, dialog("multi"))).toBe(true);
  });
});

describe("checkAnswer", () => {
  test("the shapes it takes", () => {
    expect(checkAnswer({ option: "2.abc" })).toEqual({ option: "2.abc" });
    expect(checkAnswer({ option: "2.abc", text: "  hello  " })).toEqual({ option: "2.abc", text: "hello" });
    expect(checkAnswer({ move: "back" })).toEqual({ move: "back" });
  });
  test("and what it refuses", () => {
    for (const bad of [null, {}, { option: 3 }, { option: "x" }, { move: "up" }, { option: "1.a", text: 5 }, { option: "1.a", text: "two\nlines" }, { option: "1.a", text: "x".repeat(2001) }])
      expect(typeof checkAnswer(bad)).toBe("string");
  });
});

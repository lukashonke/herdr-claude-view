import { describe, expect, test } from "bun:test";
import { optionKey, parsePrompt } from "../src/prompt.ts";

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

  test("a question: a wrapped question, descriptions, and no free-text option", () => {
    const p = parsePrompt(question, blocked("question"))!;
    expect(p.kind).toBe("question");
    expect(p.title).toBe("Which database should the shop use for orders?");
    expect(p.detail).toBe("");
    expect(p.options.map((o) => [o.label, o.description])).toEqual([
      ["Postgres", "Relational, already used by billing."],
      ["SQLite", "One file, no server."],
    ]);
  });

  test("plan approval: the plan as detail, its own numbered list not mistaken for options", () => {
    const p = parsePrompt(plan, blocked("permission"))!;
    expect(p.title).toBe("Would you like to proceed?");
    expect(p.detail).toBe("1. Add a discount column to the cart table.\n2. Apply it in checkout and add a test.");
    expect(p.options.map((o) => o.label)).toEqual(["Yes, and use auto mode", "Yes, manually approve edits"]);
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
      "several questions (tabs)": [question.replace("Ask · Database", "Ask  Database   Cache   Submit").replace("Enter to select", "←/→ to switch · Enter to select"), undefined],
      "multiple choice": [question.replace("1. Postgres", "1. [ ] Postgres").replace("2. SQLite", "2. [ ] SQLite"), undefined],
      "a dialog this parser doesn't know": [
        [rule, " Do you trust the files in this folder?", "", " ❯ 1. Yes, proceed", "   2. No, exit", "", " Enter to confirm · Esc to exit"].join("\n"),
        undefined,
      ],
      "a numbered menu that isn't a dialog": [[rule, " Pick a model", " ❯ 1. Opus", "   2. Sonnet", " Enter to confirm · Esc to cancel"].join("\n"), undefined],
      "two cursors": [bash.replace("   2. Yes,", " ❯ 2. Yes,"), undefined],
      "a gap in the numbers": [bash.replace("3. No", "4. No"), undefined],
      "no cursor": [bash.replace("❯ 1. Yes", "  1. Yes"), undefined],
      "the input box": [[...history, rule, "❯ ", rule, "  ⏵⏵ auto mode on"].join("\n"), undefined],
      "only a free-text option": [question.replace(/ {2}❯ 1\. Postgres[\s\S]*?3\. Type something else/, "  ❯ 1. Type something\n    2. Chat about this"), undefined],
    };
    for (const [name, [screen, status]] of Object.entries(cases)) test(name, () => expect(parsePrompt(screen, status as any)).toBeNull());
  });
});

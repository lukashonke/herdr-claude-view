import { describe, expect, it } from "vitest";

import { highlight, languageOf } from "./highlight";
import { inlineText, parseMarkdown } from "./markdown";

describe("parseMarkdown", () => {
  it("keeps raw html as text and drops non-http link targets", () => {
    const [p] = parseMarkdown("Hi `a<b` <b>x</b> [l](javascript:alert(1)) [ok](https://x.dev)");
    expect(p).toEqual({
      t: "p",
      c: [
        { t: "text", text: "Hi " },
        { t: "code", text: "a<b" },
        { t: "text", text: " <b>x</b> " },
        { t: "link", href: null, c: [{ t: "text", text: "l" }] },
        { t: "text", text: " " },
        { t: "link", href: "https://x.dev", c: [{ t: "text", text: "ok" }] },
      ],
    });
  });

  it("reads tables with alignment", () => {
    const [t] = parseMarkdown("| a | b |\n|:-|-:|\n| `c` | **d** |\n");
    expect(t).toMatchObject({ t: "table", align: ["left", "right"], rows: [[[{ t: "code", text: "c" }], [{ t: "strong" }]]] });
  });

  it("reads task lists, ordered starts, quotes and fences", () => {
    const md = "3. three\n4. four\n\n- [x] done\n- [ ] todo\n\n> quoted\n\n```ts title=x\nconst a = 1;\n```\n";
    const b = parseMarkdown(md);
    expect(b.map((x) => x.t)).toEqual(["list", "list", "quote", "code"]);
    expect(b[0]).toMatchObject({ ordered: true, start: 3 });
    expect(b[1]).toMatchObject({ items: [{ task: true }, { task: false }] });
    expect(b[3]).toEqual({ t: "code", lang: "ts", text: "const a = 1;" });
  });

  it("gives the plain text of inline content", () => {
    const [p] = parseMarkdown("a **b `c`** [d](https://e.f)");
    expect(p?.t === "p" && inlineText(p.c)).toBe("a b c d");
  });
});

describe("highlight", () => {
  it("colors known languages line by line", () => {
    const lines = highlight('const a = "x"; // hi\nreturn a;', "ts");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContainEqual({ text: "const", hl: "keyword" });
    expect(lines[0]).toContainEqual({ text: '"x"', hl: "string" });
    expect(lines[0]!.at(-1)).toEqual({ text: "// hi", hl: "comment" });
    expect(lines.map((l) => l.map((r) => r.text).join(""))).toEqual(['const a = "x"; // hi', "return a;"]);
  });

  it("keeps a multi-line token's color across lines and unescapes", () => {
    const lines = highlight("/* a\n b */ x < 1 && y", "js");
    expect(lines[1]![0]).toEqual({ text: " b */", hl: "comment" });
    expect(lines[1]!.map((r) => r.text).join("")).toBe(" b */ x < 1 && y");
  });

  it("leaves unknown languages plain", () => {
    expect(languageOf("mermaid")).toBeNull();
    expect(highlight("a\n\nb", "mermaid")).toEqual([[{ text: "a", hl: null }], [], [{ text: "b", hl: null }]]);
  });
});

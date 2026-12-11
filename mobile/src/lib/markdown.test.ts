import { describe, expect, it } from "vitest";

import { highlight, languageOf } from "./highlight";
import { deceptiveHost, inlineText, MAX_MARKDOWN_CHARS, parseMarkdown } from "./markdown";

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

describe("hostile input", () => {
  // marked's inline parsing is quadratic on some input; the app must not freeze on it.
  const cases: [string, string][] = [
    ["a*", "a*".repeat(60_000)],
    ["**a", "**a".repeat(40_000)],
    ["*a ", "*a ".repeat(16_000)],
  ];
  it.each(cases)("shows %s repeated past the limit as plain text, at once", (_name, src) => {
    const t = performance.now();
    const out = parseMarkdown(src);
    expect(performance.now() - t).toBeLessThan(50);
    expect(out).toEqual([{ t: "plain", text: src }]);
  });

  it("parses the worst known pattern just under the limit within a time bound", () => {
    // About 300 ms alone in Node, and the suite runs files in parallel: the best of three runs
    // keeps other work's load out, and the bound still fails if the limit were doubled (the
    // parse is quadratic, so about four times as long).
    const src = "a*".repeat(Math.floor(MAX_MARKDOWN_CHARS / 2));
    const runs = [0, 1, 2].map(() => {
      const t = performance.now();
      parseMarkdown(src);
      return performance.now() - t;
    });
    expect(Math.min(...runs)).toBeLessThan(1000);
  });

  it("flattens quotes nested deeper than a few levels instead of nesting thousands of views", () => {
    const out = parseMarkdown(`${"> ".repeat(40)}deep`);
    let depth = 0;
    let b = out[0];
    while (b?.t === "quote") {
      depth++;
      b = b.c[0];
    }
    expect(depth).toBeGreaterThan(0);
    expect(depth).toBeLessThanOrEqual(10);
    expect(JSON.stringify(b)).toContain("deep");
  });
});

describe("deceptiveHost", () => {
  it("names the real host when the text looks like another address", () => {
    expect(deceptiveHost("bank.com", "https://evil.example/login")).toBe("evil.example");
    expect(deceptiveHost("https://github.com/x/y", "http://gh.evil.io/x/y")).toBe("gh.evil.io");
    expect(deceptiveHost("10.0.0.1:8080", "https://203.0.113.9")).toBe("203.0.113.9");
  });

  it("is quiet for matching hosts and for text that isn't an address", () => {
    expect(deceptiveHost("github.com/x/y", "https://github.com/x/y")).toBeNull();
    expect(deceptiveHost("www.example.com", "https://example.com")).toBeNull();
    expect(deceptiveHost("https://Example.com/a", "https://example.com/b")).toBeNull();
    expect(deceptiveHost("the docs", "https://evil.example")).toBeNull();
    // File names are not hosts.
    expect(deceptiveHost("README.md", "https://github.com/x/y/blob/main/README.md")).toBeNull();
    expect(deceptiveHost("src/app.tsx", "https://github.com/x/y/blob/main/src/app.tsx")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";

import type { AgentSummary } from "@/client/protocol";
import { buildInbox, findRanges, matchAgent, parentsWithHelpers, sectionOf, statusLine, summaryLine, type InboxItem } from "./model";

const agent = (p: Partial<AgentSummary> & Pick<AgentSummary, "terminal">): AgentSummary => ({
  program: "claude-code",
  chat: true,
  title: p.terminal,
  space: null,
  tab: null,
  cwd: null,
  state: "idle",
  kind: null,
  msg: null,
  since: 1000,
  parent: null,
  unread: false,
  pinned: false,
  preview: null,
  ...p,
});

/** The list as short strings: "# Needs you (2)", "t1", "  t2a", "+ 3 helpers". */
const shape = (items: InboxItem[]) =>
  items.map((i) =>
    i.type === "header" ? `# ${i.title} (${i.count})` : i.type === "helpers" ? `+ ${i.parent} ${i.collapsed ? "folded" : "open"} ${i.hidden}/${i.total}` : `${i.depth ? "  " : ""}${i.key}`,
  );

describe("sectionOf", () => {
  it("follows herdr's attention rules", () => {
    expect(sectionOf({ state: "blocked", unread: false })).toBe("needs");
    expect(sectionOf({ state: "error", unread: false })).toBe("needs");
    expect(sectionOf({ state: "working", unread: true })).toBe("working");
    expect(sectionOf({ state: "done", unread: true })).toBe("done");
    expect(sectionOf({ state: "done", unread: false })).toBe("idle");
    expect(sectionOf({ state: "idle", unread: true })).toBe("done");
    expect(sectionOf({ state: "idle", unread: false })).toBe("idle");
    expect(sectionOf({ state: "unknown", unread: true })).toBe("idle");
  });
});

describe("buildInbox", () => {
  it("orders sections, then pinned first, then newest since first", () => {
    const list = [
      agent({ terminal: "idle-old", state: "idle", since: 1 }),
      agent({ terminal: "work-new", state: "working", since: 50 }),
      agent({ terminal: "work-old", state: "working", since: 10 }),
      agent({ terminal: "work-pinned", state: "working", since: 5, pinned: true }),
      agent({ terminal: "done", state: "done", unread: true, since: 3 }),
      agent({ terminal: "seen-done", state: "done", unread: false, since: 99 }),
      agent({ terminal: "blocked", state: "blocked", since: 2 }),
      agent({ terminal: "error", state: "error", since: 4 }),
    ];
    const { items, stickyIndices } = buildInbox(list);
    expect(shape(items)).toEqual([
      "# Needs you (2)",
      "error",
      "blocked",
      "# Done (1)",
      "done",
      "# Working (3)",
      "work-pinned",
      "work-new",
      "work-old",
      "# Idle (2)",
      "seen-done",
      "idle-old",
    ]);
    expect(stickyIndices).toEqual([0, 3, 5, 9]);
  });

  it("nests helpers under their parent and puts the family in its most urgent member's section", () => {
    const list = [
      agent({ terminal: "p", state: "working", since: 10 }),
      agent({ terminal: "h1", parent: "p", state: "working", since: 20 }),
      agent({ terminal: "h2", parent: "p", state: "blocked", since: 5 }),
      agent({ terminal: "w", state: "working", since: 30 }),
    ];
    expect(shape(buildInbox(list).items)).toEqual(["# Needs you (3)", "p", "+ p open 0/2", "  h2", "  h1", "# Working (1)", "w"]);
  });

  it("folds helpers but keeps the ones that need you visible", () => {
    const list = [
      agent({ terminal: "p", state: "working" }),
      agent({ terminal: "h1", parent: "p", state: "working" }),
      agent({ terminal: "h2", parent: "p", state: "done", unread: true }),
      agent({ terminal: "h3", parent: "p", state: "blocked" }),
    ];
    const { items } = buildInbox(list, { collapsed: new Set(["p"]) });
    expect(shape(items)).toEqual(["# Needs you (4)", "p", "+ p folded 2/3", "  h3"]);
    const h3 = items.find((i) => i.key === "h3");
    expect(h3).toMatchObject({ surfaced: true, lastHelper: true });
  });

  it("shows a helper whose parent is gone at the top level", () => {
    const list = [agent({ terminal: "h", parent: "gone", state: "working" })];
    expect(shape(buildInbox(list).items)).toEqual(["# Working (1)", "h"]);
  });

  it("filters to agents that need you, or to unread ones; a helper whose parent is filtered out stands alone", () => {
    const list = [
      agent({ terminal: "p", state: "working" }),
      agent({ terminal: "h", parent: "p", state: "blocked", unread: true }),
      agent({ terminal: "d", state: "done", unread: true }),
      agent({ terminal: "i", state: "idle" }),
    ];
    expect(shape(buildInbox(list, { filter: "needs" }).items)).toEqual(["# Needs you (1)", "h"]);
    expect(shape(buildInbox(list, { filter: "unread" }).items)).toEqual(["# Needs you (1)", "h", "# Done (1)", "d"]);
    expect(buildInbox(list, { filter: "unread" }).shown).toBe(2);
  });

  it("searches title, space, tab and cwd; every word must match; folded helpers open while searching", () => {
    const list = [
      agent({ terminal: "a", title: "Fix the checkout", space: "shop", tab: "api", cwd: "/Users/demo/shop" }),
      agent({ terminal: "b", title: "Docs search", space: "docs", tab: "search", cwd: "/Users/demo/docs" }),
      agent({ terminal: "c", title: "Helper", parent: "b", cwd: "/Users/demo/docs/www" }),
    ];
    expect(shape(buildInbox(list, { query: "SHOP api" }).items)).toEqual(["# Idle (1)", "a"]);
    expect(shape(buildInbox(list, { query: "demo/docs", collapsed: new Set(["b"]) }).items)).toEqual(["# Idle (2)", "b", "+ b open 0/1", "  c"]);
    expect(buildInbox(list, { query: "nothing like this" }).items).toEqual([]);
  });

  it("is empty for no agents", () => {
    expect(buildInbox([])).toEqual({ items: [], stickyIndices: [], shown: 0 });
  });

  it("survives a parent cycle", () => {
    const list = [agent({ terminal: "a", parent: "b" }), agent({ terminal: "b", parent: "a" })];
    expect(buildInbox(list).shown).toBe(2);
  });
});

describe("matchAgent and findRanges", () => {
  it("returns merged highlight ranges per field", () => {
    expect(findRanges("shop · shopping", ["shop"])).toEqual([
      [0, 4],
      [7, 11],
    ]);
    expect(findRanges("abcdef", ["abc", "cde"])).toEqual([[0, 5]]);
    const m = matchAgent(agent({ terminal: "t", title: "Shop api", space: "shop", tab: "api", cwd: "/x/shop" }), ["shop"]);
    expect(m).toEqual({ title: [[0, 4]], place: [[0, 4]], cwd: [[3, 7]] });
  });
});

describe("statusLine", () => {
  it("names why a blocked agent waits", () => {
    expect(statusLine({ state: "blocked", kind: "permission", msg: "Wants to run npm test", preview: "x" })).toEqual({
      lead: "Needs permission",
      leadTone: "blocked",
      text: "Wants to run npm test",
    });
    expect(statusLine({ state: "blocked", kind: "question", msg: null, preview: null }).lead).toBe("Has a question");
    expect(statusLine({ state: "blocked", kind: "auth", msg: null, preview: null }).lead).toBe("Needs sign-in");
    expect(statusLine({ state: "blocked", kind: null, msg: null, preview: null }).lead).toBe("Needs you");
  });

  it("shows the message while working and the preview otherwise", () => {
    expect(statusLine({ state: "working", kind: null, msg: "Reading a.ts", preview: "old" }).text).toBe("Reading a.ts");
    expect(statusLine({ state: "working", kind: null, msg: null, preview: null }).text).toBe("Working…");
    expect(statusLine({ state: "done", kind: null, msg: null, preview: "All green" }).text).toBe("All green");
    expect(statusLine({ state: "error", kind: null, msg: "Overloaded", preview: null })).toEqual({ lead: "Error", leadTone: "error", text: "Overloaded" });
  });
});

describe("summaryLine", () => {
  it("counts what needs attention", () => {
    expect(
      summaryLine([
        { state: "blocked", unread: true },
        { state: "error", unread: true },
        { state: "working", unread: false },
        { state: "done", unread: true },
        { state: "idle", unread: false },
      ]),
    ).toBe("2 need you · 1 done · 1 working");
    expect(summaryLine([{ state: "blocked", unread: true }])).toBe("1 needs you");
    expect(summaryLine([{ state: "idle", unread: false }])).toBe("1 agent, idle");
    expect(summaryLine([])).toBe("No agents");
  });
});

describe("parentsWithHelpers", () => {
  it("lists parents present in the list", () => {
    const list = [agent({ terminal: "p" }), agent({ terminal: "h", parent: "p" }), agent({ terminal: "o", parent: "gone" })];
    expect([...parentsWithHelpers(list)]).toEqual(["p"]);
  });
});

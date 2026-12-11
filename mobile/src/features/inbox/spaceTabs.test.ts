import { describe, expect, it } from "vitest";

import type { AgentSummary, Sidebar, SpaceSummary } from "@/client/protocol";
import { besideCandidate, needYouElsewhere, spaceEntry, spaceTabs, stripEdges, tabScroll } from "./spaceTabs";

const agent = (p: Partial<AgentSummary> & Pick<AgentSummary, "terminal">): AgentSummary => ({
  program: "claude-code",
  chat: true,
  title: p.terminal,
  space: p.spaceId ?? null,
  spaceId: null,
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

const sp = (id: string, workspace: SpaceSummary["workspace"] = "default"): SpaceSummary => ({ id, name: id, workspace, color: "#123456", priority: 0, git: null, worktreeOf: null });
const sidebar: Sidebar = { spaces: [sp("docs"), sp("billing"), sp("core", "personal")], hibernated: [], current: "default", workspaces: true };

/** Tabs as "terminal" lines, helpers as "↳ terminal". */
const shape = (agents: AgentSummary[], terminal: string, sb: Sidebar | null = sidebar) => {
  const r = spaceTabs(agents, sb, terminal);
  return r && { space: r.space.name, tabs: r.tabs.map((t) => (t.helper ? `↳ ${t.agent.terminal}` : t.agent.terminal)) };
};

const billing = [
  agent({ terminal: "b1", spaceId: "billing", state: "working" }),
  agent({ terminal: "d1", spaceId: "docs" }),
  agent({ terminal: "b2", spaceId: "billing", state: "blocked", since: 2000 }),
  agent({ terminal: "h1", spaceId: "billing", parent: "b1", state: "done", unread: true }),
  agent({ terminal: "h2", spaceId: "billing", parent: "h1" }),
  agent({ terminal: "b3", spaceId: "billing", pinned: true }),
];

describe("spaceTabs", () => {
  it("lists the space's agents in a stable order, pinned first, helpers after their parent", () => {
    expect(shape(billing, "b2")).toEqual({ space: "billing", tabs: ["b3", "b1", "↳ h1", "↳ h2", "b2"] });
  });

  it("keeps the order when states change", () => {
    const later = billing.map((a) => (a.terminal === "b1" ? { ...a, state: "idle" as const } : a.terminal === "b2" ? { ...a, state: "working" as const } : a));
    expect(shape(later, "b2")).toEqual(shape(billing, "b2"));
  });

  it("is the same from any tab of the space, helpers included", () => {
    expect(shape(billing, "h2")).toEqual(shape(billing, "b2"));
  });

  it("gives a space with one agent one tab", () => {
    expect(shape(billing, "d1")).toEqual({ space: "docs", tabs: ["d1"] });
  });

  it("ignores workspaces: an agent in the other one still gets its space", () => {
    expect(shape([agent({ terminal: "c1", spaceId: "core" })], "c1")).toEqual({ space: "core", tabs: ["c1"] });
  });

  it("lets a helper whose parent is in another space stand alone", () => {
    const agents = [agent({ terminal: "d1", spaceId: "docs" }), agent({ terminal: "x", spaceId: "billing", parent: "d1" })];
    expect(shape(agents, "x")).toEqual({ space: "billing", tabs: ["x"] });
  });

  it("is null when the sidebar doesn't know the space", () => {
    expect(shape(billing, "b1", null)).toBeNull();
    expect(shape([agent({ terminal: "loose" })], "loose")).toBeNull();
    expect(shape([agent({ terminal: "old", spaceId: "gone", space: "scratch" })], "old")).toBeNull();
    expect(shape(billing, "missing")).toBeNull();
  });
});

describe("spaceEntry", () => {
  it("opens on the agent that most needs the person", () => {
    expect(spaceEntry(billing, sidebar, "billing")?.terminal).toBe("b2");
  });

  it("then prefers Done, Working, Idle, and the newest", () => {
    const agents = [
      agent({ terminal: "w", spaceId: "docs", state: "working", since: 9000 }),
      agent({ terminal: "d-old", spaceId: "docs", state: "done", unread: true, since: 100 }),
      agent({ terminal: "d-new", spaceId: "docs", state: "done", unread: true, since: 500 }),
    ];
    expect(spaceEntry(agents, sidebar, "docs")?.terminal).toBe("d-new");
    expect(spaceEntry(agents.slice(0, 1), sidebar, "docs")?.terminal).toBe("w");
  });

  it("works for spaces known only by name, and is null for an empty one", () => {
    expect(spaceEntry([agent({ terminal: "n", space: "scratch" })], null, "name:scratch")?.terminal).toBe("n");
    expect(spaceEntry(billing, sidebar, "core")).toBeNull();
  });
});

describe("needYouElsewhere", () => {
  it("counts every agent that needs the person except the open one", () => {
    const agents = [...billing, agent({ terminal: "c1", spaceId: "core", state: "error" })];
    expect(needYouElsewhere(agents, null)).toBe(2);
    expect(needYouElsewhere(agents, "b2")).toBe(1);
  });

  it("leaves out both panes' agents", () => {
    const agents = [...billing, agent({ terminal: "c1", spaceId: "core", state: "error" })];
    expect(needYouElsewhere(agents, "b2", "c1")).toBe(0);
  });
});

describe("besideCandidate", () => {
  it("is the most urgent other agent of the open one's space", () => {
    expect(besideCandidate(billing, sidebar, "b1")?.terminal).toBe("b2");
    expect(spaceEntry(billing, sidebar, "billing")?.terminal).toBe("b2");
    expect(besideCandidate(billing, sidebar, "b2")?.terminal).not.toBe("b2");
  });

  it("is null for an agent alone in its space, or one that is gone", () => {
    const alone = [agent({ terminal: "c1", spaceId: "core" })];
    expect(besideCandidate(alone, sidebar, "c1")).toBeNull();
    expect(besideCandidate(billing, sidebar, "nope")).toBeNull();
  });
});

describe("tabScroll", () => {
  // Five tabs 100 wide from x 8 (the strip's padding); the content ends at 516.
  const tabs = [8, 108, 208, 308, 408].map((x) => ({ x, width: 100 }));
  const tab = (i: number) => tabs[i]!;

  it("leaves a strip alone while the open tab is in view", () => {
    expect(tabScroll(tab(1), tabs, { x: 0, width: 250 }, 8)).toBeNull();
  });

  it("scrolls right to the first tab start that shows the whole open tab", () => {
    // Tab 2 ends at 308: 250 wide needs a left edge at 66 or more; the next tab start is 108.
    expect(tabScroll(tab(2), tabs, { x: 0, width: 250 }, 8)).toEqual({ x: 100, room: 0 });
  });

  it("asks for room after the last tab when the strip's end cuts a tab at the left", () => {
    // Without room the strip stops at 266, in the middle of tab 2; tab 3 starts at 308.
    expect(tabScroll(tab(4), tabs, { x: 0, width: 250 }, 8)).toEqual({ x: 300, room: 34 });
  });

  it("realigns a strip whose left edge cuts a tab, as after the strip got wider", () => {
    expect(tabScroll(tab(4), tabs, { x: 250, width: 266 }, 8)).toEqual({ x: 300, room: 50 });
  });

  it("stops at the strip's end, cutting a tab, rather than leave most of it empty", () => {
    // A short last tab: starting at it would need 200 of 300 empty.
    const short = [{ x: 8, width: 250 }, { x: 258, width: 92 }];
    expect(tabScroll(short[1]!, short, { x: 0, width: 300 }, 8)).toEqual({ x: 58, room: 0 });
  });

  it("scrolls left to put the open tab first", () => {
    expect(tabScroll(tab(1), tabs, { x: 300, width: 250 }, 8)).toEqual({ x: 100, room: 0 });
    expect(tabScroll(tab(0), tabs, { x: 300, width: 250 }, 8)).toEqual({ x: 0, room: 0 });
  });

  it("starts at the open tab when it is wider than the strip", () => {
    const wide = [...tabs.slice(0, 2), { x: 208, width: 400 }];
    expect(tabScroll(wide[2]!, wide, { x: 0, width: 250 }, 8)).toEqual({ x: 200, room: 0 });
  });
});

describe("stripEdges", () => {
  // Five tabs 100 wide from x 8; the content is 516 wide.
  const tabs = [8, 108, 208, 308, 408].map((x) => ({ x, width: 100 }));

  it("shows nothing at the start of a strip that has not scrolled", () => {
    expect(stripEdges(0, 250, 516, tabs, 8)).toEqual({ cutStart: false, moreStart: false, cutEnd: true });
  });

  it("tells a left edge on a tab start (more that way) from one that cuts a tab", () => {
    expect(stripEdges(100, 250, 516, tabs, 8)).toEqual({ cutStart: false, moreStart: true, cutEnd: true });
    expect(stripEdges(60, 250, 516, tabs, 8)).toEqual({ cutStart: true, moreStart: false, cutEnd: true });
  });

  it("cuts nothing at the end once the strip reaches the content's end", () => {
    expect(stripEdges(266, 250, 516, tabs, 8).cutEnd).toBe(false);
    expect(stripEdges(0, 600, 516, tabs, 8).cutEnd).toBe(false);
  });

  it("cuts nothing at the end before the strip has a width", () => {
    expect(stripEdges(0, 0, 516, tabs, 8).cutEnd).toBe(false);
  });
});

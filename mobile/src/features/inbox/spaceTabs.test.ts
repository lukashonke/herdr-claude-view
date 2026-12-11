import { describe, expect, it } from "vitest";

import type { AgentSummary, Sidebar, SpaceSummary } from "@/client/protocol";
import { besideCandidate, needYouElsewhere, spaceEntry, spaceTabs, stripEdges, StripSettler, stripStep, tabScroll } from "./spaceTabs";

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

describe("stripStep: the strip comes to rest", () => {
  // A seeded generator, so a failure names a case that can be run again.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const PAD = 8;

  /** Runs the checks a strip runs (each change brings another check) against a native strip that
   *  keeps its offset in whole pixels (`density` px per dp) and clamps it to its content, as
   *  Android does; returns the changes made before a check found nothing to do, and where it came
   *  to rest. */
  function settle(tabs: { x: number; width: number }[], open: number, width: number, x0: number, density: number) {
    const contentEnd = tabs[tabs.length - 1]!.x + tabs[tabs.length - 1]!.width + PAD;
    let room = 0;
    let x = x0;
    const px = (v: number) => Math.round(v * density) / density;
    const clamp = (to: number) => px(Math.min(Math.max(0, to), Math.max(0, contentEnd + room - width)));
    x = clamp(x);
    for (let changes = 0; changes < 10; changes++) {
      const step = stripStep(tabs[open]!, tabs, { x, width }, room, PAD);
      if (step.kind === "stay") return { changes, x, room };
      if (step.kind === "room") {
        room = step.room;
        x = clamp(x);
      } else x = clamp(step.x);
    }
    return { changes: Infinity, x, room };
  }

  it("settles in at most two changes, with the open tab in view, over many strips", () => {
    const next = rng(42);
    for (let n = 0; n < 20000; n++) {
      const count = 1 + Math.floor(next() * 9);
      // Layout lands on the pixel grid of one of the widths the app is checked at (2.625 px per dp
      // is a 411 dp phone and 750 dp on the tablet, 2.2375 is 880 dp, 1.875 is 1050 dp).
      const density = [1.875, 2.2375, 2.625, 3][Math.floor(next() * 4)]!;
      const grid = (v: number) => Math.round(v * density) / density;
      const tabs: { x: number; width: number }[] = [];
      let at = PAD;
      for (let i = 0; i < count; i++) {
        const w = grid(40 + next() * 240);
        tabs.push({ x: grid(at), width: w });
        at = grid(at + w);
      }
      const open = Math.floor(next() * count);
      const width = grid(120 + next() * 800);
      const starts = [0, next() * (at + PAD), tabs[Math.floor(next() * count)]!.x - PAD, at + PAD - width];
      const x0 = starts[Math.floor(next() * starts.length)]!;
      const end = settle(tabs, open, width, x0, density);
      const context = JSON.stringify({ n, density, tabs, open, width, x0, end });
      expect(end.changes, context).toBeLessThanOrEqual(2);
      // At rest a further check changes nothing, and the open tab shows whole (or from its start
      // when it is wider than the strip).
      expect(stripStep(tabs[open]!, tabs, { x: end.x, width }, end.room, PAD).kind, context).toBe("stay");
      const o = tabs[open]!;
      expect(o.x, context).toBeGreaterThanOrEqual(end.x - 0.5);
      if (o.width + 2 * PAD <= width) expect(o.x + o.width, context).toBeLessThanOrEqual(end.x + width + 0.5);
    }
  });

  it("stays when asked for what the strip already has", () => {
    const tabs = [8, 108, 208, 308, 408].map((x) => ({ x, width: 100 }));
    expect(stripStep(tabs[4]!, tabs, { x: 300, width: 250 }, 34, PAD)).toEqual({ kind: "stay" });
    expect(stripStep(tabs[4]!, tabs, { x: 0, width: 250 }, 0, PAD)).toEqual({ kind: "room", room: 34 });
    expect(stripStep(tabs[4]!, tabs, { x: 0, width: 250 }, 34, PAD)).toEqual({ kind: "scroll", x: 300 });
  });
});

describe("StripSettler", () => {
  const PAD = 8;
  // A strip like the first pane's on the tablet: six tabs, the open one (a shell) last.
  const tabs = [8, 180, 352, 524, 696, 897.6].map((x, i) => ({ x, width: i === 5 ? 76.27 : 164 }));
  const open = tabs[5]!;

  /** The strip as the component runs it: each width gets one check before the next layout lands
   *  (the re-check after a room change waits for the content to grow, and the next width comes
   *  first); at the last width the checks run until one finds nothing to do. A room change takes
   *  effect, a scroll lands clamped to the content. Returns where the strip rests. */
  function run(settler: StripSettler, widths: number[], x0: number) {
    let x = x0;
    let room = 0;
    widths.forEach((width, n) => {
      const checks = n === widths.length - 1 ? 6 : 1;
      for (let i = 0; i < checks; i++) {
        const a = settler.check(open, tabs, { x, width }, room, PAD, `t13|6|${width}`);
        if (a.kind === "room") room = a.room;
        else if (a.kind === "scroll") x = Math.max(0, Math.min(a.x, open.x + open.width + PAD + room - width));
        else break;
      }
    });
    return { x, room };
  }

  it("keeps the open tab in view after a density change lays the strip out at many widths", () => {
    // Each of these widths needs its own room (37, 0, 22, 0, 37 dp), and the next one lands before the
    // strip re-checks: room changes in a row, but each for a different layout.
    const widths = [331, 631, 316.3, 631, 331];
    const end = run(new StripSettler(3), widths, 350.9);
    const last = widths[widths.length - 1]!;
    expect(open.x).toBeGreaterThanOrEqual(end.x - 0.5);
    expect(open.x + open.width).toBeLessThanOrEqual(end.x + last + 0.5);
  });

  it("still holds a room that keeps changing for one layout", () => {
    const settler = new StripSettler(3);
    const view = { x: 0, width: 250 };
    const five = [8, 108, 208, 308, 408].map((x) => ({ x, width: 100 }));
    // Asked again with the room it had before (a native strip that never grows): held after three.
    const kinds = [0, 1, 2, 3, 4].map(() => settler.check(five[4]!, five, view, 0, PAD, "a").kind);
    expect(kinds).toEqual(["room", "room", "room", "held", "held"]);
    // A new layout starts a fresh count.
    expect(settler.check(five[4]!, five, { x: 0, width: 251 }, 0, PAD, "b").kind).toBe("room");
  });
});

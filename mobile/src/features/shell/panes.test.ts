import { describe, expect, it } from "vitest";

import { afterFirstOpens, agentOf, backStep, checkRemembered, computerOf, dragSecondWidth, isMarked, listFitsBesideTwo, listRoom, markOf, onPanes, openSecond, PANE_MIN, paneLayout, readSavedPanes, readSplit, releaseSplit, sameMark, type SavedPanes, secondWidth, stepSplit, twoPanesFit } from "./panes";
import { clampListWidth } from "./listWidth";

const chat = (terminal: string) => ({ terminal, screen: false });

describe("pane widths", () => {
  it("offers two panes only where both fit their minimum", () => {
    expect(twoPanesFit(719)).toBe(false);
    expect(twoPanesFit(720)).toBe(true);
    expect(twoPanesFit(880)).toBe(true);
  });

  it("keeps the list beside two panes only with room for its minimum, and narrows it to fit", () => {
    expect(listFitsBesideTwo(750)).toBe(false);
    expect(listFitsBesideTwo(880)).toBe(false);
    expect(listFitsBesideTwo(1000)).toBe(true);
    // At 1050 dp a 380 dp list gives way to 330 so both panes keep 360.
    expect(clampListWidth(380, listRoom(1050, true))).toBe(330);
    expect(clampListWidth(380, listRoom(1050, false))).toBe(380);
  });

  it("splits the area in halves by default and keeps each pane at its minimum", () => {
    expect(secondWidth(null, 880)).toBe(440);
    expect(secondWidth(0.3, 880)).toBe(PANE_MIN);
    expect(secondWidth(0.9, 880)).toBe(880 - PANE_MIN);
    expect(secondWidth(0.45, 1000)).toBe(450);
  });

  it("resists past either minimum while dragging, and settles within them", () => {
    expect(dragSecondWidth(400, 880)).toBe(400);
    expect(dragSecondWidth(300, 880)).toBeCloseTo(PANE_MIN - 60 * 0.35);
    expect(dragSecondWidth(600, 880)).toBeCloseTo(520 + 80 * 0.35);
    expect(releaseSplit(300, 880)).toBe(releaseSplit(PANE_MIN, 880));
    expect(secondWidth(releaseSplit(500, 880), 880)).toBe(500);
  });

  it("steps by 40 dp for TalkBack", () => {
    expect(secondWidth(stepSplit(null, 1, 880), 880)).toBe(480);
    expect(secondWidth(stepSplit(null, -1, 880), 880)).toBe(400);
    expect(secondWidth(stepSplit(null, -1, 750), 750)).toBe(PANE_MIN);
  });

  it("reads a saved share or falls back to halves", () => {
    expect(readSplit(0.4)).toBe(0.4);
    expect(readSplit(0)).toBeNull();
    expect(readSplit(1.2)).toBeNull();
    expect(readSplit("0.4")).toBeNull();
  });
});

describe("the wide layout in one frame", () => {
  const base = { window: 1100, listHidden: false, two: false, listWidth: 500, split: null };

  it("opening the second pane narrows the list in the same frame, so neither pane drops under its minimum", () => {
    expect(paneLayout(base)).toEqual({ list: 500, listShown: true, second: null });
    const two = paneLayout({ ...base, two: true });
    expect(two).toEqual({ list: 380, listShown: true, second: 360 });
    expect(1100 - two.list - two.second!).toBeGreaterThanOrEqual(PANE_MIN);
  });

  it("closing it gives the list its saved width back", () => {
    expect(paneLayout({ ...base, two: false }).list).toBe(500);
  });

  it("a hidden list leaves the panes the whole window and keeps its width for when it returns", () => {
    expect(paneLayout({ ...base, two: true, listHidden: true, split: 0.4 })).toEqual({ list: 380, listShown: false, second: 440 });
  });

  it("every width it gives leaves the first pane its minimum", () => {
    for (const window of [700, 760, 880, 1000, 1100, 1400])
      for (const two of [false, true].filter((t) => !t || twoPanesFit(window)))
        for (const listWidth of [null, 280, 500, 900])
          for (const split of [null, 0.2, 0.8]) {
            const listHidden = two && !listFitsBesideTwo(window);
            const l = paneLayout({ window, listHidden, two, listWidth, split });
            const first = window - (l.listShown ? l.list : 0) - (l.second ?? 0);
            expect(first, JSON.stringify({ window, two, listWidth, split })).toBeGreaterThanOrEqual(PANE_MIN);
          }
  });
});

describe("which agent each pane shows", () => {
  it("leaves the second pane alone when the first opens another agent", () => {
    expect(afterFirstOpens("a", "c", chat("b"))).toEqual(chat("b"));
  });

  it("swaps when the first pane opens the second pane's agent", () => {
    expect(afterFirstOpens("a", "b", chat("b"))).toEqual(chat("a"));
    expect(afterFirstOpens(null, "b", { terminal: "b", screen: true })).toBeNull();
  });

  it("closes the second pane when the first one empties", () => {
    expect(afterFirstOpens("a", null, chat("b"))).toBeNull();
  });

  it("opens beside, or swaps when asked to open the first pane's agent", () => {
    expect(openSecond("a", null, "b")).toEqual({ first: "a", second: chat("b") });
    expect(openSecond("a", chat("b"), "c")).toEqual({ first: "a", second: chat("c") });
    expect(openSecond("a", { terminal: "b", screen: true }, "a")).toEqual({ first: "b", second: chat("a") });
    expect(openSecond("a", null, "a")).toEqual({ first: "a", second: null });
  });

  it("closes the second pane's screen, then the pane, then leaves Back to the stack", () => {
    expect(backStep({ terminal: "b", screen: true }, true)).toBe("second-screen");
    expect(backStep(chat("b"), true)).toBe("second");
    expect(backStep(null, true)).toBeNull();
    // Folded: the pane isn't shown, so Back is the phone's as always.
    expect(backStep(chat("b"), false)).toBeNull();
  });
});

describe("remembered panes", () => {
  it("reads any saved shape field by field", () => {
    const mark = { terminal: "b", spaceId: "s1", cwd: "/w", shell: false, started: 5 };
    expect(readSavedPanes({ first: "a", second: { terminal: "b", screen: true }, split: 0.6, computer: "m1", secondMark: mark })).toEqual({
      first: "a",
      second: { terminal: "b", screen: true },
      split: 0.6,
      computer: "m1",
      firstMark: null,
      secondMark: mark,
    });
    const none = { first: null, second: null, split: null, computer: null, firstMark: null, secondMark: null };
    expect(readSavedPanes({ second: { terminal: 3 }, split: "x", firstMark: { spaceId: "s" } })).toEqual(none);
    expect(readSavedPanes(null)).toEqual(none);
  });

  // Agents a (first) and b (second) of space s1, remembered on computer m1.
  const agent = (terminal: string, cwd = `/w/${terminal}`, spaceId: string | null = "s1", program = "claude-code", started?: number) => ({ terminal, spaceId, cwd, program, started });
  const saved: SavedPanes = { first: "a", second: chat("b"), split: null, computer: "m1", firstMark: markOf(agent("a")), secondMark: markOf(agent("b")) };
  const listOf = (...agents: ReturnType<typeof agent>[]) => ({ received: true, find: (t: string) => agents.find((a) => a.terminal === t) });
  const both = listOf(agent("a"), agent("b"));

  it("keeps the second pane beside the agent it was remembered with, or restores both into a free first pane", () => {
    expect(checkRemembered(saved, both, "a", "m1")).toBe("keep");
    expect(checkRemembered(saved, both, null, "m1")).toBe("restore");
  });

  it("waits for the list", () => {
    expect(checkRemembered(saved, { received: false, find: () => undefined }, "a", "m1")).toBeNull();
  });

  it("closes quietly beside another agent: a link or a notification opened it first", () => {
    expect(checkRemembered(saved, listOf(agent("a"), agent("b"), agent("z")), "z", "m1")).toBe("close");
  });

  it("closes quietly when an agent is gone, on another computer, or when nothing is remembered", () => {
    expect(checkRemembered(saved, listOf(agent("a")), "a", "m1")).toBe("close");
    expect(checkRemembered(saved, listOf(agent("b")), null, "m1")).toBe("close");
    expect(checkRemembered(saved, both, "a", "m2")).toBe("close");
    expect(checkRemembered(saved, both, "a", null)).toBe("close");
    expect(checkRemembered({ ...saved, computer: null }, both, "a", "m1")).toBe("close");
    expect(checkRemembered({ ...saved, second: null }, both, "a", "m1")).toBe("close");
    expect(checkRemembered({ ...saved, second: chat("a") }, both, "a", "m1")).toBe("close");
  });

  it("tells a reused terminal id from the remembered agent by its space and folder", () => {
    expect(checkRemembered(saved, listOf(agent("a"), agent("b", "/elsewhere")), "a", "m1")).toBe("close");
    expect(checkRemembered(saved, listOf(agent("a"), agent("b", "/w/b", "s2")), "a", "m1")).toBe("close");
    expect(checkRemembered({ ...saved, secondMark: null }, both, "a", "m1")).toBe("close");
  });

  it("knows a shell by its space alone: a shell's folder changes with every cd", () => {
    const shell = (cwd: string, space = "s1") => agent("b", cwd, space, "shell");
    const withShell = { ...saved, secondMark: markOf(shell("/w/b")) };
    expect(checkRemembered(withShell, listOf(agent("a"), shell("/tmp")), "a", "m1")).toBe("keep");
    expect(checkRemembered(withShell, listOf(agent("a"), shell("/w/b", "s2")), "a", "m1")).toBe("close");
    // A shell that went on to run an agent, or an agent that exited back to its shell.
    expect(checkRemembered(withShell, listOf(agent("a"), agent("b", "/tmp")), "a", "m1")).toBe("keep");
    expect(checkRemembered(saved, listOf(agent("a"), shell("/tmp")), "a", "m1")).toBe("keep");
    // Marks saved before marks knew shells read as agents.
    expect(readSavedPanes({ secondMark: { terminal: "b", spaceId: "s1", cwd: "/w" } }).secondMark).toEqual({ terminal: "b", spaceId: "s1", cwd: "/w", shell: false, started: 0 });
  });

  it("knows a terminal by when it started, where the bridge says so", () => {
    const at = (started: number | undefined, cwd = "/w/b") => agent("b", cwd, "s1", "shell", started);
    const marked = { ...saved, secondMark: markOf(at(100)) };
    expect(checkRemembered(marked, listOf(agent("a"), at(100, "/anywhere")), "a", "m1")).toBe("keep");
    // The same id from a restarted herdr-core: another terminal, though in the same space.
    expect(checkRemembered(marked, listOf(agent("a"), at(200)), "a", "m1")).toBe("close");
    // One side doesn't know (an older bridge, a mark saved before): space (and folder) decide.
    expect(checkRemembered(marked, listOf(agent("a"), at(undefined, "/tmp")), "a", "m1")).toBe("keep");
    expect(checkRemembered(saved, listOf(agent("a"), agent("b", "/w/b", "s1", "claude-code", 300)), "a", "m1")).toBe("keep");
  });

  it("names the computer the app follows", () => {
    expect(computerOf({ kind: "demo" })).toBe("demo");
    expect(computerOf({ kind: "machine", id: "m1" })).toBe("m1");
    expect(computerOf(null)).toBeNull();
    expect(sameMark(markOf(agent("a")), markOf(agent("a")))).toBe(true);
    expect(sameMark(markOf(agent("a")), null)).toBe(false);
    expect(isMarked(markOf(agent("a")), undefined)).toBe(false);
  });
});

describe("which route is a page of the panes", () => {
  it("knows the empty pane, an agent's chat and screen, and the pages that float over them", () => {
    expect(agentOf("/")).toBeNull();
    expect(agentOf("/t/t7")).toBe("t7");
    expect(agentOf("/t/t%207/screen")).toBe("t 7");
    expect(agentOf("/settings")).toBeUndefined();
    expect(onPanes("/t/t7/screen")).toBe(true);
    expect(onPanes("/settings")).toBe(false);
    expect(onPanes("/picture")).toBe(false);
    expect(onPanes("/pair")).toBe(false);
  });
});

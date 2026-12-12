import { describe, expect, it } from "vitest";

import type { AgentSummary, Sidebar, SpaceSummary } from "@/client/protocol";
import { spaceColors } from "@/theme/tokens";
import { readSavedPrefs, setShowOption } from "./options";
import { avatarLetter, colorForName, gitTail, lapseHold, pickWorkspace, setMatchMac, shownWorkspace, type WorkspacePrefs } from "./spaces";
import { agentReference, agentName, takesPictures, agentsInWorkspace, workspaceCounts, buildInbox, findRanges, keepUnchanged, matchAgent, parentsWithHelpers, sectionOf, spaceLine, statusLine, summaryLine, type InboxItem, type InboxOptions } from "./model";

const agent = (p: Partial<AgentSummary> & Pick<AgentSummary, "terminal">): AgentSummary => ({
  program: "claude-code",
  chat: true,
  title: p.terminal,
  space: null,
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

/** The list as short strings: "# Needs you (2)", "@ shop (3 agents)", "t1", "  t2a", "+ p open 0/3", "zz 2". */
const shape = (items: InboxItem[]) =>
  items.map((i) => {
    switch (i.type) {
      case "section":
        return `# ${i.title} (${i.count})`;
      case "space":
        return `@ ${i.worktree ? "└ " : ""}${i.space.name} (${i.label})`;
      case "helpers":
        return `+ ${i.parent} ${i.collapsed ? "folded" : "open"} ${i.hidden}/${i.total}`;
      case "hibernated":
        return `zz ${i.count}`;
      case "spaceRow": {
        const l = spaceLine(i);
        return `= ${i.worktree ? "└ " : ""}${i.space.name}: ${[l.lead, l.text].filter(Boolean).join(" · ")}${i.unread ? ` (${i.unread} unread)` : ""}`;
      }
      case "agent":
        return `${i.depth ? "  " : ""}${i.key}`;
    }
  });

const byState = (list: AgentSummary[], opts: InboxOptions = {}) => buildInbox(list, { ...opts, list: { groupBy: "state", ...opts.list } });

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

describe("buildInbox, grouped by state", () => {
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
    const { items, stickyIndices } = byState(list);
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
    expect(shape(byState(list).items)).toEqual(["# Needs you (1)", "p", "+ p open 0/2", "  h2", "  h1", "# Working (1)", "w"]);
  });

  it("folds helpers but keeps the ones that need you visible", () => {
    const list = [
      agent({ terminal: "p", state: "working" }),
      agent({ terminal: "h1", parent: "p", state: "working" }),
      agent({ terminal: "h2", parent: "p", state: "done", unread: true }),
      agent({ terminal: "h3", parent: "p", state: "blocked" }),
    ];
    const { items } = byState(list, { collapsed: new Set(["p"]) });
    expect(shape(items)).toEqual(["# Needs you (1)", "p", "+ p folded 2/3", "  h3"]);
    const h3 = items.find((i) => i.key === "h3");
    expect(h3).toMatchObject({ surfaced: true, lastHelper: true });
  });

  it("shows a helper whose parent is gone at the top level", () => {
    const list = [agent({ terminal: "h", parent: "gone", state: "working" })];
    expect(shape(byState(list).items)).toEqual(["# Working (1)", "h"]);
  });

  it("filters to agents that need you, or to unread ones; a helper whose parent is filtered out stands alone", () => {
    const list = [
      agent({ terminal: "p", state: "working" }),
      agent({ terminal: "h", parent: "p", state: "blocked", unread: true }),
      agent({ terminal: "d", state: "done", unread: true }),
      agent({ terminal: "i", state: "idle" }),
    ];
    const chips = { show: { chips: true } };
    expect(shape(byState(list, { filter: "needs", list: chips }).items)).toEqual(["# Needs you (1)", "h"]);
    expect(shape(byState(list, { filter: "unread", list: chips }).items)).toEqual(["# Needs you (1)", "h", "# Done (1)", "d"]);
    expect(byState(list, { filter: "unread", list: chips }).shown).toBe(2);
  });

  it("ignores the filter while the chips are hidden", () => {
    const list = [agent({ terminal: "w", state: "working" }), agent({ terminal: "b", state: "blocked" })];
    expect(byState(list, { filter: "needs" }).shown).toBe(2);
    expect(byState(list, { filter: "needs", list: { show: { chips: false } } }).shown).toBe(2);
  });

  it("searches title, space, tab and cwd; every word must match; folded helpers open while searching", () => {
    const list = [
      agent({ terminal: "a", title: "Fix the checkout", space: "shop", tab: "api", cwd: "/Users/demo/shop" }),
      agent({ terminal: "b", title: "Docs search", space: "docs", tab: "search", cwd: "/Users/demo/docs" }),
      agent({ terminal: "c", title: "Helper", parent: "b", cwd: "/Users/demo/docs/www" }),
    ];
    expect(shape(byState(list, { query: "SHOP api" }).items)).toEqual(["# Idle (1)", "a"]);
    expect(shape(byState(list, { query: "demo/docs", collapsed: new Set(["b"]) }).items)).toEqual(["# Idle (2)", "b", "+ b open 0/1", "  c"]);
    expect(byState(list, { query: "nothing like this" }).items).toEqual([]);
  });

  it("is empty for no agents", () => {
    expect(byState([])).toMatchObject({ items: [], stickyIndices: [], shown: 0, hiddenByOptions: 0 });
  });

  it("survives a parent cycle", () => {
    const list = [agent({ terminal: "a", parent: "b" }), agent({ terminal: "b", parent: "a" })];
    expect(byState(list).shown).toBe(2);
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
    // A shell started from the phone runs no agent: no "No reply yet", whatever its state.
    expect(statusLine({ program: "shell", state: "idle", kind: null, msg: null, preview: null }).text).toBe("No agent running");
    expect(statusLine({ program: "shell", state: "idle", kind: null, msg: null, preview: null }, { preview: false }).text).toBe("No agent running");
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

// ------------------------------------------------------------------ spaces and list options

const sp = (id: string, workspace: "default" | "personal", priority: SpaceSummary["priority"] = 0, git: SpaceSummary["git"] = null): SpaceSummary => ({
  id,
  name: id,
  workspace,
  color: "#123456",
  priority,
  git,
  worktreeOf: null,
});

/** Desktop order: docs (high), shop, infra (low), api (lowest), core (Personal), empty (no agents). */
const sidebar = (p: Partial<Sidebar> = {}): Sidebar => ({
  spaces: [sp("docs", "default", 1), sp("shop", "default", 0, { branch: "main", ahead: 2, behind: 1, repo: null }), sp("infra", "default", -1), sp("api", "default", -2), sp("core", "personal"), sp("empty", "default")],
  hibernated: [
    { id: "z1", name: "old", workspace: "default", color: "#123456", reason: "", at: 5 },
    { id: "z2", name: "garden", workspace: "personal", color: "#123456", reason: "Spring", at: 4 },
  ],
  current: "default",
  workspaces: true,
  ...p,
});

const inSpace = (space: string | null, p: Partial<AgentSummary> & Pick<AgentSummary, "terminal">) => agent({ space, spaceId: space, ...p });

/** One agent per space, all idle at the same time unless said otherwise. */
const fleet = () => [
  inSpace("api", { terminal: "api1", since: 10 }),
  inSpace("infra", { terminal: "infra1", since: 10 }),
  inSpace("shop", { terminal: "shop1", state: "working", since: 20 }),
  inSpace("shop", { terminal: "shop2", state: "blocked", since: 5 }),
  inSpace("docs", { terminal: "docs1", since: 30 }),
  inSpace("core", { terminal: "core1", since: 40 }),
  agent({ terminal: "loose", since: 50 }),
  // Known to the desktop by name only (its id isn't in the sidebar): shows in every workspace.
  agent({ terminal: "named", space: "scratch", spaceId: "gone", state: "done", unread: true, since: 1 }),
];

describe("buildInbox, grouped by space", () => {
  it("keeps the desktop's order and its priority styling with Match on", () => {
    const inbox = buildInbox(fleet(), { sidebar: sidebar() });
    expect(inbox.workspace).toBe("default");
    expect(shape(inbox.items)).toEqual([
      "@ docs (1 agent)",
      "docs1",
      "@ shop (2 agents)",
      "shop2",
      "shop1",
      "@ infra (1 agent)",
      "infra1",
      "@ api (1 agent)",
      "api1",
      "@ scratch (1 agent)",
      "named",
      "@ No space (1 agent)",
      "loose",
    ]);
    expect(inbox.stickyIndices).toEqual([0, 2, 5, 7, 9, 11]);
    const looks = Object.fromEntries(inbox.items.flatMap((i) => (i.type === "space" ? [[i.space.name, i.look]] : [])));
    expect(looks.docs).toEqual({ high: true, dim: false, outlined: false });
    expect(looks.shop).toEqual({ high: false, dim: false, outlined: false });
    expect(looks.infra).toEqual({ high: false, dim: true, outlined: false });
    expect(looks.api).toEqual({ high: false, dim: true, outlined: true });
    expect(looks.scratch).toEqual({ high: false, dim: false, outlined: false });
    // Rows carry their group's look, so a dimmed group dims its rows too.
    expect(inbox.items.find((i) => i.key === "api1")).toMatchObject({ look: { dim: true, outlined: true } });
  });

  it("orders spaces by urgency, then recency, without priority styling with Match off", () => {
    const inbox = buildInbox(fleet(), { sidebar: sidebar(), list: { matchMac: false, workspace: "default" } });
    expect(shape(inbox.items).filter((l) => l.startsWith("@"))).toEqual([
      "@ shop (2 agents)", // needs you
      "@ scratch (1 agent)", // done
      "@ docs (1 agent)", // idle, newest
      "@ api (1 agent)", // idle, since 10, name order
      "@ infra (1 agent)",
      "@ No space (1 agent)",
    ]);
    expect(inbox.items.every((i) => !("look" in i) || (!i.look.high && !i.look.dim && !i.look.outlined))).toBe(true);
  });

  it("hides spaces that have no agents left after filtering", () => {
    const inbox = buildInbox(fleet(), { sidebar: sidebar(), filter: "needs", list: { show: { chips: true } } });
    expect(shape(inbox.items)).toEqual(["@ shop (1 agent)", "shop2"]);
  });

  it("sorts inside a space by priority (pinned, urgency, newest) or by recency (pinned, newest)", () => {
    const list = [
      inSpace("shop", { terminal: "old-blocked", state: "blocked", since: 1 }),
      inSpace("shop", { terminal: "new-idle", since: 9 }),
      inSpace("shop", { terminal: "mid-working", state: "working", since: 5 }),
      inSpace("shop", { terminal: "pinned-idle", pinned: true, since: 0 }),
    ];
    expect(shape(buildInbox(list, { sidebar: sidebar() }).items)).toEqual(["@ shop (4 agents)", "pinned-idle", "old-blocked", "mid-working", "new-idle"]);
    expect(shape(buildInbox(list, { sidebar: sidebar(), list: { sort: "recent" } }).items)).toEqual(["@ shop (4 agents)", "pinned-idle", "new-idle", "mid-working", "old-blocked"]);
  });

  it("nests helpers under their parent in the parent's space, or lists them flat", () => {
    const list = [inSpace("shop", { terminal: "p", state: "working" }), inSpace("docs", { terminal: "h", parent: "p", state: "blocked" })];
    expect(shape(buildInbox(list, { sidebar: sidebar() }).items)).toEqual(["@ shop (2 agents)", "p", "+ p open 0/1", "  h"]);
    expect(shape(buildInbox(list, { sidebar: sidebar(), list: { show: { helpers: false } } }).items)).toEqual(["@ docs (1 agent)", "h", "@ shop (1 agent)", "p"]);
  });
});

describe("worktree spaces", () => {
  const tree = sidebar({
    spaces: [sp("app", "default"), { ...sp("app-spike", "default"), worktreeOf: "app" }, { ...sp("app-fix", "default"), worktreeOf: "app" }, sp("other", "default")],
  });
  const list = ["app", "app-spike", "app-fix", "other"].map((s) => inSpace(s, { terminal: s }));

  it("sit under their checkout like on the desktop, with Match on", () => {
    expect(shape(buildInbox(list, { sidebar: tree }).items)).toEqual(["@ app (1 agent)", "app", "@ └ app-spike (1 agent)", "app-spike", "@ └ app-fix (1 agent)", "app-fix", "@ other (1 agent)", "other"]);
    expect(shape(buildInbox(list, { sidebar: tree, list: { matchMac: false } }).items).filter((l) => l.includes("└"))).toEqual([]);
    // Its rows move in with it.
    const rows = buildInbox(list, { sidebar: tree }).items.filter((i) => i.type === "agent");
    expect(rows.map((i) => i.type === "agent" && i.worktree)).toEqual([false, true, true, false]);
  });

  it("stand on their own when their checkout has no agents in the list", () => {
    expect(shape(buildInbox(list.slice(1), { sidebar: tree }).items).filter((l) => l.startsWith("@"))).toEqual(["@ app-spike (1 agent)", "@ app-fix (1 agent)", "@ other (1 agent)"]);
  });
});

describe("the spaces view", () => {
  const spaces = (agents = fleet(), list: NonNullable<InboxOptions["list"]> = {}, more: InboxOptions = {}) => buildInbox(agents, { sidebar: sidebar(), ...more, list: { view: "spaces", ...list } });

  it("has a row per open space of the workspace in the desktop's order, also one without agents, and no agent rows", () => {
    const inbox = spaces();
    expect(shape(inbox.items)).toEqual([
      "= docs: 1 agent, idle",
      "= shop: 1 needs you · 1 working",
      "= infra: 1 agent, idle",
      "= api: 1 agent, idle",
      "= empty: No agents",
      "= scratch: 1 done (1 unread)",
      "= No space: 1 agent, idle",
    ]);
    expect(inbox.stickyIndices).toEqual([]);
    const shop = inbox.items.find((i) => i.key === "r:shop");
    // The row's dot is the agent that most needs the person; its time the newest activity.
    expect(shop).toMatchObject({ count: 2, needs: 1, working: 1, done: 0, newest: 20, lead: { terminal: "shop2" }, look: { high: false, dim: false } });
    expect(inbox.items.find((i) => i.key === "r:empty")).toMatchObject({ count: 0, newest: null, lead: null });
    expect(inbox.items.find((i) => i.key === "r:api")).toMatchObject({ look: { dim: true, outlined: true } });
  });

  it("puts the most urgent space first with Match off, spaces without agents last", () => {
    expect(shape(spaces(fleet(), { matchMac: false, workspace: "default" }).items)).toEqual([
      "= shop: 1 needs you · 1 working",
      "= scratch: 1 done (1 unread)",
      "= docs: 1 agent, idle",
      "= api: 1 agent, idle",
      "= infra: 1 agent, idle",
      "= empty: No agents",
      "= No space: 1 agent, idle",
    ]);
  });

  it("follows the workspace, the chips and the idle and low-priority toggles", () => {
    expect(shape(spaces(fleet(), { workspace: "personal", matchMac: false }).items)).toEqual(["= scratch: 1 done (1 unread)", "= core: 1 agent, idle", "= No space: 1 agent, idle"]);
    // A chip leaves the spaces with such an agent, counting only those.
    expect(shape(spaces(fleet(), { show: { chips: true } }, { filter: "needs" }).items)).toEqual(["= shop: 1 needs you"]);
    // Idle off: spaces where nothing goes on leave, with the ones without agents.
    const busy = spaces(fleet(), { show: { idle: false } });
    expect(shape(busy.items)).toEqual(["= shop: 1 needs you · 1 working", "= scratch: 1 done (1 unread)"]);
    expect(busy.hiddenByOptions).toBe(4);
    expect(shape(spaces(fleet(), { show: { lowPriority: false } }).items).some((l) => l.includes("infra") || l.includes("api"))).toBe(false);
    expect(shape(spaces(fleet(), { show: { hibernated: true } }).items).at(-1)).toBe("zz 1");
  });

  it("counts a helper in the space it runs in", () => {
    const list = [inSpace("docs", { terminal: "p", state: "working" }), inSpace("shop", { terminal: "h", parent: "p", state: "blocked" })];
    expect(shape(spaces(list).items).slice(0, 2)).toEqual(["= docs: 1 working", "= shop: 1 needs you"]);
  });

  it("keeps worktrees under their checkout, also a checkout without agents", () => {
    const tree = sidebar({ spaces: [sp("app", "default"), { ...sp("app-spike", "default"), worktreeOf: "app" }, sp("other", "default")] });
    const inbox = buildInbox([inSpace("app-spike", { terminal: "a" })], { sidebar: tree, list: { view: "spaces" } });
    expect(shape(inbox.items)).toEqual(["= app: No agents", "= └ app-spike: 1 agent, idle", "= other: No agents"]);
  });

  it("lists agents under their spaces while a search runs, whatever the grouping", () => {
    const found = spaces(fleet(), { groupBy: "none" }, { query: "shop" });
    expect(shape(found.items)).toEqual(["@ shop (2 agents)", "shop2", "shop1"]);
  });

  it("without the desktop's sidebar lists the spaces known by name", () => {
    const inbox = buildInbox(fleet(), { list: { view: "spaces" } });
    expect(shape(inbox.items)[0]).toBe("= shop: 1 needs you · 1 working");
    expect(inbox.items.every((i) => i.type === "spaceRow")).toBe(true);
  });
});

describe("spaceLine", () => {
  const line = (count: number, p: Partial<{ needs: number; done: number; working: number; shells: number }> = {}) => spaceLine({ count, needs: 0, done: 0, working: 0, shells: 0, ...p });
  it("leads with what needs the person and counts the rest", () => {
    expect(line(6, { needs: 2, done: 1, working: 1 })).toEqual({ lead: "2 need you", text: "1 done · 1 working · 2 idle" });
    expect(line(1, { needs: 1 })).toEqual({ lead: "1 needs you", text: null });
    expect(line(3, { working: 1 })).toEqual({ lead: null, text: "1 working · 2 idle" });
  });
  it("says what is in a space where nothing goes on", () => {
    expect(line(0)).toEqual({ lead: null, text: "No agents" });
    expect(line(1)).toEqual({ lead: null, text: "1 agent, idle" });
    expect(line(4)).toEqual({ lead: null, text: "4 agents, idle" });
    expect(line(2, { shells: 2 })).toEqual({ lead: null, text: "2 terminals" });
    expect(line(2, { shells: 1 })).toEqual({ lead: null, text: "2 agents, idle" });
  });
});

describe("gitTail", () => {
  const g = (branch: string, ahead = 0, behind = 0, repo: string | null = null) => ({ branch, ahead, behind, repo });
  it("says what the desktop says after a space's name", () => {
    expect(gitTail({ name: "shop", git: g("ledger-v2", 2, 1) })).toEqual({ where: "ledger-v2", ahead: 2, behind: 1 });
    expect(gitTail({ name: "shop", git: g("main", 2) })).toEqual({ where: "", ahead: 2, behind: 0 });
    expect(gitTail({ name: "shop", git: g("master") })).toBeNull();
    expect(gitTail({ name: "Spike", git: g("spike") })).toBeNull();
    expect(gitTail({ name: "notes", git: g("draft", 0, 0, "herdr") })).toEqual({ where: "herdr · draft", ahead: 0, behind: 0 });
    expect(gitTail({ name: "notes", git: g("main", 0, 0, "herdr") })?.where).toBe("herdr");
    expect(gitTail({ name: "x", git: null })).toBeNull();
  });
});

describe("buildInbox, other views", () => {
  it("by state, Priority puts high-priority spaces first and lowered ones last inside a section (Match on only)", () => {
    const list = [inSpace("api", { terminal: "low", since: 99 }), inSpace("shop", { terminal: "mid", since: 50 }), inSpace("docs", { terminal: "high", since: 1 })];
    expect(shape(byState(list, { sidebar: sidebar() }).items)).toEqual(["# Idle (3)", "high", "mid", "low"]);
    expect(shape(byState(list, { sidebar: sidebar(), list: { groupBy: "state", matchMac: false } }).items)).toEqual(["# Idle (3)", "low", "mid", "high"]);
    expect(byState(list, { sidebar: sidebar() }).items.find((i) => i.key === "low")).toMatchObject({ look: { dim: true, outlined: true } });
  });

  it("with no grouping is one list without headers", () => {
    const inbox = buildInbox(fleet(), { sidebar: sidebar(), list: { groupBy: "none" } });
    expect(inbox.stickyIndices).toEqual([]);
    expect(shape(inbox.items)).toEqual(["shop2", "named", "shop1", "docs1", "loose", "infra1", "api1"]);
  });
});

describe("buildInbox, workspaces and show options", () => {
  it("shows one workspace; spaces the sidebar doesn't know show in both", () => {
    const personal = buildInbox(fleet(), { sidebar: sidebar({ current: "personal" }) });
    expect(personal.workspace).toBe("personal");
    expect(shape(personal.items)).toEqual(["@ core (1 agent)", "core1", "@ scratch (1 agent)", "named", "@ No space (1 agent)", "loose"]);
    expect(buildInbox(fleet(), { sidebar: sidebar(), list: { matchMac: false, workspace: "both" } }).shown).toBe(8);
  });

  it("searches every workspace and finds what the toggles hide", () => {
    const opts = { sidebar: sidebar(), list: { show: { idle: false, lowPriority: false } } };
    expect(shape(buildInbox(fleet(), { ...opts, query: "core1" }).items)).toEqual(["@ core (1 agent)", "core1"]);
    expect(shape(buildInbox(fleet(), { ...opts, query: "api1" }).items)).toEqual(["@ api (1 agent)", "api1"]);
  });

  it("hides idle agents but keeps a parent whose helper is busy", () => {
    const list = [
      inSpace("shop", { terminal: "p" }),
      inSpace("shop", { terminal: "h", parent: "p", state: "working" }),
      inSpace("shop", { terminal: "i" }),
      inSpace("shop", { terminal: "seen", state: "done", unread: false }),
      inSpace("shop", { terminal: "unseen", state: "done", unread: true }),
    ];
    const inbox = buildInbox(list, { sidebar: sidebar(), list: { show: { idle: false } } });
    expect(shape(inbox.items)).toEqual(["@ shop (3 agents)", "unseen", "p", "+ p open 0/1", "  h"]);
    expect(inbox.hiddenByOptions).toBe(2);
  });

  it("hides lowered spaces when asked, and counts what it hid", () => {
    const inbox = buildInbox(fleet(), { sidebar: sidebar(), list: { show: { lowPriority: false } } });
    expect(shape(inbox.items).filter((l) => l.startsWith("@"))).toEqual(["@ docs (1 agent)", "@ shop (2 agents)", "@ scratch (1 agent)", "@ No space (1 agent)"]);
    expect(inbox.hiddenByOptions).toBe(2);
  });

  it("adds a Hibernated row for the shown workspace when asked, never while filtering or searching", () => {
    const s = sidebar();
    expect(buildInbox(fleet(), { sidebar: s }).items.at(-1)?.type).toBe("agent");
    const on = { sidebar: s, list: { show: { hibernated: true, chips: true } } };
    expect(shape(buildInbox(fleet(), on).items).at(-1)).toBe("zz 1");
    expect(buildInbox(fleet(), on).hibernated.map((h) => h.name)).toEqual(["old"]);
    expect(buildInbox(fleet(), { ...on, list: { ...on.list, matchMac: false, workspace: "both" } }).hibernated).toHaveLength(2);
    expect(shape(buildInbox(fleet(), { ...on, filter: "needs" }).items)).not.toContain("zz 1");
    expect(shape(buildInbox(fleet(), { ...on, query: "shop" }).items)).not.toContain("zz 1");
    expect(buildInbox(fleet(), { ...on, sidebar: sidebar({ hibernated: [] }) }).items.at(-1)?.type).toBe("agent");
  });

  it("counts agents per workspace for the switch, and who needs you there", () => {
    const list = [...fleet(), inSpace("core", { terminal: "core2", state: "error" })];
    expect(workspaceCounts(list, sidebar())).toEqual({ default: { agents: 7, needs: 1 }, personal: { agents: 4, needs: 1 } });
    expect(agentsInWorkspace(list, sidebar(), { matchMac: true, workspace: "default", base: null }).map((a) => a.terminal)).toEqual(["api1", "infra1", "shop1", "shop2", "docs1", "loose", "named"]);
  });
});

describe("without the desktop's sidebar", () => {
  it("groups by space name with a color from the name, shows everything, and has no workspaces", () => {
    const inbox = buildInbox(fleet(), { sidebar: null });
    expect(inbox.workspace).toBe("both");
    expect(shape(inbox.items).filter((l) => l.startsWith("@"))).toEqual(["@ shop (2 agents)", "@ scratch (1 agent)", "@ core (1 agent)", "@ docs (1 agent)", "@ api (1 agent)", "@ infra (1 agent)", "@ No space (1 agent)"]);
    const shop = inbox.items.find((i) => i.type === "space" && i.space.name === "shop");
    expect(shop).toMatchObject({ space: { key: "name:shop", color: colorForName("shop"), known: false, workspace: null }, look: { high: false, dim: false } });
    expect(workspaceCounts(fleet(), null)).toEqual({ default: { agents: 8, needs: 1 }, personal: { agents: 8, needs: 1 } });
  });

  it("treats an agent without spaceId (an older bridge) like one known by name", () => {
    const { spaceId: _, ...old } = inSpace("shop", { terminal: "x" });
    const inbox = buildInbox([old as AgentSummary], { sidebar: sidebar() });
    expect(shape(inbox.items)).toEqual(["@ shop (1 agent)", "x"]);
    expect(inbox.items[0]).toMatchObject({ space: { known: false } });
  });

  it("picks one of the six colors, the same one every time", () => {
    for (const name of ["shop", "billing", "a", "data-platform-warehouse", "ž"]) {
      expect(spaceColors).toContain(colorForName(name));
      expect(colorForName(name)).toBe(colorForName(name));
    }
    expect(new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(colorForName)).size).toBeGreaterThan(3);
    expect(avatarLetter(" shop")).toBe("S");
    expect(avatarLetter("")).toBe("?");
  });
});

describe("the shown workspace", () => {
  const follow: WorkspacePrefs = { matchMac: true, workspace: "default", base: null };

  it("follows the desktop with Match on, and shows everything without workspaces", () => {
    expect(shownWorkspace(sidebar({ current: "personal" }), follow)).toBe("personal");
    expect(shownWorkspace(sidebar({ workspaces: false, current: "personal" }), follow)).toBe("both");
    expect(shownWorkspace(null, { matchMac: false, workspace: "personal", base: null })).toBe("both");
  });

  it("holds a pick on the phone until the desktop switches", () => {
    const desk = sidebar({ current: "default" });
    const held = pickWorkspace(desk, follow, "personal");
    expect(held).toEqual({ matchMac: true, workspace: "personal", base: "default" });
    expect(shownWorkspace(desk, held)).toBe("personal");
    // The desktop moves on: it wins, and the hold is gone for good.
    const moved = sidebar({ current: "personal" });
    expect(shownWorkspace(moved, held)).toBe("personal");
    const lapsed = lapseHold(moved, held);
    expect(lapsed.base).toBeNull();
    expect(shownWorkspace(sidebar({ current: "default" }), lapsed)).toBe("default");
    expect(lapseHold(desk, held)).toBe(held);
    // Picking what the desktop shows is no hold.
    expect(pickWorkspace(desk, held, "default")).toEqual({ matchMac: true, workspace: "default", base: null });
    expect(shownWorkspace(desk, pickWorkspace(desk, follow, "both"))).toBe("both");
  });

  it("is the phone's own choice with Match off, and turning Match off keeps what is shown", () => {
    const own = setMatchMac(sidebar({ current: "personal" }), follow, false);
    expect(own).toEqual({ matchMac: false, workspace: "personal", base: null });
    expect(shownWorkspace(sidebar({ current: "default" }), own)).toBe("personal");
    expect(pickWorkspace(sidebar(), own, "both")).toEqual({ matchMac: false, workspace: "both", base: null });
    expect(setMatchMac(sidebar(), { ...own, base: "default" }, true)).toEqual({ matchMac: true, workspace: "personal", base: null });
  });
});

describe("saved prefs", () => {
  it("opens prefs saved before List options grouped by space, keeping the folds; the chips start hidden", () => {
    expect(readSavedPrefs({ filter: "needs", collapsed: ["p"] })).toEqual({
      filter: "all",
      collapsed: ["p"],
      listWidth: null,
      listHidden: false,
      matchMac: true,
      workspace: "default",
      base: null,
      view: "agents",
      groupBy: "space",
      sort: "priority",
      density: "comfortable",
      show: { avatars: true, git: true, preview: true, helpers: true, idle: true, lowPriority: true, hibernated: false, chips: false },
    });
  });

  it("keeps a saved filter only while the chips are shown", () => {
    expect(readSavedPrefs({ filter: "unread", show: { chips: true } })).toMatchObject({ filter: "unread", show: { chips: true } });
    expect(readSavedPrefs({ filter: "unread", show: { chips: false } })).toMatchObject({ filter: "all", show: { chips: false } });
  });

  it("drops the filter when the chips are hidden, and only then", () => {
    const shown = readSavedPrefs({ filter: "needs", show: { chips: true } });
    expect(setShowOption(shown, "idle", false)).toMatchObject({ filter: "needs", show: { idle: false, chips: true } });
    expect(setShowOption(shown, "chips", false)).toMatchObject({ filter: "all", show: { chips: false } });
    expect(setShowOption(readSavedPrefs({}), "chips", true)).toMatchObject({ filter: "all", show: { chips: true } });
  });

  it("falls back field by field on damaged or unknown values", () => {
    const p = readSavedPrefs({ filter: "weird", collapsed: ["a", 3], groupBy: "state", sort: 7, base: "mars", show: { idle: false, avatars: "yes" } });
    expect(p).toMatchObject({ filter: "all", collapsed: ["a"], groupBy: "state", sort: "priority", base: null, show: { idle: false, avatars: true, hibernated: false } });
    expect(readSavedPrefs(null)).toEqual(readSavedPrefs({}));
    expect(readSavedPrefs("garbage").groupBy).toBe("space");
    expect(readSavedPrefs({ view: "spaces" }).view).toBe("spaces");
    expect(readSavedPrefs({ view: "tiles" }).view).toBe("agents");
    expect(readSavedPrefs({ listWidth: 12, listHidden: "yes" })).toMatchObject({ listWidth: null, listHidden: false });
    expect(readSavedPrefs({ listWidth: 455, listHidden: true })).toMatchObject({ listWidth: 455, listHidden: true });
  });
});

describe("statusLine without previews", () => {
  it("says only the state for finished and idle agents", () => {
    expect(statusLine({ state: "done", kind: null, msg: null, preview: "Long reply" }, { preview: false })).toEqual({ lead: null, leadTone: null, text: "Finished" });
    expect(statusLine({ state: "idle", kind: null, msg: null, preview: "Long reply" }, { preview: false }).text).toBe("Idle");
    expect(statusLine({ state: "error", kind: null, msg: "boom", preview: "x" }, { preview: false }).text).toBe("boom");
  });
});

describe("keepUnchanged", () => {
  // One sidebar for both lists, as in the app: the same object until the desktop sends a new one.
  const bar = sidebar();
  const build = (list: readonly AgentSummary[], sb: Sidebar = bar) => buildInbox(list, { sidebar: sb }).items;
  const agentsOf = (items: InboxItem[]) => items.flatMap((i) => (i.type === "agent" ? [i.agent] : []));

  it("keeps every row an agents frame did not change, so the list re-renders only the changed one", () => {
    const first = build(fleet());
    // The next frame: shop1's message changed; every other agent keeps its object (as setAgents does).
    const next = agentsOf(first).map((a) => (a.terminal === "shop1" ? { ...a, msg: "Reading model.ts" } : a));
    const second = keepUnchanged(first, build(next));
    expect(second.map((i) => i.key)).toEqual(first.map((i) => i.key));
    expect(second.filter((i, n) => i !== first[n]).map((i) => i.key)).toEqual(["shop1"]);
  });

  it("gives a row its new object when its look or space changed", () => {
    const first = build(fleet());
    // The desktop moved "infra" up from -1 to 1: its header and row change, nothing else does.
    const moved = { ...bar, spaces: bar.spaces.map((s) => (s.id === "infra" ? { ...s, priority: 1 as const } : s)) };
    const second = keepUnchanged(first, build(agentsOf(first), moved));
    expect(second.filter((i) => !first.includes(i)).map((i) => i.key).sort()).toEqual(["infra1", "s:infra"]);
  });

  it("returns the new list as it is when nothing came before", () => {
    const items = build(fleet());
    expect(keepUnchanged(null, items)).toBe(items);
    expect(keepUnchanged([], items)).toBe(items);
  });
});

describe("a reference to an agent, for another agent", () => {
  it("reads like the desktop's Copy reference", () => {
    expect(agentReference({ terminal: "t7", tab: "checkout", tabId: "tb12", cwd: "/Users/demo/shop", title: "x" })).toBe(
      '[Agent running in Herdr tab "checkout" (tab tb12, hc terminal t7, folder /Users/demo/shop). Use the /herdr skill to read or message it (hc read t7, hc send t7 "...").]',
    );
    // An older bridge sends no tab id; a terminal outside the app has no tab at all.
    expect(agentReference({ terminal: "t7", tab: null, cwd: null, title: "fix cart" })).toBe(
      '[Agent running in Herdr tab "fix cart" (hc terminal t7). Use the /herdr skill to read or message it (hc read t7, hc send t7 "...").]',
    );
  });
});

describe("what the chat calls the agent", () => {
  it("names Claude and Codex, and keeps pictures to Claude", () => {
    expect([agentName("claude-code"), agentName(undefined), agentName("codex"), agentName("antigravity"), agentName("opencode")]).toEqual(["Claude", "Claude", "Codex", "Antigravity", "the agent"]);
    expect([takesPictures("claude-code"), takesPictures(undefined), takesPictures("codex")]).toEqual([true, true, false]);
  });
});

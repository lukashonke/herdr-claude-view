// The desktop sidebar for the phone: invented spaces, a fake `herdr-app ls`, a temporary shared.json.

import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { Inbox, type HerdrTerminal } from "../src/agents.ts";
import type { ServerFrame, Sidebar } from "../src/protocol.ts";
import { appSpaces, colorOf, GitCache, MARK, parseStatus, placeOf, priorityOf, repoOf, run, SidebarSource, sidebarOf, type AppSpace } from "../src/sidebar.ts";
import { agent, socket, startMobile, tmp } from "./helpers.ts";

const NOW = 1_800_000_000_000;
const space = (id: string, name: string, terminals: string[] = [], folder = `/work/${name}`): AppSpace => ({
  id,
  name,
  folder,
  machine: null,
  tabs: [{ terminals: terminals.map((terminal) => ({ terminal })) }],
});

describe("the sidebar from the app's state", () => {
  const spaces = [space("s1", "shop"), space("s2", "notes"), space("s3", "infra")];
  const shared = {
    "space.personal": ["s2", "h2", "gone"],
    "workspace.current": "personal",
    "space.colors": { s1: "ansi3", s2: "#ABCDEF", s3: "magenta" },
    "space.priority": { s1: { p: 1, until: NOW + 1 }, s2: { p: -1, until: NOW - 1 }, s3: { p: -2 } },
    "space.hibernated": [
      { id: "h1", name: "old", machine: null, color: "ansi4", reason: "done for now", at: 5, tabs: [] },
      { id: "h2", name: "older", machine: null, color: "#112233", at: 9, tabs: [] },
      { id: "h3", name: "remote", machine: "vps", color: "ansi1", reason: "", at: 7, tabs: [] },
      "not a record",
    ],
  };

  test("workspaces, colors, priorities, hibernated, in the desktop's order", () => {
    const git = { branch: "feature", ahead: 2, behind: 0, repo: "/code/shop/.git", name: "shop", linked: false };
    expect(sidebarOf(spaces, shared, (id) => (id === "s1" ? git : null), NOW)).toEqual({
      spaces: [
        // Named like its repo: the name isn't repeated.
        { id: "s1", name: "shop", workspace: "default", color: MARK.ansi3, priority: 1, git: { branch: "feature", ahead: 2, behind: 0, repo: null }, worktreeOf: null },
        { id: "s2", name: "notes", workspace: "personal", color: "#abcdef", priority: 0, git: null, worktreeOf: null }, // expired at midnight
        { id: "s3", name: "infra", workspace: "default", color: MARK.ansi6, priority: -2, git: null, worktreeOf: null },
      ],
      hibernated: [
        { id: "h2", name: "older", workspace: "personal", color: "#112233", reason: "", at: 9 },
        { id: "h1", name: "old", workspace: "default", color: MARK.ansi4, reason: "done for now", at: 5 },
      ],
      current: "personal",
      workspaces: true,
    } satisfies Sidebar);
  });

  test("stock Herdr: no Personal workspace unless a space really is in it", () => {
    const stock = sidebarOf(spaces, { "space.personal": ["closed-long-ago"] }, () => null, NOW)!;
    expect([stock.workspaces, stock.current]).toEqual([false, "default"]);
    expect(stock.spaces.map((s) => [s.workspace, s.color, s.priority])).toEqual(Array(3).fill(["default", MARK.ansi6, 0]));
    expect(sidebarOf(spaces, {}, () => null, NOW)?.workspaces).toBe(false);
    // Only a hibernated space in Personal still counts.
    expect(sidebarOf(spaces, { "space.personal": ["h1"], "space.hibernated": [{ id: "h1", name: "x", at: 1 }] }, () => null, NOW)?.workspaces).toBe(true);
  });

  test("a broken shared.json is no sidebar; odd values fall back to the defaults", () => {
    for (const bad of [null, "text", [1, 2], 42]) expect(sidebarOf(spaces, bad, () => null, NOW)).toBeNull();
    const odd = sidebarOf(spaces, { "space.personal": "s1", "space.colors": [], "space.priority": { s1: { p: 7 }, s2: "high" }, "space.hibernated": {} }, () => null, NOW)!;
    expect(odd.spaces.map((s) => [s.workspace, s.priority])).toEqual(Array(3).fill(["default", 0]));
    expect(odd.hibernated).toEqual([]);
    expect([colorOf("#12345"), colorOf(7), colorOf("ansi5")]).toEqual([MARK.ansi6, MARK.ansi6, MARK.ansi5]);
    expect([priorityOf({ p: 1 }, NOW), priorityOf({ p: -1, until: NOW }, NOW), priorityOf(null, NOW)]).toEqual([1, 0, 0]);
  });

  test("worktree spaces right after their checkout's, per workspace, as the desktop lists them", () => {
    const checkout = (name: string, branch = "main") => ({ branch, ahead: 0, behind: 0, repo: `/code/${name}/.git`, name, linked: false });
    const worktree = (name: string, branch: string) => ({ ...checkout(name, branch), linked: true });
    const git: Record<string, ReturnType<typeof checkout>> = {
      a: worktree("shop", "fix-tax"), // listed before its checkout
      b: checkout("shop"),
      c: checkout("api"),
      d: worktree("shop", "discounts"),
      e: worktree("api", "auth"), // its checkout is in the other workspace: stays where it is
      f: worktree("billing", "x"), // no checkout open
      g: checkout("shop"), // a second checkout space of the same repo
    };
    const list = ["a", "b", "c", "d", "e", "f", "g"].map((id) => space(id, id === "b" ? "Shop" : `space ${id}`));
    const s = sidebarOf(list, { "space.personal": ["e"] }, (id) => git[id] ?? null, NOW)!;
    expect(s.spaces.map((w) => [w.id, w.worktreeOf, w.git?.repo])).toEqual([
      ["b", null, null], // named like the repo, case aside
      ["a", "b", null],
      ["d", "b", null],
      ["c", null, "api"],
      ["e", null, "api"], // Personal: its checkout (c) is in Default
      ["f", null, "billing"],
      ["g", null, "shop"],
    ]);
    expect(s.spaces.find((w) => w.id === "a")?.git).toEqual({ branch: "fix-tax", ahead: 0, behind: 0, repo: null });
  });

  test("a repo's name and whether a folder is a worktree", () => {
    expect(repoOf("/code/shop/.git", "/code/shop")).toEqual({ repo: "/code/shop/.git", name: "shop", linked: false });
    expect(repoOf("/code/shop/.git", "/code/shop.worktrees/fix")).toEqual({ repo: "/code/shop/.git", name: "shop", linked: true });
    expect(repoOf("/srv/shop.git", "/srv/shop-wt")).toMatchObject({ name: "shop", linked: true }); // a bare repo's worktree
  });

  test("only this machine's spaces from herdr-app ls", () => {
    expect(appSpaces({ spaces: [space("s1", "a"), { ...space("s9", "b"), machine: "vps" }, { id: 3 }] })?.map((s) => s.id)).toEqual(["s1"]);
    expect(appSpaces({ error: "no window" })).toBeNull();
    expect(appSpaces(null)).toBeNull();
  });

  test("a space is where its first terminal is now, else where it was made", () => {
    const terms: Record<string, Partial<HerdrTerminal>> = { t1: { cwd: "/work/a", foreground: { cwd: "/work/a/sub" } }, t2: { cwd: "/work/b" } };
    const of = (a: string) => terms[a] as HerdrTerminal | undefined;
    expect(placeOf(space("s", "x", ["t9", "t1", "t2"]), of)).toBe("/work/a/sub");
    expect(placeOf(space("s", "x", ["t2"]), of)).toBe("/work/b");
    expect(placeOf(space("s", "x", ["t9"], "/made/here"), of)).toBe("/made/here");
  });

  test("git status: branch and ahead/behind", () => {
    expect(parseStatus("# branch.oid abc\n# branch.head feature/x\n# branch.upstream origin/feature/x\n# branch.ab +3 -1\n")).toEqual({ branch: "feature/x", ahead: 3, behind: 1 });
    expect(parseStatus("# branch.oid abc\n# branch.head (detached)\n")).toEqual({ branch: "(detached)", ahead: 0, behind: 0 });
  });
});

describe("git", () => {
  const repo = tmp();
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
  git("init", "-q", "-b", "trunk");
  git("commit", "-q", "--allow-empty", "-m", "one");
  mkdirSync(join(repo, "sub"));
  const plain = tmp();

  test("a repo's branch, no repo, and each place once however often asked", async () => {
    let done = 0;
    const cache = new GitCache(() => done++);
    cache.ask([repo, join(repo, "sub"), plain, repo]);
    while (done < 3) await Bun.sleep(10);
    const real = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: repo }).stdout.toString().trim();
    expect(cache.get(repo)?.git).toEqual({ branch: "trunk", ahead: 0, behind: 0, repo: real, name: real.split("/").at(-2)!, linked: false });
    expect(cache.get(join(repo, "sub"))?.git?.linked).toBe(false);
    expect(cache.get(plain)).toMatchObject({ git: null, unsure: false });
    expect(cache.sameRepo(repo).sort()).toEqual([repo, join(repo, "sub")].sort());
    expect(cache.stale([repo, plain], Date.now() + 61_000)).toEqual([repo]); // a non-repo isn't asked again
  });

  test("a worktree is linked to its checkout's repo", async () => {
    const wt = join(tmp(), "wt");
    git("worktree", "add", "-q", "-b", "side", wt);
    let done = 0;
    const cache = new GitCache(() => done++);
    cache.ask([wt, repo]);
    while (done < 2) await Bun.sleep(10);
    expect(cache.get(wt)?.git).toMatchObject({ branch: "side", linked: true, repo: cache.get(repo)?.git?.repo });
    expect(cache.sameRepo(wt).sort()).toEqual([repo, wt].sort());
  });

  test("a command that hangs is given up on time", async () => {
    const started = Date.now();
    expect(await run(["sleep", "30"], { ms: 100 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await run(["/no/such/binary"])).toBeNull();
  });
});

describe("following the app", () => {
  const home = tmp();
  const bin = join(tmp(), "herdr-app-ls");
  const lsOut = join(home, "ls.json");
  writeFileSync(bin, `#!/bin/sh\n[ -f ${JSON.stringify(join(home, "hang"))} ] && sleep 30\ncat ${JSON.stringify(lsOut)}\n`);
  chmodSync(bin, 0o755);
  const setLs = (v: unknown) => writeFileSync(lsOut, JSON.stringify(v));
  const setShared = (v: unknown) => writeFileSync(join(home, "shared.json"), typeof v === "string" ? v : JSON.stringify(v));

  const terms = new Map<string, HerdrTerminal>();
  let mapped = new Map<string, string>();
  const inbox = {
    terminal: (a: string) => terms.get(a),
    onChange: () => () => {},
    setSpaces: (m: Map<string, string>) => void (mapped = m),
  } as unknown as Inbox;
  const source = new SidebarSource(inbox, { appHome: home, ls: [bin], poll: 50, timeout: 1500 });
  const got: (Sidebar | null)[] = [];
  let stop = () => {};
  afterAll(() => stop());
  const next = async (n: number) => {
    for (let i = 0; i < 250 && got.length < n; i++) await Bun.sleep(20);
    return got[n - 1];
  };

  test("sends the sidebar once read, then only changes", async () => {
    setLs({ spaces: [space("s1", "shop", ["t1"]), space("s2", "notes", ["t2"])] });
    setShared({ "space.colors": { s1: "ansi2" } });
    stop = source.subscribe((s) => got.push(s));
    expect((await next(1))?.spaces.map((s) => [s.id, s.color])).toEqual([["s1", MARK.ansi2], ["s2", MARK.ansi6]]);
    expect([...mapped]).toEqual([["t1", "s1"], ["t2", "s2"]]);
    await Bun.sleep(300); // several polls, nothing changed
    expect(got).toHaveLength(1);
    setShared({ "space.colors": { s1: "ansi2" }, "space.personal": ["s2"], "workspace.current": "personal" });
    expect(await next(2)).toMatchObject({ current: "personal", workspaces: true });
  });

  test("a broken, huge or missing shared.json, or no app: null, and back when readable", async () => {
    setShared("{ not json");
    expect(await next(3)).toBeNull();
    setShared({});
    expect((await next(4))?.spaces).toHaveLength(2);
    setShared(`{"pad":"${"x".repeat(9 * 1024 * 1024)}"}`);
    expect(await next(5)).toBeNull();
    setShared({});
    expect(await next(6)).not.toBeNull();
    setLs({ error: "the app isn't running" });
    expect(await next(7)).toBeNull();
    expect(mapped.size).toBe(0);
    setLs({ spaces: [space("s1", "shop", ["t1"])] });
    expect((await next(8))?.spaces).toHaveLength(1);
  });

  test("a herdr-app that hangs doesn't stall the server", async () => {
    writeFileSync(join(home, "hang"), "");
    const started = performance.now();
    let ticks = 0;
    const beat = setInterval(() => ticks++, 10);
    expect(await next(9)).toBeNull(); // given up after the timeout
    clearInterval(beat);
    expect(ticks).toBeGreaterThan((performance.now() - started) / 10 / 3);
    Bun.spawnSync(["rm", join(home, "hang")]);
    expect(await next(10)).not.toBeNull();
  });

  test("stops reading when the last subscriber leaves", async () => {
    stop();
    stop = () => {};
    const n = got.length;
    setLs({ spaces: [] });
    await Bun.sleep(300);
    expect(got).toHaveLength(n);
  });
});

test("the app's own space for a terminal wins over its label", () => {
  const inbox = new Inbox();
  const t = (address: string, label?: string): HerdrTerminal => ({ address, state: "live", cwd: "/w", labels: label ? { "herdr.space": label } : {}, status: { app: "claude-code", state: "idle" } });
  inbox.line({ seq: 1, channel: null, terminals: [t("t1", "s-label"), t("t2"), t("t3", "s3")] });
  expect(inbox.agents().map((a) => a.spaceId)).toEqual(["s-label", null, "s3"]);
  inbox.setSpaces(new Map([["t1", "s-app"], ["t2", "s2"]]));
  expect(inbox.agents().map((a) => a.spaceId)).toEqual(["s-app", "s2", "s3"]);
});

test("the socket: hello, agents, then the sidebar, then its changes", async () => {
  let push: (s: Sidebar | null) => void = () => {};
  const sidebar: Sidebar = { spaces: [], hibernated: [], current: "default", workspaces: false };
  const m = await startMobile([agent("hcv-test-nowhere-sb")], { sidebar: { subscribe: (fn) => ((push = fn), fn(sidebar), () => (push = () => {})) } });
  try {
    const { ensureToken } = await import("../src/auth.ts");
    const auth = { type: "auth", token: ensureToken(m.dir), client: { name: "t", version: "0" } };
    const r = await socket(m.base, [auth], (f) => f.some((x) => x.type === "sidebar"));
    const frames: ServerFrame[] = await new Promise((resolve) => {
      r.ws.onmessage = (e) => resolve([...r.frames, JSON.parse(String(e.data))]);
      push(null);
    });
    expect(frames.map((f) => f.type)).toEqual(["hello", "agents", "sidebar", "sidebar"]);
    expect(frames.at(-1)).toEqual({ type: "sidebar", sidebar: null });
    r.ws.close();
  } finally {
    m.stop();
  }
});

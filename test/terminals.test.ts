// New terminals from the phone: the request's checks, how herdr is asked, and the inbox row a
// plain shell gets while it runs no agent.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { Inbox, summarize } from "../src/agents.ts";
import { checkBody, spaceFolder } from "../src/terminals.ts";
import { agent, fakeHc, startMobile, tmp } from "./helpers.ts";

describe("checkBody", () => {
  test("a space id, and optionally one line to run and a herdr name", () => {
    expect(checkBody({ space: "sp1" })).toEqual({ ok: true, body: { space: "sp1" } });
    expect(checkBody({ space: "sp1", run: "npm test", name: "hcv-test-a" })).toEqual({ ok: true, body: { space: "sp1", run: "npm test", name: "hcv-test-a" } });
    expect(checkBody({ space: "sp1", run: "   " })).toEqual({ ok: true, body: { space: "sp1" } });
    for (const bad of [null, "sp1", {}, { space: "" }, { space: "../x" }, { space: 7 }, { space: "sp1", run: "ls\nrm -rf ~" }, { space: "sp1", run: "a\x1b[A" }, { space: "sp1", run: "x".repeat(1001) }, { space: "sp1", name: "Bad Name" }, { space: "sp1", name: "-x" }, { space: "sp1", name: "a.b" }, { space: "sp1", name: "x".repeat(33) }])
      expect(checkBody(bad).ok).toBe(false);
  });
});

describe("the inbox row", () => {
  const shell = agent("t9", { name: "hcv-test-sh", status: null, labels: { "hcv.phone": "1", "herdr.space": "sp1", where: "Demo / 3" } });

  test("a phone-started shell: listed, program shell, no chat, idle, its space", () => {
    expect(summarize(shell, null, null)).toMatchObject({ terminal: "t9", program: "shell", chat: false, state: "idle", spaceId: "sp1", title: "hcv-test-sh" });
    // Unnamed: its folder rather than the desktop's tab number; a tab renamed on the desktop wins.
    expect(summarize({ ...shell, name: null }, null, null).title).toBe("shop");
    expect(summarize({ ...shell, name: null, labels: { ...shell.labels, where: "Demo / deploy" } }, null, null).title).toBe("deploy");
  });

  test("other terminals without an agent stay out; the shell turns into an agent row", () => {
    const inbox = new Inbox();
    inbox.line({ terminals: [shell, agent("t8", { status: null, labels: {} }), agent("t7", { labels: { "hcv.phone": "1" }, status: { app: "codex", state: "working" } })] });
    expect(inbox.agents().map((a) => [a.terminal, a.program])).toEqual([["t9", "shell"], ["t7", "codex"]]);
  });
});

describe("POST /m/terminals", () => {
  const hc = fakeHc();
  const dir = tmp();
  const folder = tmp();
  const herdrApp = join(dir, "herdr-app");
  const calls = join(dir, "calls");
  // A fake Herdr app: `ls` lists one open space in `folder`; every call is recorded.
  writeFileSync(
    herdrApp,
    `#!/bin/sh
echo "$*" >> ${JSON.stringify(calls)}
if [ "$1" = ls ]; then echo '${JSON.stringify({ spaces: [{ id: "sp1", name: "Demo", folder, tabs: [] }, { id: "sp2", name: "Elsewhere", machine: "vps", tabs: [] }] })}'; fi
`,
  );
  chmodSync(herdrApp, 0o755);
  writeFileSync(calls, "");
  let m: Awaited<ReturnType<typeof startMobile>>;
  let open: Awaited<ReturnType<typeof startMobile>>;
  beforeAll(async () => {
    m = await startMobile([], { writeAllow: ["hcv-test-nowhere-x", "space:sp1"], herdrApp: [herdrApp] });
    open = await startMobile([], { writeAllow: ["hcv-test-nowhere-x"], herdrApp: [herdrApp] });
  });
  afterAll(() => {
    m.stop();
    open.stop();
    hc.restore();
  });
  const runs = () => hc.calls().filter((c) => c[0] === "run");
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 100 && !f(); i++) await Bun.sleep(20);
  };

  const phoneShells = (n: number) => hc.set("ls", { terminals: Array.from({ length: n }, (_, i) => ({ address: `t${i}`, state: "live" })) });

  test("starts a shell with the space's labels, in its folder, with no parent", async () => {
    hc.clear();
    phoneShells(9);
    hc.set("run", { address: "t9", state: "live" });
    hc.set("read", { text: "" }); // the shell is still loading
    expect(await m.post("/m/terminals", { space: "sp1", name: "hcv-test-sh", run: "echo secret-words" })).toEqual([200, { terminal: "t9" }]);
    await Bun.sleep(300);
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([]); // nothing typed before the prompt shows
    hc.set("read", { text: "demo@host ~ % " });
    const [call] = runs();
    expect(call?.slice(0, 7)).toEqual(["run", "--bg", "--json", "--no-parent", "--no-notify", "--cwd", folder]);
    expect(call?.slice(7)).toEqual(["--label", "herdr.space=sp1", "--label", expect.stringMatching(/^herdr\.tab=tb-phone-[0-9a-f]{16}$/), "--label", "hcv.phone=1", "--name", "hcv-test-sh"]);
    // Then, without holding the response: the line typed into it, and the tab named.
    await until(() => hc.calls().some((c) => c[0] === "send") && readFileSync(calls, "utf8").includes("tab.rename"));
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([["send", "--json", "--", "t9", "echo secret-words"]]);
    const tab = call![10]!.slice("herdr.tab=".length);
    expect(readFileSync(calls, "utf8")).toContain(`do tab.rename --id ${tab} --name hcv-test-sh`);
    // Logged with its space, never the line it runs.
    await until(() => m.log.some((l) => l.includes(" run: ")));
    expect(m.log.find((l) => l.includes("new terminal"))).toMatch(/^\d{4}-.+Z write t9 new terminal in space sp1 named hcv-test-sh with a line to run: ok$/);
    expect(m.log.join("\n")).not.toContain("secret-words");
  });

  test("refused: not allowlisted, unknown or remote space, bad body, taken name", async () => {
    hc.clear();
    phoneShells(0);
    expect(await open.post("/m/terminals", { space: "sp1" })).toEqual([403, { ok: false, reason: expect.any(String) }]);
    expect(open.log.at(-1)).toMatch(/new terminal in space sp1: refused: not in the write allowlist$/);
    expect((await m.post("/m/terminals", { space: "sp9" }))[0]).toBe(403);
    const anywhere = await startMobile([], { writeAllow: [], herdrApp: [herdrApp] });
    expect((await anywhere.post("/m/terminals", { space: "sp9" }))[0]).toBe(404);
    expect((await anywhere.post("/m/terminals", { space: "sp2" }))[0]).toBe(404); // another machine's space
    expect((await anywhere.post("/m/terminals", { space: "sp1", run: "a\nb" }))[0]).toBe(400);
    expect(runs()).toEqual([]);
    hc.set("run", { error: { kind: "name_taken", message: "a live terminal is already named \"x\"" } });
    expect(await anywhere.post("/m/terminals", { space: "sp1", name: "x" })).toEqual([409, { ok: false, reason: "A terminal with that name is already running" }]);
    // At most 10 open at once, counted by herdr by the phone label.
    hc.clear();
    phoneShells(10);
    const [status, body] = await anywhere.post("/m/terminals", { space: "sp1" });
    expect([status, body.reason]).toEqual([429, "10 terminals started from the phone are still open; close some on the computer first (at most 10)"]);
    expect(hc.calls()).toEqual([["ls", "--json", "--label", "hcv.phone=1"]]);
    hc.set("ls", {});
    expect((await anywhere.post("/m/terminals", { space: "sp1" }))[0]).toBe(502);
    const r = await fetch(`http://${anywhere.base}/m/terminals`, { method: "POST", body: JSON.stringify({ space: "sp1" }) });
    expect(r.status).toBe(401);
    anywhere.stop();
  });

  test("herdr can't count the open ones (hc ls fails or hangs): refused, nothing started", async () => {
    hc.clear();
    const refused: [number, unknown] = [502, { ok: false, reason: "herdr isn't answering on the computer" }];
    try {
      hc.script("ls", `echo '{"error":{"kind":"unavailable","message":"no server"}}' >&2; exit 1`);
      expect(await m.post("/m/terminals", { space: "sp1" })).toEqual(refused);
      hc.script("ls", `echo '{"terminals":[]}'; exit 1`); // an answer, but from a failed call
      expect(await m.post("/m/terminals", { space: "sp1" })).toEqual(refused);
      hc.script("ls", "exec sleep 30");
      const t = Date.now();
      expect(await m.post("/m/terminals", { space: "sp1" })).toEqual(refused);
      expect(Date.now() - t).toBeLessThan(6000);
      expect(runs()).toEqual([]);
    } finally {
      hc.script("ls", null);
    }
  }, 15_000);

  test("two starts at once with 9 open: exactly one passes", async () => {
    hc.clear();
    phoneShells(9);
    // A slow count, and a start that makes it 10: two unserialized starts would both see 9.
    hc.script("ls", "sleep 0.3");
    hc.script("run", `echo '{"terminals":${JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ address: `t${i}`, state: "live" })))}}' > "$FIX/ls.json"; echo '{"address":"t9"}'; exit 0`);
    try {
      const both = await Promise.all([m.post("/m/terminals", { space: "sp1" }), m.post("/m/terminals", { space: "sp1" })]);
      expect(both.map(([status]) => status).sort()).toEqual([200, 429]);
      expect(runs()).toHaveLength(1);
    } finally {
      hc.script("ls", null);
      hc.script("run", null);
    }
  });
});

describe("the folder a new terminal of a space starts in", () => {
  const live = (cwd: string) => ({ state: "live", cwd });
  const all = () => true;

  test("where most of the space's terminals are, not the app's own folder for the space", () => {
    expect(spaceFolder([live("/w/other"), live("/w/game"), live("/w/game")], "/w/other", all)).toBe("/w/game");
    expect(spaceFolder([live("/w/game"), live("/w/other")], "/w/other", all)).toBe("/w/game"); // a tie: the first
    expect(spaceFolder([{ state: "finished", cwd: "/w/old" }, live("/w/game")], null, all)).toBe("/w/game");
  });

  test("folders that are gone don't count; then the app's folder, then nothing", () => {
    const exists = (p: string) => p !== "/w/gone";
    expect(spaceFolder([live("/w/gone"), live("/w/gone"), live("/w/game")], "/w/app", exists)).toBe("/w/game");
    expect(spaceFolder([live("/w/gone")], "/w/app", exists)).toBe("/w/app");
    expect(spaceFolder(null, "/w/gone", exists)).toBeNull();
    expect(spaceFolder([], undefined, exists)).toBeNull();
  });
});

import { readFileSync } from "fs";
// The phone API's guards, end to end over HTTP and WebSocket, with a fake `hc` (test/helpers.ts):
// nothing here can reach a real herdr terminal.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "fs";
import { join } from "path";
import type { HerdrTerminal } from "../src/agents.ts";
import { ensureToken } from "../src/auth.ts";
import { MAX_FRAME } from "../src/mobile.ts";
import { parsePrompt } from "../src/prompt.ts";
import type { OpsPage } from "../src/protocol.ts";
import { validTerminal, type Session } from "../src/resolve.ts";
import { phoneOnly } from "../src/server.ts";
import { blockedState, Sessions } from "../src/session.ts";
import { agent, fakeHc, fakeInbox, socket, startMobile, tmp } from "./helpers.ts";

const rule = "─".repeat(120);
const dashes = "╌".repeat(120);
const dialog = (command: string) =>
  [
    "❯ make the tests pass",
    "",
    rule,
    " Bash command",
    "",
    dashes,
    ` ${command}`,
    dashes,
    "",
    " Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. No",
    "",
    " Tab to amend · ctrl+e to explain · Esc to cancel",
  ].join("\n");

const T = "hcv-test-nowhere-answer";
const SHELL = "hcv-test-nowhere-sh";
const hcFake = fakeHc();
const terminals: HerdrTerminal[] = [
  agent(T, { status: { app: "claude-code", state: "blocked", kind: "permission" } }),
  agent(SHELL, { status: null }),
  agent("vps/t7", { name: "hcv-test-nowhere-remote" }),
];
let m: Awaited<ReturnType<typeof startMobile>>;
beforeAll(async () => {
  m = await startMobile(terminals, { writeAllow: [T, SHELL, "hcv-test-nowhere-remote"], authWait: 300, rotationCheck: 50 });
});
afterAll(() => {
  m.stop();
  hcFake.restore();
});

/** What `hc get` and `hc read` will say about T. */
function blockedOn(command: string, status_ms: number, turn: number, state = "blocked") {
  const t = { address: T, state: "live", turn, status_ms, status: { app: "claude-code", state, kind: "permission" } };
  hcFake.set(`get.${T}`, t);
  hcFake.set(`read.${T}`, { text: dialog(command) });
  return parsePrompt(dialog(command), t.status, blockedState(t));
}
const presses = () => hcFake.calls().filter((c) => c[0] === "keys");

describe("answer", () => {
  test("presses the option's digit once per blocked state, and refuses everything else with 409", async () => {
    const first = blockedOn("npm test", 1_700_000_000_000, 4)!;
    expect(first.options[0]!.id).toMatch(/^1\.[0-9a-f]{16}$/);
    hcFake.clear();
    expect(await m.post(`/m/t/${T}/answer`, { option: first.options[1]!.id })).toEqual([200, { ok: true }]);
    expect(presses()).toEqual([["keys", "--json", "--", T, "2"]]);

    // A double tap, or a retry after a timeout: the dialog still shows, but it was answered.
    const [again, body] = await m.post(`/m/t/${T}/answer`, { option: first.options[1]!.id });
    expect([again, body.reason]).toEqual([409, "This dialog was already answered; wait for the next one"]);
    // The next dialog looks the same, but it is a new blocked state: the old id doesn't fit it.
    const next = blockedOn("npm test", 1_700_000_009_000, 5)!;
    const [stale, why] = await m.post(`/m/t/${T}/answer`, { option: first.options[0]!.id });
    expect([stale, why.reason]).toEqual([409, "The dialog changed; look at it again"]);
    expect(await m.post(`/m/t/${T}/answer`, { option: next.options[0]!.id })).toEqual([200, { ok: true }]);
    expect(presses()).toEqual([
      ["keys", "--json", "--", T, "2"],
      ["keys", "--json", "--", T, "1"],
    ]);
  });

  test("a dialog of several steps takes an answer per step, free text is typed, steps move", async () => {
    const shot = (name: string) => readFileSync(new URL(`./fixtures/dialogs/${name}.txt`, import.meta.url), "utf8");
    const t = { address: T, state: "live", turn: 7, status_ms: 1_700_000_200_000, status: { app: "claude-code", state: "blocked", kind: "question" } };
    const on = (name: string) => {
      hcFake.set(`get.${T}`, t);
      hcFake.set(`read.${T}`, { text: shot(name) });
      return parsePrompt(shot(name), t.status, blockedState(t))!;
    };
    hcFake.clear();
    const one = on("questions-step1");
    expect(await m.post(`/m/t/${T}/answer`, { option: one.options[1]!.id })).toEqual([200, { ok: true }]);
    // The same blocked state, the next step: answered too.
    const two = on("questions-step2-multi");
    expect(await m.post(`/m/t/${T}/answer`, { option: two.options[0]!.id })).toEqual([200, { ok: true }]);
    // The screen didn't change yet: a second tap is refused.
    expect((await m.post(`/m/t/${T}/answer`, { option: two.options[2]!.id }))[0]).toBe(409);
    const typed = on("questions-step2-on-text");
    expect(await m.post(`/m/t/${T}/answer`, { option: typed.options[3]!.id, text: "XL" })).toEqual([200, { ok: true }]);
    on("questions-step2-typed");
    expect(await m.post(`/m/t/${T}/answer`, { move: "next" })).toEqual([200, { ok: true }]);
    on("questions-review");
    expect(await m.post(`/m/t/${T}/answer`, { move: "back" })).toEqual([200, { ok: true }]);
    expect(hcFake.calls().filter((c) => c[0] === "keys" || c[0] === "send")).toEqual([
      ["keys", "--json", "--", T, "2"],
      ["keys", "--json", "--", T, "1"],
      ["send", "--force", "--json", "--", T, "XL"],
      ["keys", "--json", "--", T, "enter"],
      ["keys", "--json", "--", T, "left"],
    ]);
    expect((await m.post(`/m/t/${T}/answer`, { option: typed.options[3]!.id, text: "two\nlines" }))[0]).toBe(400);
  });

  test("nothing is pressed when Claude isn't blocked, the dialog is cut off, or the id is bad", async () => {
    const p = blockedOn("ls", 1_700_000_100_000, 6)!;
    hcFake.clear();
    blockedOn("ls", 1_700_000_100_000, 6, "working");
    expect((await m.post(`/m/t/${T}/answer`, { option: p.options[0]!.id }))[1].reason).toBe("The agent isn't waiting for an answer any more");
    blockedOn("ls", 1_700_000_100_000, 6);
    hcFake.set(`read.${T}`, { text: dialog("ls").slice(dialog("ls").indexOf(" ls")) }); // the top scrolled off
    expect(await m.post(`/m/t/${T}/answer`, { option: p.options[0]!.id })).toEqual([409, { ok: false, reason: "The dialog on the screen can't be read; answer it from the screen" }]);
    expect((await m.post(`/m/t/${T}/answer`, { option: "x" }))[0]).toBe(400);
    expect(presses()).toEqual([]);
  });
});

describe("hc arguments", () => {
  test("a text that looks like an option is typed, not parsed", async () => {
    hcFake.clear();
    hcFake.set(`get.${SHELL}`, { address: SHELL, state: "live", status: null });
    expect(await m.post(`/m/t/${SHELL}/send`, { text: "-h" })).toEqual([200, { ok: true, working: false }]);
    expect(hcFake.calls().find((c) => c[0] === "send")).toEqual(["send", "--json", "--", SHELL, "-h"]);
  });

  test("a terminal id can't start with -", async () => {
    expect(validTerminal("-h")).toBe(false);
    expect(validTerminal("--json")).toBe(false);
    expect(validTerminal("t-1")).toBe(true);
    expect((await m.post("/m/t/-h/keys", { keys: ["enter"] }))[0]).toBe(400);
  });

  test("a name that resolves to another machine's terminal is refused", async () => {
    const [status, body] = await m.post("/m/t/hcv-test-nowhere-remote/keys", { keys: ["enter"] });
    expect([status, body.reason]).toEqual([404, "not a live terminal on this machine"]);
  });
});

describe("sockets", () => {
  const authFrame = () => ({ type: "auth", token: ensureToken(m.dir), client: { name: "t", version: "0" } });
  const hello = (f: { type: string }[]) => f.some((x) => x.type === "agents");

  test("no auth frame in time closes with 4002; a wrong token with 4001", async () => {
    const slow = await socket(m.base, []);
    expect(slow.code).toBe(4002);
    expect(slow.frames).toEqual([{ type: "denied", reason: "no auth frame in time" }]);
    expect((await socket(m.base, [{ ...authFrame(), token: "nope" }])).code).toBe(4001);
  });

  test("an oversized frame before auth is refused without being handled", async () => {
    const r = await socket(m.base, ["x".repeat(MAX_FRAME + 1)]);
    expect(r.code).not.toBe(-1); // closed
    expect(r.frames).toEqual([]);
  });

  test("at most 16 sockets wait for auth: the oldest is closed with 4003", async () => {
    const waiting = Array.from({ length: 17 }, () => socket(m.base, [], undefined, 250));
    const results = await Promise.all(waiting);
    expect(results.filter((r) => r.code === 4003)).toHaveLength(1);
    expect(results[0]!.code).toBe(4003);
  });

  test("at most 16 phones at once: the 17th gets 4003", async () => {
    const open = await Promise.all(Array.from({ length: 16 }, () => socket(m.base, [authFrame()], hello)));
    expect(open.every((r) => r.code === 0)).toBe(true);
    const extra = await socket(m.base, [authFrame()], hello);
    expect(extra.code).toBe(4003);
    for (const r of open) r.ws.close();
    await Bun.sleep(50);
    const after = await socket(m.base, [authFrame()], hello);
    expect(after.code).toBe(0);
    after.ws.close();
  });

  test("rotating the token closes sockets opened with the old one", async () => {
    const r = await socket(m.base, [authFrame()], hello);
    const closed = new Promise<number>((resolve) => (r.ws.onclose = (e) => resolve(e.code)));
    ensureToken(m.dir, true);
    expect(await closed).toBe(4001);
  });

  test("watch follows only live terminals on this machine, by address", async () => {
    const until = (f: { type: string }[]) => f.some((x) => x.type === "unavailable");
    hcFake.set("get.hcv-test-nowhere-gone", {});
    const r = await socket(m.base, [authFrame(), { type: "watch", terminal: "hcv-test-nowhere-gone" }], until);
    expect(r.frames.at(-1)).toEqual({ type: "unavailable", terminal: "hcv-test-nowhere-gone", reason: "Not a live terminal on this machine" });
    r.ws.close();
    const named = await socket(m.base, [authFrame(), { type: "watch", terminal: "hcv-test-nowhere-remote" }], until);
    expect(named.frames.at(-1)).toMatchObject({ type: "unavailable", reason: "Not a live terminal on this machine" });
    named.ws.close();
  });
});

test("an extra listener serves the phone API and nothing else", async () => {
  const extra = phoneOnly(m.mobile, "127.0.0.1", 0, { message() {} });
  try {
    for (const path of ["/", "/t/t1", "/api/health", "/api/terminals", "/index.html"])
      expect((await fetch(`http://127.0.0.1:${extra.port}${path}`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${extra.port}/m/health`, { headers: { authorization: `Bearer ${ensureToken(m.dir)}`, host: m.base } })).status).toBe(200);
  } finally {
    extra.stop(true);
  }
});

describe("history cursors", () => {
  const user = (uuid: string, parent: string | null, text: string) =>
    `${JSON.stringify({ type: "user", uuid, parentUuid: parent, isSidechain: false, message: { role: "user", content: text }, origin: { kind: "human" } })}\n`;
  const reply = (uuid: string, parent: string, text: string) =>
    `${JSON.stringify({ type: "assistant", uuid, parentUuid: parent, isSidechain: false, message: { id: uuid, role: "assistant", content: [{ type: "text", text }] } })}\n`;
  const turns = (n: number, from = 0) => Array.from({ length: n }, (_, i) => user(`u${from + i}`, i ? `a${from + i - 1}` : null, `prompt ${from + i}`) + reply(`a${from + i}`, `u${from + i}`, `answer ${from + i}`)).join("");

  function feedOn(paths: { current: string }, slice?: number) {
    const t = agent("hcv-test-nowhere-feed", { status: { app: "claude-code", state: "idle" } });
    const pick = (): Session => ({ path: paths.current, sessionId: "s", cwd: "/x", guess: false });
    return new Sessions(fakeInbox([t]), { pick, slice }).get(t.address)!;
  }
  const page = async (feed: ReturnType<typeof feedOn>, before: string | null) => (await feed.history(before, 1)) as OpsPage & { error?: string };

  test("pages back, and a cursor from before a reset or a session switch is refused", async () => {
    const dir = tmp();
    const paths = { current: join(dir, "a.jsonl") };
    writeFileSync(paths.current, turns(3));
    const feed = feedOn(paths);
    const last = await page(feed, null);
    expect(last.ops.map((o) => o.op === "block" && o.block.kind)).toEqual(["user", "text"]);
    const earlier = await page(feed, last.earlier);
    expect(earlier.ops[0]).toMatchObject({ block: { kind: "user", text: "prompt 1" } });

    // A rewind: a new prompt branches off the first answer, hiding prompts 1 and 2.
    appendFileSync(paths.current, user("r1", "a0", "rewound"));
    await page(feed, null);
    expect((await page(feed, last.earlier)).error).toBe("The session changed; load it again");

    // /clear or a resume: the terminal now shows another transcript.
    const before = (await page(feed, null)).earlier;
    paths.current = join(dir, "b.jsonl");
    writeFileSync(paths.current, turns(2, 10));
    expect((await page(feed, null)).ops[0]).toMatchObject({ block: { text: "prompt 11" } });
    expect((await page(feed, before)).error).toBe("The session changed; load it again");
  });

  test("a long transcript is read in slices, and pages the same", async () => {
    const dir = tmp();
    const paths = { current: join(dir, "big.jsonl") };
    const output = "x".repeat(1000);
    const filler = Array.from({ length: 200 }, (_, i) =>
      `${JSON.stringify({ type: "user", uuid: `f${i}`, parentUuid: i ? `f${i - 1}` : "a1", isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: output }] } })}\n`,
    ).join("");
    writeFileSync(paths.current, turns(2) + filler + turns(2, 2).replace('"parentUuid":null', '"parentUuid":"f199"'));
    // 4 KB slices: ~60 of them, a multi-byte character or a line cut at every edge.
    const feed = feedOn(paths, 4096);
    const p = await page(feed, null);
    expect(p.ops[0]).toMatchObject({ block: { text: "prompt 3" } });
    const earlier = await page(feed, p.earlier);
    expect(earlier.ops[0]).toMatchObject({ block: { text: "prompt 2" } });
    expect(earlier.ops.length).toBe(2);
    const first = await page(feed, (await page(feed, earlier.earlier)).earlier);
    expect(first.ops[0]).toMatchObject({ block: { text: "prompt 0" } });
    expect(first.earlier).toBeNull();
  });
});

// Closing and renaming spaces and tabs: the checks, and the commands the Herdr app gets.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { checkManageBody, tabOf } from "../src/manage.ts";
import { agent, fakeHc, startMobile, tmp } from "./helpers.ts";

const ls = {
  spaces: [
    { id: "sp1", name: "Shop", folder: "/Users/demo/shop", tabs: [{ id: "tb1", terminals: [{ terminal: "t5" }] }, { id: "tb2", terminals: [{ terminal: "t6" }, { terminal: "t7" }] }] },
    { id: "sp9", name: "Far", machine: "vps", tabs: [{ id: "tb9", terminals: [{ terminal: "t9" }] }] },
  ],
};

describe("the checks", () => {
  test("the body", () => {
    expect(checkManageBody({ op: "close" })).toEqual({ ok: true, body: { op: "close" } });
    expect(checkManageBody({ op: "rename", name: "  Checkout " })).toEqual({ ok: true, body: { op: "rename", name: "Checkout" } });
    expect(checkManageBody({ op: "rename", name: "" })).toEqual({ ok: true, body: { op: "rename", name: "" } });
    for (const bad of [null, {}, { op: "hibernate" }, { op: "rename" }, { op: "rename", name: "a\nb" }, { op: "rename", name: "x".repeat(61) }]) expect(checkManageBody(bad).ok).toBe(false);
  });
  test("a terminal's tab, on this machine only", () => {
    expect(tabOf(ls, "t7")).toBe("tb2");
    expect(tabOf(ls, "t9")).toBeNull();
    expect(tabOf(ls, "t1")).toBeNull();
    expect(tabOf(null, "t5")).toBeNull();
  });
});

describe("the routes", () => {
  const hc = fakeHc();
  const dir = tmp();
  const herdrApp = join(dir, "herdr-app");
  const calls = join(dir, "calls");
  const answer = join(dir, "answer");
  writeFileSync(
    herdrApp,
    `#!/bin/sh
for a in "$@"; do printf '%s\\037' "$a"; done >> ${JSON.stringify(calls)}
printf '\\036' >> ${JSON.stringify(calls)}
if [ "$1" = ls ]; then echo '${JSON.stringify(ls)}'; exit 0; fi
cat ${JSON.stringify(answer)}
grep -q '"error"' ${JSON.stringify(answer)} && exit 1
exit 0
`,
  );
  chmodSync(herdrApp, 0o755);
  const done = () =>
    readFileSync(calls, "utf8").split("\x1e").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1)).filter((c) => c[0] === "do").map((c) => [c[1], JSON.parse(c[2]!)]);
  const reset = (v: unknown = {}) => (writeFileSync(calls, ""), writeFileSync(answer, JSON.stringify(v)));
  const terminals = [agent("t5"), agent("t6", { status: null }), agent("t1")];
  let m: Awaited<ReturnType<typeof startMobile>>;
  let closed: Awaited<ReturnType<typeof startMobile>>;
  beforeAll(async () => {
    m = await startMobile(terminals, { herdrApp: [herdrApp] });
    closed = await startMobile(terminals, { writeAllow: ["t6", "space:sp2"], herdrApp: [herdrApp] });
  });
  afterAll(() => {
    m.stop();
    closed.stop();
    hc.restore();
  });

  test("a space is renamed and closed by its id", async () => {
    reset();
    expect(await m.post("/m/spaces/sp1", { op: "rename", name: "7" })).toEqual([200, { ok: true }]);
    expect(await m.post("/m/spaces/sp1", { op: "close" })).toEqual([200, { ok: true }]);
    expect(done()).toEqual([
      ["space.rename", { id: "sp1", name: "7" }],
      ["space.close", { id: "sp1", confirmed: true }],
    ]);
    // Logged without the name.
    expect(m.log.filter((l) => l.includes("space sp1")).map((l) => l.replace(/^\S+ /, ""))).toEqual(["write - rename space sp1: ok", "write - close space sp1: ok"]);
  });

  test("a tab is named by a terminal in it, a plain shell too", async () => {
    reset();
    expect(await m.post("/m/t/t6/tab", { op: "rename", name: "Logs" })).toEqual([200, { ok: true }]);
    expect(await m.post("/m/t/t5/tab", { op: "close" })).toEqual([200, { ok: true }]);
    expect(done()).toEqual([
      ["tab.rename", { id: "tb2", name: "Logs" }],
      ["tab.close", { id: "tb1", confirmed: true }],
    ]);
  });

  test("refused: not open, another machine's, not allowlisted, a bad body, Herdr's own refusal", async () => {
    reset();
    expect(await m.post("/m/spaces/sp2", { op: "close" })).toEqual([404, { ok: false, reason: "That space isn't open on the computer any more" }]);
    expect((await m.post("/m/spaces/sp9", { op: "close" }))[0]).toBe(404);
    expect(await m.post("/m/t/t1/tab", { op: "close" })).toEqual([404, { ok: false, reason: "This terminal isn't in a tab on the computer" }]);
    expect((await m.post("/m/t/t404/tab", { op: "close" }))[0]).toBe(404);
    expect(await closed.post("/m/spaces/sp1", { op: "close" })).toEqual([403, { ok: false, reason: "changing this space is not allowed here" }]);
    expect((await closed.post("/m/t/t5/tab", { op: "close" }))[0]).toBe(403);
    expect((await m.post("/m/spaces/sp1", { op: "hibernate" }))[0]).toBe(400);
    expect((await m.post("/m/t/t5/tab", { op: "rename" }))[0]).toBe(400);
    expect(done()).toEqual([]);
    reset({ error: "no window is open" });
    expect(await m.post("/m/spaces/sp1", { op: "close" })).toEqual([502, { ok: false, reason: "Herdr couldn't do it: no window is open" }]);
  });

  test("the bridge says it can", async () => {
    const r = await fetch(`http://${m.base}/m/health`, { headers: m.auth });
    expect(((await r.json()) as { features: string[] }).features).toContain("manage");
  });
});

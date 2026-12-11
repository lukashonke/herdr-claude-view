// New spaces from the phone: the folder listing the phone picks from, the request's checks, and
// how the Herdr app and herdr-core are asked.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { checkSpaceBody, folderPath, listFolders, MAX_FOLDERS, placesOf } from "../src/spaces.ts";
import { fakeHc, startMobile, tmp } from "./helpers.ts";

describe("folderPath", () => {
  test("an absolute path, normalized; nothing else", () => {
    expect(folderPath("/a/b/../c/")).toBe("/a/c");
    expect(folderPath("/")).toBe("/");
    expect(folderPath("/a//b")).toBe("/a/b");
    for (const bad of [undefined, null, 7, "", "a/b", "~/a", "./a", "/a\nb", "/a\x00", `/${"x".repeat(1024)}`]) expect(folderPath(bad)).toBeNull();
  });
});

describe("checkSpaceBody", () => {
  test("a folder, and optionally a name and one line to run", () => {
    expect(checkSpaceBody({ folder: "/code/shop" })).toEqual({ ok: true, body: { folder: "/code/shop" } });
    expect(checkSpaceBody({ folder: "/code/shop/", name: "  Shop 2  ", run: "claude" })).toEqual({ ok: true, body: { folder: "/code/shop", name: "Shop 2", run: "claude" } });
    expect(checkSpaceBody({ folder: "/code/shop", name: "   ", run: "  " })).toEqual({ ok: true, body: { folder: "/code/shop" } });
    for (const bad of [null, "/code", {}, { folder: "code" }, { folder: "/code", name: 7 }, { folder: "/code", name: "a\nb" }, { folder: "/code", name: "x".repeat(61) }, { folder: "/code", run: "ls\nrm -rf ~" }, { folder: "/code", run: "x".repeat(1001) }])
      expect(checkSpaceBody(bad).ok).toBe(false);
  });
});

describe("placesOf", () => {
  test("the folders holding the open spaces' folders, the fullest first; never home or the top", () => {
    const spaces = [
      { id: "a", name: "a", folder: "/home/me/work/a" },
      { id: "b", name: "b", folder: "/home/me/code/b" },
      { id: "c", name: "c", folder: "/home/me/code/c/" },
      { id: "d", name: "d", folder: "/home/me/notes" }, // held by home
      { id: "h", name: "h", folder: "/home/me" }, // home itself
      { id: "e", name: "e", folder: "/srv" }, // held by the top
      { id: "f", name: "f", folder: null },
      { id: "g", name: "g", folder: "relative" },
    ];
    expect(placesOf(spaces, "/home/me")).toEqual(["/home/me/code", "/home/me/work"]);
    expect(placesOf(Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, name: "s", folder: `/p${i}/x` })), "/home/me")).toHaveLength(8);
  });
});

describe("listFolders", () => {
  const root = tmp();
  for (const d of ["beta", "Alpha", "item10", "item9", ".git", "beta/inner"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "notes.txt"), "x");
  symlinkSync(join(root, "beta"), join(root, "link-to-beta"));
  symlinkSync(join(root, "notes.txt"), join(root, "link-to-file"));
  symlinkSync(join(root, "gone"), join(root, "broken-link"));

  test("the folders in it by name: no files, no hidden ones, links to folders too", async () => {
    const r = await listFolders(root, [{ id: "a", name: "a", folder: join(root, "beta", "inner") }, { id: "b", name: "b", folder: "/nowhere/at-all/x" }], "/home/me");
    expect(r).toEqual({
      ok: true,
      folders: { path: root, parent: join(root, ".."), home: "/home/me", folders: ["Alpha", "beta", "item9", "item10", "link-to-beta"], places: [join(root, "beta")] },
    });
  });

  test("no path: the home folder; the top has no parent", async () => {
    const home = await listFolders(null, [], root);
    expect(home.ok && home.folders.path).toBe(root);
    const top = await listFolders("/", [], root);
    expect(top.ok && top.folders.parent).toBeNull();
  });

  test("refused: not absolute, not there, a file", async () => {
    expect(await listFolders("beta", [], root)).toEqual({ ok: false, status: 400, reason: "path must be an absolute path" });
    expect(await listFolders(join(root, "gone"), [], root)).toEqual({ ok: false, status: 404, reason: "No such folder on the computer" });
    expect((await listFolders(join(root, "notes.txt"), [], root)).ok).toBe(false);
  });

  test("more than the limit: cut, and said so", async () => {
    const many = tmp();
    for (let i = 0; i < MAX_FOLDERS + 3; i++) mkdirSync(join(many, `d${i}`));
    const r = await listFolders(many, [], root);
    expect(r.ok && [r.folders.folders.length, r.folders.more, r.folders.folders[0], r.folders.folders.at(-1)]).toEqual([MAX_FOLDERS, true, "d0", `d${MAX_FOLDERS - 1}`]);
  });
});

describe("the /m/ routes", () => {
  const hc = fakeHc();
  const dir = tmp();
  const folder = tmp();
  mkdirSync(join(folder, "shop"));
  const herdrApp = join(dir, "herdr-app");
  const calls = join(dir, "calls");
  const answer = join(dir, "answer");
  // A fake Herdr app: `ls` lists one open space; `do` prints what the test set; every call is recorded.
  writeFileSync(
    herdrApp,
    `#!/bin/sh
for a in "$@"; do printf '%s\\037' "$a"; done >> ${JSON.stringify(calls)}
printf '\\036' >> ${JSON.stringify(calls)}
if [ "$1" = ls ]; then echo '${JSON.stringify({ spaces: [{ id: "sp1", name: "Demo", folder: join(folder, "shop"), tabs: [] }] })}'; exit 0; fi
cat ${JSON.stringify(answer)}
grep -q '"error"' ${JSON.stringify(answer)} && exit 1
exit 0
`,
  );
  chmodSync(herdrApp, 0o755);
  const appCalls = () => readFileSync(calls, "utf8").split("\x1e").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1));
  const made = (v: unknown) => writeFileSync(answer, JSON.stringify(v));
  const phoneShells = (n: number) => hc.set("ls", { terminals: Array.from({ length: n }, (_, i) => ({ address: `t${i}`, state: "live" })) });
  let m: Awaited<ReturnType<typeof startMobile>>;
  let closed: Awaited<ReturnType<typeof startMobile>>;
  beforeAll(async () => {
    m = await startMobile([], { writeAllow: ["space:new"], herdrApp: [herdrApp] });
    closed = await startMobile([], { writeAllow: ["hcv-test-nowhere-x", "space:sp1"], herdrApp: [herdrApp] });
  });
  afterAll(() => {
    m.stop();
    closed.stop();
    hc.restore();
  });
  const get = async (s: Awaited<ReturnType<typeof startMobile>>, path: string, headers: Record<string, string> = s.auth) => {
    const r = await fetch(`http://${s.base}${path}`, { headers });
    return [r.status, (await r.json()) as any] as const;
  };
  const until = async (f: () => boolean) => {
    for (let i = 0; i < 100 && !f(); i++) await Bun.sleep(20);
  };

  test("GET /m/folders lists a folder, with the open spaces' places; the token is needed", async () => {
    const [status, body] = await get(m, `/m/folders?path=${encodeURIComponent(folder)}`);
    expect([status, body.path, body.folders, body.places]).toEqual([200, folder, ["shop"], [folder]]);
    expect((await get(m, "/m/folders"))[1].path).toBe(body.home);
    expect((await get(m, "/m/folders?path=shop"))[0]).toBe(400);
    expect((await get(m, `/m/folders?path=${encodeURIComponent(join(folder, "none"))}`))[0]).toBe(404);
    expect((await get(m, "/m/folders", {}))[0]).toBe(401);
    // Reading is allowed where writes are held back.
    expect((await get(closed, `/m/folders?path=${encodeURIComponent(folder)}`))[0]).toBe(200);
  });

  test("POST /m/spaces makes the space without switching the desktop, labels its shell, types the line", async () => {
    writeFileSync(calls, "");
    hc.clear();
    phoneShells(9);
    hc.set("read", { text: "demo@host ~ % " });
    made({ space: "sp7", tab: "tb7", terminal: "t41" });
    // A name the app's `--name` form would read as a number stays a string.
    expect(await m.post("/m/spaces", { folder: join(folder, "shop"), name: "42", run: "echo secret-words" })).toEqual([200, { space: "sp7", terminal: "t41" }]);
    const [call] = appCalls().filter((c) => c[0] === "do");
    expect(call?.slice(0, 2)).toEqual(["do", "space.new"]);
    expect(JSON.parse(call![2]!)).toEqual({ folder: join(folder, "shop"), focus: false, name: "42" });
    expect(hc.calls().filter((c) => c[0] === "label")).toEqual([["label", "--json", "--", "t41", "hcv.phone=1"]]);
    await until(() => hc.calls().some((c) => c[0] === "send"));
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([["send", "--json", "--", "t41", "echo secret-words"]]);
    // Logged without the folder, the name or the line.
    const line = m.log.find((l) => l.includes("new space"));
    expect(line).toMatch(/^\d{4}-.+Z write t41 new space with a name with a line to run: ok, space sp7$/);
    expect(m.log.join("\n")).not.toMatch(/secret-words|shop/);
  });

  test("refused: not allowlisted, bad body, no such folder, the cap, Herdr's own refusal, no token", async () => {
    writeFileSync(calls, "");
    hc.clear();
    phoneShells(0);
    made({ space: "sp8", tab: "tb8", terminal: "t42" });
    expect(await closed.post("/m/spaces", { folder })).toEqual([403, { ok: false, reason: "making spaces is not allowed here" }]);
    expect((await m.post("/m/spaces", { folder: "shop" }))[0]).toBe(400);
    expect((await m.post("/m/spaces", { folder, run: "a\nb" }))[0]).toBe(400);
    expect(await m.post("/m/spaces", { folder: join(folder, "none") })).toEqual([404, { ok: false, reason: "No such folder on the computer" }]);
    phoneShells(10);
    expect((await m.post("/m/spaces", { folder }))[0]).toBe(429);
    hc.set("ls", {});
    expect((await m.post("/m/spaces", { folder }))[0]).toBe(502);
    expect(appCalls().filter((c) => c[0] === "do")).toEqual([]);
    phoneShells(0);
    made({ error: "no window is open" });
    expect(await m.post("/m/spaces", { folder })).toEqual([502, { ok: false, reason: "Herdr couldn't make the space: no window is open" }]);
    expect(hc.calls().filter((c) => c[0] === "label")).toEqual([]);
    const r = await fetch(`http://${m.base}/m/spaces`, { method: "POST", body: JSON.stringify({ folder }) });
    expect(r.status).toBe(401);
  });

  test("the bridge says it can make spaces", async () => {
    expect((await get(m, "/m/health"))[1].features).toContain("spaces");
  });
});

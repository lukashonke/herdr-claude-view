import { describe, expect, it } from "vitest";

import { BridgeConnection, foldersResult, newSpaceResult } from "./bridge";
import type { ConnectionSink } from "./connection";
import { demoFolders, demoSpace } from "./demo/folders";

const sink: ConnectionSink = { status: () => {}, agents: () => {}, sidebar: () => {}, session: () => {}, ops: () => {}, meta: () => {}, unavailable: () => {} };

type Call = { url: string; method?: string; body?: unknown };

function bridge(answer: (call: Call) => Promise<Response>) {
  const calls: Call[] = [];
  const conn = new BridgeConnection({
    url: "http://100.1.2.3:7842/",
    token: "tok",
    client: { name: "test", version: "0" },
    sink,
    deps: {
      fetch: (url, init) => {
        const call = { url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
        calls.push(call);
        return answer(call);
      },
      openSocket: () => ({}) as never,
      now: () => 0,
      random: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => {},
    },
  });
  return { conn, calls };
}

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

describe("folders", () => {
  it("asks for the home folder without a path, and for a path as given", async () => {
    const listing = { path: "/Users/me/code", parent: "/Users/me", home: "/Users/me", folders: ["a b", "c"], places: ["/Users/me/work"] };
    const { conn, calls } = bridge(() => json(listing));
    expect(await conn.folders()).toEqual({ ok: true, folders: listing });
    expect(await conn.folders("/Users/me/my code")).toEqual({ ok: true, folders: listing });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "http://100.1.2.3:7842/m/folders"],
      ["GET", "http://100.1.2.3:7842/m/folders?path=%2FUsers%2Fme%2Fmy%20code"],
    ]);
  });

  it("shows the bridge's reason, and says so when the bridge is too old", async () => {
    expect(await bridge(() => json({ ok: false, reason: "No such folder on the computer" }, 404)).conn.folders("/x")).toEqual({ ok: false, reason: "No such folder on the computer" });
    expect(await bridge(() => Promise.resolve(new Response("Not found", { status: 404 }))).conn.folders()).toEqual({ ok: false, reason: "This computer's bridge is too old to make spaces. Update it." });
  });

  it("reads a listing, tolerating what a later bridge might leave out", () => {
    expect(foldersResult({ path: "/", home: "/Users/me", folders: [], more: true })).toEqual({ ok: true, folders: { path: "/", parent: null, home: "/Users/me", folders: [], more: true, places: [] } });
    for (const bad of [null, {}, { path: "/a", home: "/h" }, { path: "/a", home: "/h", folders: [1] }, "x"]) expect(foldersResult(bad).ok).toBe(false);
  });
});

describe("newSpace", () => {
  it("posts the folder with the name and the line only when given", async () => {
    const { conn, calls } = bridge(() => json({ space: "sp9", terminal: "t41" }));
    expect(await conn.newSpace("/code/shop")).toEqual({ ok: true, space: "sp9", terminal: "t41" });
    expect(await conn.newSpace("/code/shop", { name: "Shop", run: "claude" })).toEqual({ ok: true, space: "sp9", terminal: "t41" });
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["POST", "http://100.1.2.3:7842/m/spaces", { folder: "/code/shop" }],
      ["POST", "http://100.1.2.3:7842/m/spaces", { folder: "/code/shop", name: "Shop", run: "claude" }],
    ]);
  });

  it("shows a refusal's reason; a failed request is a refusal too", async () => {
    expect(await bridge(() => json({ ok: false, reason: "No such folder on the computer" }, 404)).conn.newSpace("/x")).toEqual({ ok: false, reason: "No such folder on the computer" });
    expect(await bridge(() => Promise.resolve(new Response("Not found", { status: 404 }))).conn.newSpace("/x")).toEqual({ ok: false, reason: "This computer's bridge is too old to make spaces. Update it." });
    expect((await bridge(() => Promise.reject(new Error("Network request failed"))).conn.newSpace("/x")).ok).toBe(false);
    expect(newSpaceResult({ space: "sp1" }).ok).toBe(false);
    expect(newSpaceResult({ ok: false, reason: "" })).toEqual({ ok: false, reason: "Herdr didn't make the space." });
  });
});

describe("the demo's folders", () => {
  it("lists the home folder by name, with its places", () => {
    const home = demoFolders(undefined)!;
    expect([home.path, home.parent, home.home]).toEqual(["/Users/demo", "/Users", "/Users/demo"]);
    expect(home.folders.slice(0, 4)).toEqual(["api", "billing", "core", "data"]);
    expect(home.places.every((p) => demoFolders(p))).toBe(true);
  });
  it("walks down and up, and knows what isn't there", () => {
    expect(demoFolders("/Users/demo/data")!.folders).toEqual(["exports", "notebooks", "warehouse"]);
    expect(demoFolders("/")).toMatchObject({ path: "/", parent: null, folders: ["Users"] });
    expect(demoFolders("/Users/demo/nope")).toBeNull();
  });
  it("calls a new space after its folder unless named", () => {
    expect(demoSpace(1, "/Users/demo/playground/sketches", undefined, "personal")).toMatchObject({ id: "sp-phone-1", name: "sketches", workspace: "personal" });
    expect(demoSpace(2, "/Users/demo/shop", "Shop 2", "default").name).toBe("Shop 2");
  });
});

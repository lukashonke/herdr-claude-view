// The phone app's own update: a build is offered only while the APK matches its sidecar, and the
// APK is hashed again only when a file changes.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "crypto";
import { utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { AppBuilds, parseSidecar } from "../src/appbuild.ts";
import { startMobile, tmp } from "./helpers.ts";

const APK = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
const describeApk = (bytes: Uint8Array, over: object = {}) => ({
  version: "0.4.0",
  versionCode: 5,
  bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  md5: createHash("md5").update(bytes).digest("hex"),
  ...over,
});
const folder = (apk: Uint8Array | null, sidecar: unknown) => {
  const dir = tmp();
  if (apk) writeFileSync(join(dir, "herdr-chat.apk"), apk);
  if (sidecar !== undefined) writeFileSync(join(dir, "herdr-chat.json"), typeof sidecar === "string" ? sidecar : JSON.stringify(sidecar));
  return dir;
};

describe("parseSidecar", () => {
  test("the AppBuild shape, hashes lowercased", () => {
    const d = describeApk(APK, { sha256: describeApk(APK).sha256.toUpperCase() });
    expect(parseSidecar(d)).toEqual(describeApk(APK));
    for (const bad of [null, [], { ...d, versionCode: 0 }, { ...d, versionCode: 1.5 }, { ...d, bytes: -1 }, { ...d, sha256: "abc" }, { ...d, md5: undefined }, { ...d, version: " " }])
      expect(parseSidecar(bad)).toBeNull();
  });
});

describe("AppBuilds", () => {
  test("offers the build when size and both hashes match", async () => {
    const offer = await new AppBuilds(folder(APK, describeApk(APK))).current();
    expect(offer.build).toEqual(describeApk(APK));
  });

  test("no build: missing files, a broken sidecar, a different APK", async () => {
    expect((await new AppBuilds(folder(null, describeApk(APK))).current()).build).toBeNull();
    expect((await new AppBuilds(folder(APK, undefined)).current()).build).toBeNull();
    expect((await new AppBuilds(folder(APK, "{not json")).current()).build).toBeNull();
    expect((await new AppBuilds(folder(APK, describeApk(APK, { bytes: APK.length + 1 }))).current()).build).toBeNull();
    const other = APK.map((b) => b ^ 1);
    expect((await new AppBuilds(folder(other, describeApk(APK))).current()).build).toBeNull();
    expect((await new AppBuilds(folder(APK, describeApk(APK, { md5: "0".repeat(32) }))).current()).build).toBeNull();
  });

  test("hashed again only when a file's mtime or size changes", async () => {
    const dir = folder(APK, describeApk(APK));
    const apk = join(dir, "herdr-chat.apk");
    const t = 1_700_000_000; // whole seconds: restored exactly below
    utimesSync(apk, t, t);
    const builds = new AppBuilds(dir);
    const [a, b] = await Promise.all([builds.current(), builds.current()]);
    expect(a).toBe(b);
    // Other bytes, same size and mtime: not read again, so still offered.
    writeFileSync(apk, APK.map((x) => x ^ 1));
    utimesSync(apk, t, t);
    expect((await builds.current()).build).toEqual(describeApk(APK));
    // A new mtime: hashed again, and it no longer matches.
    utimesSync(apk, t + 5, t + 5);
    expect((await builds.current()).build).toBeNull();
    // A new sidecar for it: offered.
    writeFileSync(join(dir, "herdr-chat.json"), JSON.stringify(describeApk(APK.map((x) => x ^ 1), { versionCode: 6 })));
    expect((await builds.current()).build?.versionCode).toBe(6);
  });
});

describe("over HTTP", () => {
  let m: Awaited<ReturnType<typeof startMobile>>;
  let none: Awaited<ReturnType<typeof startMobile>>;
  beforeAll(async () => {
    m = await startMobile([], { appDir: folder(APK, describeApk(APK)) });
    none = await startMobile([], { appDir: folder(null, undefined) });
  });
  afterAll(() => {
    m.stop();
    none.stop();
  });

  test("GET /m/app and /m/app/apk: the build, then the file with its length", async () => {
    const meta = await fetch(`http://${m.base}/m/app`, { headers: m.auth });
    expect([meta.status, await meta.json()]).toEqual([200, describeApk(APK)]);
    const apk = await fetch(`http://${m.base}/m/app/apk`, { headers: m.auth });
    expect([apk.status, apk.headers.get("content-type"), apk.headers.get("content-length")]).toEqual([200, "application/vnd.android.package-archive", String(APK.length)]);
    const body = new Uint8Array(await apk.arrayBuffer());
    expect(createHash("sha256").update(body).digest("hex")).toBe(describeApk(APK).sha256);
    expect(m.log.at(-1)).toMatch(/app download 0\.4\.0 \(5\)$/);
  });

  test("404 with the bridge's error body when there is no build; the token is required", async () => {
    for (const path of ["/m/app", "/m/app/apk"]) {
      const r = await fetch(`http://${none.base}${path}`, { headers: none.auth });
      expect([r.status, await r.json()]).toEqual([404, { ok: false, reason: expect.any(String) }]);
      expect((await fetch(`http://${m.base}${path}`)).status).toBe(401);
    }
  });
});

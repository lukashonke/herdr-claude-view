import { describe, expect, it } from "vitest";

import { announces, CHECK_INTERVAL_MS, classifyCheck, demoBuild, downloadReason, parseAppBuild, shouldCheck, sizeText, updateStep, wantsAttention, type AppBuild, type UpdateState } from "./model";

const build = (versionCode = 5, sha = "a"): AppBuild => ({ version: `0.4.${versionCode - 4}`, versionCode, bytes: 1000, sha256: sha.repeat(64), md5: "b".repeat(32) });
const json = (b: AppBuild) => JSON.stringify(b);

describe("shouldCheck", () => {
  it("checks the first time, then at most once an hour unless asked", () => {
    expect(shouldCheck(undefined, 0, "foreground")).toBe(true);
    expect(shouldCheck(0, CHECK_INTERVAL_MS - 1, "foreground")).toBe(false);
    expect(shouldCheck(0, CHECK_INTERVAL_MS - 1, "connect")).toBe(false);
    expect(shouldCheck(0, CHECK_INTERVAL_MS, "connect")).toBe(true);
    expect(shouldCheck(0, 1, "manual")).toBe(true);
  });
});

describe("parseAppBuild", () => {
  it("accepts the sidecar's fields and normalizes the hashes to lowercase", () => {
    const b = parseAppBuild({ version: " 0.4.1 ", versionCode: 5, bytes: 10, sha256: "A".repeat(64), md5: "F".repeat(32), builtAt: "x" });
    expect(b).toEqual({ version: "0.4.1", versionCode: 5, bytes: 10, sha256: "a".repeat(64), md5: "f".repeat(32) });
  });

  it("refuses wrong shapes", () => {
    const ok = build();
    for (const bad of [null, "x", { ...ok, versionCode: 4.5 }, { ...ok, versionCode: "5" }, { ...ok, bytes: 0 }, { ...ok, sha256: "zz" }, { ...ok, md5: "a".repeat(31) }, { ...ok, version: "" }])
      expect(parseAppBuild(bad)).toBeNull();
  });
});

describe("classifyCheck", () => {
  it("reads a build, no build, and an older bridge without the endpoint", () => {
    expect(classifyCheck(200, json(build()))).toEqual({ kind: "build", build: build() });
    expect(classifyCheck(404, JSON.stringify({ ok: false, reason: "no build" }))).toEqual({ kind: "none" });
    expect(classifyCheck(404, "not found")).toEqual({ kind: "unsupported" });
    expect(classifyCheck(200, "<!doctype html><html></html>")).toEqual({ kind: "unsupported" });
  });

  it("throws on answers that mean try again later", () => {
    expect(() => classifyCheck(401, "{}")).toThrow(/token/);
    expect(() => classifyCheck(503, "")).toThrow(/503/);
  });
});

describe("updateStep", () => {
  const checked = (s: UpdateState, result: Parameters<typeof updateStep>[1] & { type: "checked" }) => updateStep(s, result);
  const found = (b: AppBuild, installedCode = 4) => ({ type: "checked" as const, result: { kind: "build" as const, build: b }, installedCode, now: 7 });

  it("first check shows checking, then the verdict", () => {
    let s: UpdateState = { phase: "idle" };
    s = updateStep(s, { type: "checkStarted", manual: false });
    expect(s.phase).toBe("checking");
    expect(checked(s, found(build(4))).phase).toBe("current");
    expect(checked(s, found(build(3))).phase).toBe("current");
    expect(checked(s, found(build(5)))).toEqual({ phase: "available", build: build(5) });
    expect(checked(s, { type: "checked", result: { kind: "none" }, installedCode: 4, now: 7 })).toEqual({ phase: "none", checkedAt: 7 });
    expect(checked(s, { type: "checked", result: { kind: "unsupported" }, installedCode: 4, now: 7 })).toEqual({ phase: "unsupported" });
  });

  it("a background check stays out of sight; a tap shows it", () => {
    const current: UpdateState = { phase: "current", checkedAt: 1 };
    expect(updateStep(current, { type: "checkStarted", manual: false })).toBe(current);
    expect(updateStep(current, { type: "checkStarted", manual: true }).phase).toBe("checking");
    const unsupported: UpdateState = { phase: "unsupported" };
    expect(updateStep(unsupported, { type: "checkStarted", manual: false })).toBe(unsupported);
    // a failed background check over a verdict says nothing
    expect(updateStep(current, { type: "checkFailed", reason: "offline" })).toBe(current);
    expect(updateStep({ phase: "checking" }, { type: "checkFailed", reason: "offline" })).toEqual({ phase: "checkFailed", reason: "offline" });
  });

  it("a check never disturbs a download, a file in hand or the installer", () => {
    const busy: UpdateState[] = [
      { phase: "downloading", build: build(), received: 1, total: 1000 },
      { phase: "verifying", build: build() },
      { phase: "ready", build: build() },
      { phase: "permission", build: build() },
      { phase: "installing", build: build() },
    ];
    for (const s of busy) {
      expect(updateStep(s, { type: "checkStarted", manual: true })).toBe(s);
      expect(updateStep(s, found(build(6)))).toBe(s);
    }
  });

  it("keeps a failure about the same build visible; a different build replaces it", () => {
    const failed: UpdateState = { phase: "downloadFailed", build: build(), reason: "offline" };
    expect(updateStep(failed, found(build()))).toBe(failed);
    expect(updateStep(failed, found(build(6)))).toEqual({ phase: "available", build: build(6) });
    expect(updateStep({ phase: "mismatch", build: build() }, found(build(5, "c")))).toEqual({ phase: "available", build: build(5, "c") });
  });

  it("walks download, verify, permission, installer and back", () => {
    let s: UpdateState = { phase: "available", build: build() };
    s = updateStep(s, { type: "downloadStarted" });
    expect(s).toEqual({ phase: "downloading", build: build(), received: 0, total: 1000 });
    s = updateStep(s, { type: "progress", received: 400, total: 0 });
    expect(s).toMatchObject({ received: 400, total: 1000 });
    s = updateStep(s, { type: "downloaded" });
    expect(s.phase).toBe("verifying");
    expect(updateStep(s, { type: "verified", ok: false })).toEqual({ phase: "mismatch", build: build() });
    s = updateStep(s, { type: "verified", ok: true });
    expect(s.phase).toBe("ready");
    s = updateStep(s, { type: "needsPermission" });
    expect(s.phase).toBe("permission");
    s = updateStep(s, { type: "installStarted" });
    expect(s.phase).toBe("installing");
    s = updateStep(s, { type: "installerClosed" });
    expect(s).toEqual({ phase: "ready", build: build() });
  });

  it("cancel and failure return to an offer that can be retried", () => {
    const d: UpdateState = { phase: "downloading", build: build(), received: 5, total: 1000 };
    expect(updateStep(d, { type: "cancelled" })).toEqual({ phase: "available", build: build() });
    expect(updateStep(d, { type: "downloadFailed", reason: "x" })).toEqual({ phase: "downloadFailed", build: build(), reason: "x" });
    expect(updateStep({ phase: "downloadFailed", build: build(), reason: "x" }, { type: "downloadStarted" }).phase).toBe("downloading");
    expect(updateStep({ phase: "mismatch", build: build() }, { type: "downloadStarted" }).phase).toBe("downloading");
  });

  it("reset forgets the last computer", () => {
    expect(updateStep({ phase: "ready", build: build() }, { type: "reset" })).toEqual({ phase: "idle" });
  });
});

describe("announces", () => {
  it("speaks phase changes, not progress, not the first state, not a vanishing row", () => {
    expect(announces(null, "available")).toBe(false);
    expect(announces("available", "downloading")).toBe(true);
    expect(announces("downloading", "downloading")).toBe(false);
    expect(announces("downloading", "verifying")).toBe(true);
    expect(announces("downloading", "downloadFailed")).toBe(true);
    expect(announces("verifying", "ready")).toBe(true);
    expect(announces("current", "idle")).toBe(false);
    expect(announces("checking", "unsupported")).toBe(false);
  });
});

describe("downloadReason", () => {
  const native = (cause: string) => `Call to function 'FileSystemDownloadTask.start' has been rejected.\n→ Caused by: Unable to download a file: ${cause}`;
  it("names the cause instead of the native wrapper", () => {
    expect(downloadReason(native("Failed to connect to /127.0.0.1:7843"))).toBe("Lost the connection to the computer.");
    expect(downloadReason(native("timeout"))).toBe("Lost the connection to the computer.");
    expect(downloadReason(native("HTTP 404"))).toBe("The computer no longer offers this build.");
    expect(downloadReason(native("HTTP 401"))).toBe("The computer refused the app's token.");
    expect(downloadReason(native("HTTP 500"))).toBe("The computer answered HTTP 500.");
    expect(downloadReason(native("write failed: ENOSPC (No space left on device)"))).toBe("The phone is out of storage.");
    expect(downloadReason("Call to function 'FileSystemDownloadTask.start' has been rejected.")).toBe("The download stopped before it finished.");
  });
});

describe("helpers", () => {
  it("the dot shows only while a newer build waits", () => {
    expect(wantsAttention({ phase: "available", build: build() })).toBe(true);
    expect(wantsAttention({ phase: "mismatch", build: build() })).toBe(true);
    expect(wantsAttention({ phase: "current", checkedAt: 0 })).toBe(false);
    expect(wantsAttention({ phase: "unsupported" })).toBe(false);
  });

  it("sizes and the demo build", () => {
    expect(sizeText(48_213_504)).toBe("48.2 MB");
    expect(sizeText(820_400)).toBe("820 kB");
    expect(demoBuild("0.4.0", 4)).toMatchObject({ version: "0.4.1", versionCode: 5 });
    expect(demoBuild("dev", 0)).toMatchObject({ version: "0.0.1", versionCode: 1 });
  });
});

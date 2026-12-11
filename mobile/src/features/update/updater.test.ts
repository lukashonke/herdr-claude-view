import { describe, expect, it } from "vitest";

import { CHECK_INTERVAL_MS, type AppBuild, type CheckResult, type UpdateState } from "./model";
import { Updater, type DownloadedFile, type Installer, type UpdateSource } from "./updater";

const BUILD: AppBuild = { version: "0.4.1", versionCode: 5, bytes: 100, sha256: "a".repeat(64), md5: "b".repeat(32) };

class FakeFile implements DownloadedFile {
  deleted = false;
  constructor(
    private readonly bytes: number,
    private readonly hash: string,
  ) {}
  size() {
    return this.deleted ? 0 : this.bytes;
  }
  async sha256() {
    return this.hash;
  }
  delete() {
    this.deleted = true;
  }
}

function harness(opts: { result?: CheckResult | (() => CheckResult); file?: () => FakeFile; allowed?: boolean } = {}) {
  let now = 0;
  const states: UpdateState[] = [];
  const files: FakeFile[] = [];
  let checks = 0;
  let pending: { resolve: (f: DownloadedFile) => void; reject: (e: unknown) => void; progress: (r: number, t: number) => void } | null = null;
  const source: UpdateSource = {
    async check() {
      checks++;
      return typeof opts.result === "function" ? opts.result() : (opts.result ?? { kind: "build", build: BUILD });
    },
    download(_build, onProgress, signal) {
      return new Promise((resolve, reject) => {
        pending = { resolve, reject, progress: onProgress };
        signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    },
  };
  const installer: Installer & { allowed: boolean; installs: number; settingsOpened: number } = {
    allowed: opts.allowed ?? true,
    installs: 0,
    settingsOpened: 0,
    async canInstall() {
      return installer.allowed;
    },
    async openSettings() {
      installer.settingsOpened++;
    },
    async install() {
      installer.installs++;
    },
  };
  const u = new Updater({ source, installer, installedCode: 4, now: () => now, onState: (s) => states.push(s) });
  const finish = () => {
    const f = opts.file ? opts.file() : new FakeFile(BUILD.bytes, BUILD.sha256);
    files.push(f);
    pending!.resolve(f);
  };
  return {
    u,
    states,
    files,
    installer,
    get checks() {
      return checks;
    },
    advance: (ms: number) => void (now += ms),
    progress: (r: number) => pending!.progress(r, BUILD.bytes),
    finish,
    fail: (msg: string) => pending!.reject(new Error(msg)),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Updater", () => {
  it("checks on connect, then not again within the hour unless asked", async () => {
    const h = harness();
    await h.u.check("connect");
    expect(h.u.state).toEqual({ phase: "available", build: BUILD });
    await h.u.check("foreground");
    expect(h.checks).toBe(1);
    h.advance(CHECK_INTERVAL_MS);
    await h.u.check("foreground");
    expect(h.checks).toBe(2);
    await h.u.check("manual");
    expect(h.checks).toBe(3);
  });

  it("downloads with progress, verifies, and opens the installer", async () => {
    const h = harness();
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.progress(40);
    expect(h.u.state).toMatchObject({ phase: "downloading", received: 40, total: 100 });
    h.finish();
    await done;
    expect(h.installer.installs).toBe(1);
    // The installer closed without replacing the app: the file stays, ready for another try.
    expect(h.u.state).toEqual({ phase: "ready", build: BUILD });
    expect(h.files[0]!.deleted).toBe(false);
    expect(h.states.map((s) => s.phase)).toEqual(["checking", "available", "downloading", "downloading", "verifying", "ready", "installing", "ready"]);
  });

  it("deletes a download whose hash or size doesn't match and says so", async () => {
    for (const bad of [() => new FakeFile(BUILD.bytes, "f".repeat(64)), () => new FakeFile(99, BUILD.sha256)]) {
      const h = harness({ file: bad });
      await h.u.check("connect");
      const done = h.u.download();
      await flush();
      h.finish();
      await done;
      expect(h.u.state).toEqual({ phase: "mismatch", build: BUILD });
      expect(h.files[0]!.deleted).toBe(true);
      expect(h.installer.installs).toBe(0);
    }
  });

  it("downloads the build the computer holds now, not the one offered earlier", async () => {
    const NEWER: AppBuild = { ...BUILD, version: "0.4.2", versionCode: 6, sha256: "c".repeat(64) };
    let offer = BUILD;
    const h = harness({ result: () => ({ kind: "build", build: offer }), file: () => new FakeFile(NEWER.bytes, NEWER.sha256) });
    await h.u.check("connect");
    offer = NEWER; // the computer got a new build after the phone saw the old offer
    const done = h.u.download();
    await flush();
    expect(h.u.state).toMatchObject({ phase: "downloading", build: NEWER });
    h.finish();
    await done;
    expect(h.installer.installs).toBe(1);
  });

  it("a failed download can be retried", async () => {
    const h = harness();
    await h.u.check("connect");
    let done = h.u.download();
    await flush();
    h.fail("Connection reset");
    await done;
    expect(h.u.state).toEqual({ phase: "downloadFailed", build: BUILD, reason: "Connection reset" });
    done = h.u.download();
    await flush();
    h.finish();
    await done;
    expect(h.u.state.phase).toBe("ready");
  });

  it("cancel returns to the offer", async () => {
    const h = harness();
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.progress(10);
    h.u.cancel();
    await done;
    expect(h.u.state).toEqual({ phase: "available", build: BUILD });
  });

  it("asks for the install permission once, then installs when the person comes back allowed", async () => {
    const h = harness({ allowed: false });
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.finish();
    await done;
    expect(h.u.state).toEqual({ phase: "permission", build: BUILD });
    expect(h.installer.installs).toBe(0);

    // Came back without allowing: still asking.
    await h.u.allowInstalls();
    expect(h.installer.settingsOpened).toBe(1);
    expect(h.u.state.phase).toBe("permission");

    h.installer.allowed = true;
    await h.u.allowInstalls();
    expect(h.installer.installs).toBe(1);
    expect(h.u.state.phase).toBe("ready");
  });

  it("a double tap on Install opens Android's installer once", async () => {
    const h = harness();
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.finish();
    await done; // the first install ran and the installer closed: ready again
    expect(h.installer.installs).toBe(1);
    await Promise.all([h.u.install(), h.u.install()]);
    expect(h.installer.installs).toBe(2);
    expect(h.u.state.phase).toBe("ready");
    // Once it has closed, Install works again.
    await h.u.install();
    expect(h.installer.installs).toBe(3);
  });

  it("a double tap on Open Android settings opens them once", async () => {
    const h = harness({ allowed: false });
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.finish();
    await done;
    await Promise.all([h.u.allowInstalls(), h.u.allowInstalls()]);
    expect(h.installer.settingsOpened).toBe(1);
  });

  it("says nothing when the computer has no update endpoint", async () => {
    const h = harness({ result: { kind: "unsupported" } });
    await h.u.check("connect");
    expect(h.u.state).toEqual({ phase: "unsupported" });
    h.advance(CHECK_INTERVAL_MS);
    await h.u.check("foreground");
    expect(h.states.map((s) => s.phase)).toEqual(["checking", "unsupported"]);
  });

  it("stop abandons a download and goes quiet", async () => {
    const h = harness();
    await h.u.check("connect");
    const done = h.u.download();
    await flush();
    h.u.stop();
    await done;
    await flush();
    expect(h.states.at(-1)!.phase).toBe("downloading");
  });
});

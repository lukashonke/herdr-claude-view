// In-app update, the pure part: what the bridge's /m/app answer means, when to ask again, and
// the states the Settings row shows. No React Native imports, so vitest runs it in Node.

import type { AppBuild } from "@/client/protocol";

export type { AppBuild };

/** What a check found. `unsupported`: the computer's bridge predates /m/app; say nothing. */
export type CheckResult = { kind: "build"; build: AppBuild } | { kind: "none" } | { kind: "unsupported" };

/** Foreground and connect checks run at most this often per computer; a tap on Check always runs. */
export const CHECK_INTERVAL_MS = 60 * 60 * 1000;

export type CheckReason = "connect" | "foreground" | "manual";

export function shouldCheck(lastCheckAt: number | undefined, now: number, reason: CheckReason): boolean {
  if (reason === "manual" || lastCheckAt === undefined) return true;
  return now - lastCheckAt >= CHECK_INTERVAL_MS;
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;

/** A valid build description, or null for anything else (HTML, an error body, a wrong shape). */
export function parseAppBuild(json: unknown): AppBuild | null {
  if (!json || typeof json !== "object") return null;
  const o = json as Record<string, unknown>;
  const { version, versionCode, bytes, sha256, md5 } = o;
  if (typeof version !== "string" || !version.trim()) return null;
  if (typeof versionCode !== "number" || !Number.isSafeInteger(versionCode) || versionCode < 1) return null;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 1) return null;
  if (typeof sha256 !== "string" || !HEX64.test(sha256.toLowerCase())) return null;
  if (typeof md5 !== "string" || !HEX32.test(md5.toLowerCase())) return null;
  return { version: version.trim(), versionCode, bytes, sha256: sha256.toLowerCase(), md5: md5.toLowerCase() };
}

/**
 * Read the answer to `GET /m/app`. 200 with a build: that build. 404 with the bridge's JSON error
 * (`{ ok: false, reason }`): the bridge knows the route but has no build. Anything else (a plain
 * 404 from an older bridge, the desktop page, a 200 that isn't a build) means the bridge has no
 * update endpoint. Errors that mean "try later" (auth, 5xx) throw.
 */
export function classifyCheck(status: number, body: string): CheckResult {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = undefined;
  }
  if (status === 200) {
    const build = parseAppBuild(json);
    return build ? { kind: "build", build } : { kind: "unsupported" };
  }
  if (status === 404) {
    const isBridgeError = !!json && typeof json === "object" && (json as { ok?: unknown }).ok === false;
    return isBridgeError ? { kind: "none" } : { kind: "unsupported" };
  }
  if (status === 401 || status === 403) throw new Error("The computer refused the app's token");
  throw new Error(`The computer answered HTTP ${status}`);
}

// ------------------------------------------------------------------ states

export type UpdateState =
  /** Not checked yet, or the bridge has no update endpoint: show nothing. */
  | { phase: "idle" }
  | { phase: "unsupported" }
  | { phase: "checking" }
  | { phase: "checkFailed"; reason: string }
  /** The computer has no build to offer. */
  | { phase: "none"; checkedAt: number }
  /** The installed app is as new as the computer's build (or newer). */
  | { phase: "current"; checkedAt: number }
  | { phase: "available"; build: AppBuild }
  | { phase: "downloading"; build: AppBuild; received: number; total: number }
  | { phase: "verifying"; build: AppBuild }
  | { phase: "downloadFailed"; build: AppBuild; reason: string }
  /** The file didn't match the size or hash the computer announced; it has been deleted. */
  | { phase: "mismatch"; build: AppBuild }
  /** Verified on disk. Waiting for Android's one-time "allow installs from this app". */
  | { phase: "permission"; build: AppBuild }
  /** Android's installer is open. If it closes without installing, back to `ready`. */
  | { phase: "installing"; build: AppBuild }
  /** Verified on disk; a tap hands it to the installer. */
  | { phase: "ready"; build: AppBuild };

export type UpdateEvent =
  /** `manual`: the person tapped Check, so show that it is checking even over a known verdict. */
  | { type: "checkStarted"; manual: boolean }
  | { type: "checked"; result: CheckResult; installedCode: number; now: number }
  | { type: "checkFailed"; reason: string }
  | { type: "downloadStarted" }
  | { type: "progress"; received: number; total: number }
  | { type: "downloaded" }
  | { type: "downloadFailed"; reason: string }
  | { type: "cancelled" }
  | { type: "verified"; ok: boolean }
  | { type: "needsPermission" }
  | { type: "installStarted" }
  | { type: "installerClosed" }
  /** A different computer (or the demo) became active: forget everything about the last one. */
  | { type: "reset" };

/** States that hold a download or a file: a background check must not throw them away. */
const BUSY = new Set<UpdateState["phase"]>(["downloading", "verifying", "permission", "installing", "ready"]);

export function updateStep(s: UpdateState, e: UpdateEvent): UpdateState {
  switch (e.type) {
    case "reset":
      return { phase: "idle" };
    case "checkStarted":
      // A background check keeps what the person sees; only a first check or a tap shows it.
      if (hasBuild(s)) return s;
      if (!e.manual && s.phase !== "idle" && s.phase !== "checkFailed") return s;
      return { phase: "checking" };
    case "checkFailed":
      return s.phase === "checking" ? { phase: "checkFailed", reason: e.reason } : s;
    case "checked": {
      const r = e.result;
      if (BUSY.has(s.phase)) {
        // Only a build that replaced the one in hand (or vanished) changes anything, and only
        // once the person is no longer in the middle of it.
        return s;
      }
      if (r.kind === "unsupported") return s.phase === "unsupported" ? s : { phase: "unsupported" };
      if (r.kind === "none") return { phase: "none", checkedAt: e.now };
      if (r.build.versionCode <= e.installedCode) return { phase: "current", checkedAt: e.now };
      // Same build as before: nothing changes, and a failure or mismatch stays visible so the
      // person knows what happened.
      if ((s.phase === "available" || s.phase === "downloadFailed" || s.phase === "mismatch") && sameBuild(s.build, r.build)) return s;
      return { phase: "available", build: r.build };
    }
    case "downloadStarted":
      return hasBuild(s) && !BUSY.has(s.phase) ? { phase: "downloading", build: s.build, received: 0, total: s.build.bytes } : s;
    case "progress":
      return s.phase === "downloading" ? { ...s, received: e.received, total: e.total > 0 ? e.total : s.build.bytes } : s;
    case "downloaded":
      return s.phase === "downloading" ? { phase: "verifying", build: s.build } : s;
    case "downloadFailed":
      return s.phase === "downloading" || s.phase === "verifying" ? { phase: "downloadFailed", build: s.build, reason: e.reason } : s;
    case "cancelled":
      return s.phase === "downloading" || s.phase === "verifying" ? { phase: "available", build: s.build } : s;
    case "verified":
      if (s.phase !== "verifying") return s;
      return e.ok ? { phase: "ready", build: s.build } : { phase: "mismatch", build: s.build };
    case "needsPermission":
      return s.phase === "ready" || s.phase === "installing" ? { phase: "permission", build: s.build } : s;
    case "installStarted":
      return s.phase === "ready" || s.phase === "permission" ? { phase: "installing", build: s.build } : s;
    case "installerClosed":
      return s.phase === "installing" ? { phase: "ready", build: s.build } : s;
  }
}

function hasBuild(s: UpdateState): s is Extract<UpdateState, { build: AppBuild }> {
  return "build" in s;
}

export function sameBuild(a: AppBuild, b: AppBuild): boolean {
  return a.versionCode === b.versionCode && a.sha256 === b.sha256;
}

/** Whether the Settings entry wears the dot: a newer build is waiting for the person. */
export function wantsAttention(s: UpdateState): boolean {
  return hasBuild(s);
}

/** Whether the row should say its new state aloud. Only a change of phase while the row is on
 *  screen: not the first state it shows (opening Settings), not each step of a download's
 *  progress (that stays readable on focus), and not a row that disappears. */
export function announces(prev: UpdateState["phase"] | null, next: UpdateState["phase"]): boolean {
  return prev !== null && prev !== next && next !== "idle" && next !== "unsupported";
}

/** A failed download's native error, as one sentence for the row. expo-file-system rejects with
 *  "Call to function … has been rejected." and puts the cause ("Unable to download a file: HTTP
 *  404", "…: Failed to connect to …") on a later line. */
export function downloadReason(message: string): string {
  const m = message.toLowerCase();
  const http = /http (\d{3})/.exec(m)?.[1];
  if (http === "401" || http === "403") return "The computer refused the app's token.";
  if (http === "404") return "The computer no longer offers this build.";
  if (http) return `The computer answered HTTP ${http}.`;
  if (/no space|enospc|disk full/.test(m)) return "The phone is out of storage.";
  if (/connect|unknownhost|unreachable|timed? ?out|timeout|network|reset|closed|unexpected end/.test(m))
    return "Lost the connection to the computer.";
  return "The download stopped before it finished.";
}

/** "48.1 MB" / "820 kB". */
export function sizeText(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

/** The next build in the demo: one versionCode up, one patch version up. */
export function demoBuild(installedVersion: string, installedCode: number): AppBuild {
  const parts = installedVersion.split(".").map((p) => Number.parseInt(p, 10));
  const [major = 0, minor = 0, patch = 0] = parts.map((n) => (Number.isFinite(n) ? n : 0));
  return {
    version: `${major}.${minor}.${patch + 1}`,
    versionCode: installedCode + 1,
    bytes: 48_213_504,
    sha256: "d".repeat(64),
    md5: "e".repeat(32),
  };
}

// The phone app's own update: the Android build in mobile/dist (the release build writes the APK
// and a sidecar JSON that describes it). A build is offered only while the APK matches the
// sidecar's size and both hashes; the check is redone only when either file changes.

import { statSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import type { AppBuild } from "./protocol.ts";

export const APK = "herdr-chat.apk";
export const SIDECAR = "herdr-chat.json";
export const defaultAppDir = () => process.env.HERDR_CLAUDE_VIEW_APP_DIR || fileURLToPath(new URL("../mobile/dist", import.meta.url));

const HEX = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`);

/** The sidecar's build description, or null when it isn't one. */
export function parseSidecar(v: unknown): AppBuild | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  const { version, versionCode, bytes, sha256, md5 } = o;
  if (typeof version !== "string" || !version.trim() || version.length > 64) return null;
  if (typeof versionCode !== "number" || !Number.isSafeInteger(versionCode) || versionCode < 1) return null;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 1) return null;
  if (typeof sha256 !== "string" || !HEX(64).test(sha256.toLowerCase())) return null;
  if (typeof md5 !== "string" || !HEX(32).test(md5.toLowerCase())) return null;
  return { version: version.trim(), versionCode, bytes, sha256: sha256.toLowerCase(), md5: md5.toLowerCase() };
}

/** The APK's hashes, read in chunks. */
export async function hashes(path: string): Promise<{ sha256: string; md5: string }> {
  const sha = new Bun.CryptoHasher("sha256");
  const md5 = new Bun.CryptoHasher("md5");
  for await (const chunk of Bun.file(path).stream()) {
    sha.update(chunk);
    md5.update(chunk);
  }
  return { sha256: sha.digest("hex"), md5: md5.digest("hex") };
}

const stamp = (path: string) => {
  try {
    const s = statSync(path);
    return s.isFile() ? `${s.mtimeMs}:${s.size}` : null;
  } catch {
    return null;
  }
};

export type Offer = { build: AppBuild; apk: string } | { build: null; reason: string };

export class AppBuilds {
  readonly apk: string;
  readonly sidecar: string;
  private key = "";
  private value: Promise<Offer> | null = null;

  constructor(dir = defaultAppDir()) {
    this.apk = join(dir, APK);
    this.sidecar = join(dir, SIDECAR);
  }

  /** The build on offer now. Both files are only stat'ed per call; read and hashed when they change. */
  current(): Promise<Offer> {
    const apk = stamp(this.apk);
    const side = stamp(this.sidecar);
    if (!apk || !side) return Promise.resolve({ build: null, reason: "No app build on this computer" });
    const key = `${apk}|${side}`;
    if (key !== this.key || !this.value) {
      this.key = key;
      this.value = this.check(apk);
    }
    return this.value;
  }

  private async check(apkStamp: string): Promise<Offer> {
    const none = (reason: string): Offer => ({ build: null, reason });
    let side: AppBuild | null;
    try {
      side = parseSidecar(JSON.parse(await Bun.file(this.sidecar).text()));
    } catch {
      side = null;
    }
    if (!side) return none("The app build's description is unreadable");
    if (Number(apkStamp.split(":")[1]) !== side.bytes) return none("The app build doesn't match its description");
    const h = await hashes(this.apk).catch(() => null);
    if (!h || h.sha256 !== side.sha256 || h.md5 !== side.md5) return none("The app build doesn't match its description");
    // Replaced while it was being read: the next call checks again.
    if (stamp(this.apk) !== apkStamp) this.key = "";
    return { build: side, apk: this.apk };
  }
}

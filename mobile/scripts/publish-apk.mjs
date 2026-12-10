#!/usr/bin/env node
// Put a built APK where the bridge serves it for the in-app update: <out>/herdr-chat.apk and,
// next to it, <out>/herdr-chat.json ({ version, versionCode, bytes, sha256, md5, builtAt }).
//
// The bridge announces a build only through the JSON, so the order matters: the old JSON goes
// first, the APK lands by rename, and the new JSON is written last (also by rename). A reader
// never sees a JSON that describes a different or half-copied APK.
//
//   node scripts/publish-apk.mjs [--apk <path>] [--out <dir>]
//
// Defaults: the release APK gradle just built, and mobile/dist. The version and versionCode are
// read from the APK itself (aapt2 from the Android SDK), so the JSON can't disagree with the file.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** The newest aapt2 in the Android SDK. */
function aapt2() {
  const sdk = process.env.ANDROID_HOME ?? join(homedir(), "Library/Android/sdk");
  const tools = join(sdk, "build-tools");
  if (!existsSync(tools)) fail(`No Android build-tools in ${sdk}; run \`source env.sh\` first`);
  const versions = readdirSync(tools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const v of versions.reverse()) {
    const bin = join(tools, v, "aapt2");
    if (existsSync(bin)) return bin;
  }
  fail(`No aapt2 under ${tools}`);
}

const apk = resolve(arg("--apk") ?? join(root, "android/app/build/outputs/apk/release/app-release.apk"));
const out = resolve(arg("--out") ?? join(root, "dist"));
if (!existsSync(apk)) fail(`No APK at ${apk}`);

const badging = execFileSync(aapt2(), ["dump", "badging", apk], { encoding: "utf8" }).split("\n")[0] ?? "";
const pkg = /name='([^']+)'/.exec(badging)?.[1];
const versionCode = Number(/versionCode='(\d+)'/.exec(badging)?.[1]);
const version = /versionName='([^']+)'/.exec(badging)?.[1];
if (pkg !== "dev.honke.herdrchat") fail(`${apk} is ${pkg ?? "not an APK"}, not Herdr Chat`);
if (!version || !Number.isSafeInteger(versionCode) || versionCode < 1) fail(`Couldn't read the version of ${apk}`);

const bytes = readFileSync(apk);
const meta = {
  version,
  versionCode,
  bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  md5: createHash("md5").update(bytes).digest("hex"),
  builtAt: statSync(apk).mtime.toISOString(),
};

mkdirSync(out, { recursive: true });
const apkOut = join(out, "herdr-chat.apk");
const jsonOut = join(out, "herdr-chat.json");
rmSync(jsonOut, { force: true });
copyFileSync(apk, `${apkOut}.tmp`);
renameSync(`${apkOut}.tmp`, apkOut);
writeFileSync(`${jsonOut}.tmp`, `${JSON.stringify(meta, null, 2)}\n`);
renameSync(`${jsonOut}.tmp`, jsonOut);

console.log(`APK:  ${apkOut}`);
console.log(`JSON: ${jsonOut} (${version}, versionCode ${versionCode}, ${(meta.bytes / 1e6).toFixed(1)} MB)`);

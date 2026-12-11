// New spaces from the phone: a folder on this computer, picked by walking its folders, becomes a
// Herdr space with one plain shell in it. The Herdr app makes the space (`space.new`, without
// switching what the desktop shows); the shell gets the `hcv.phone` label, so it is in the inbox
// while it runs no agent, and it counts toward the cap on terminals started from the phone.

import { readdir, stat } from "fs/promises";
import { homedir } from "os";
import { dirname, isAbsolute, join, normalize } from "path";
import { PHONE_LABEL } from "./agents.ts";
import { hc, json } from "./hc.ts";
import type { Folders, NewSpaceBody } from "./protocol.ts";
import { run, type AppSpace } from "./sidebar.ts";
import { badRun, isDir, oneAtATime, overCap, typeRun, type Refused, type StartDeps } from "./terminals.ts";

/** A listing shows at most this many folders; the app says when there are more. */
export const MAX_FOLDERS = 500;
export const MAX_PLACES = 8;
const MAX_PATH = 1024;
const MAX_NAME = 60;
const CONTROL = /[\x00-\x1f\x7f]/;

/** An absolute path as the phone may send it, normalized ("/a/b/../c/" is "/a/c"); null for
 *  anything else. */
export function folderPath(p: unknown): string | null {
  if (typeof p !== "string" || !p || p.length > MAX_PATH || CONTROL.test(p) || !isAbsolute(p)) return null;
  const n = normalize(p);
  return n.length > 1 && n.endsWith("/") ? n.slice(0, -1) : n;
}

export type CheckedSpace = { ok: true; body: NewSpaceBody } | { ok: false; reason: string };

/** The request body, checked. */
export function checkSpaceBody(b: unknown): CheckedSpace {
  const o = b as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return { ok: false, reason: "expected { folder, name?, run? }" };
  const folder = folderPath(o.folder);
  if (!folder) return { ok: false, reason: "folder must be an absolute path" };
  const { name, run: line } = o;
  if (name !== undefined && (typeof name !== "string" || name.length > MAX_NAME || CONTROL.test(name)))
    return { ok: false, reason: `name must be one line of at most ${MAX_NAME} characters` };
  const bad = badRun(line);
  if (bad) return { ok: false, reason: bad };
  const named = typeof name === "string" ? name.trim() : "";
  return { ok: true, body: { folder, ...(named ? { name: named } : {}), ...(typeof line === "string" && line.trim() ? { run: line } : {}) } };
}

/** The folders that hold the open spaces' folders, the ones holding the most spaces first: where
 *  the owner keeps projects, so the likeliest places to start the next space from. */
export function placesOf(spaces: readonly AppSpace[], home: string): string[] {
  const held = new Map<string, number>();
  for (const s of spaces) {
    const folder = folderPath(s.folder);
    // A space in the home folder itself says nothing about where projects are kept.
    if (!folder || folder === "/" || folder === home) continue;
    const parent = dirname(folder);
    if (parent !== "/" && parent !== home) held.set(parent, (held.get(parent) ?? 0) + 1);
  }
  return [...held].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_PLACES).map(([p]) => p);
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export type Listed = { ok: true; folders: Folders } | Refused;

/** One folder's subfolders (hidden ones left out), by name. `path` null: the home folder. */
export async function listFolders(path: string | null, spaces: readonly AppSpace[], home = homedir()): Promise<Listed> {
  const at = path === null ? home : folderPath(path);
  if (!at) return { ok: false, status: 400, reason: "path must be an absolute path" };
  let entries;
  try {
    entries = await readdir(at, { withFileTypes: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    return code === "EACCES" || code === "EPERM"
      ? { ok: false, status: 403, reason: "The computer doesn't let that folder be read" }
      : { ok: false, status: 404, reason: "No such folder on the computer" };
  }
  const names: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory() || (e.isSymbolicLink() && (await stat(join(at, e.name)).then((s) => s.isDirectory(), () => false)))) names.push(e.name);
  }
  names.sort(byName.compare);
  const parent = dirname(at);
  const places = placesOf(spaces, home);
  const existing = (await Promise.all(places.map((p) => stat(p).then((s) => s.isDirectory(), () => false)))).flatMap((ok, i) => (ok ? [places[i]!] : []));
  return {
    ok: true,
    folders: { path: at, parent: parent === at ? null : parent, home, folders: names.slice(0, MAX_FOLDERS), ...(names.length > MAX_FOLDERS ? { more: true } : {}), places: existing },
  };
}

export type StartedSpace = { ok: true; space: string; terminal: string } | Refused;

/** Makes the space and returns its id and its shell's address; types `run` afterwards, in the
 *  background. */
export function startSpace(body: NewSpaceBody, deps: StartDeps): Promise<StartedSpace> {
  return oneAtATime(() => start(body, deps));
}

async function start(body: NewSpaceBody, deps: StartDeps): Promise<StartedSpace> {
  const over = await overCap();
  if (over) return over;
  if (!isDir(body.folder)) return { ok: false, status: 404, reason: "No such folder on the computer" };
  // One JSON object: `--name 7` would arrive as a number, a JSON string stays the name it is.
  const made = await run([...deps.herdrApp, "do", "space.new", JSON.stringify({ folder: body.folder, focus: false, ...(body.name ? { name: body.name } : {}) })], { ms: 15_000 });
  const ids = made ? json(made.out) : null;
  if (!made || made.code !== 0 || typeof ids?.space !== "string" || typeof ids?.terminal !== "string") {
    const why = typeof ids?.error === "string" ? ids.error : null;
    return { ok: false, status: 502, reason: why ? `Herdr couldn't make the space: ${why}` : "The Herdr app isn't answering on the computer" };
  }
  // Without the label the shell stays out of the phone's list; the space is there all the same.
  let labelled = false;
  for (let i = 0; i < 3 && !labelled; i++) labelled = (await hc(["label", "--json", "--", ids.terminal, `${PHONE_LABEL}=1`])).code === 0;
  if (!labelled) deps.log(`${new Date().toISOString()} new space: couldn't label ${ids.terminal}`);
  if (body.run) void typeRun(ids.terminal, body.run, deps);
  return { ok: true, space: ids.space, terminal: ids.terminal };
}

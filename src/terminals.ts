// New terminals from the phone: a plain shell in a new tab of a Herdr space. herdr-core starts it
// with the space's and a new tab's labels, and the Herdr app adopts an unknown tab id as a new tab
// in that space, without switching what the desktop shows (the same as ~/.local/bin/hc-tab).
// It has no parent, so it outlives the bridge. The `hcv.phone` label keeps it in the inbox while
// it runs no agent.

import { randomBytes } from "crypto";
import { existsSync, statSync } from "fs";
import { homedir } from "os";
import { PHONE_LABEL } from "./agents.ts";
import { hc, hcOn, json, type HcResult } from "./hc.ts";
import type { NewTerminalBody } from "./protocol.ts";
import { appSpaces, run } from "./sidebar.ts";

export const MAX_RUN = 1000;
/** Live terminals started from the phone at once: each is a desktop tab that outlives the bridge,
 *  so a retry loop in the app or a leaked token can't open tabs without end. */
export const MAX_PHONE_TERMINALS = 10;
const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export type Checked = { ok: true; body: NewTerminalBody } | { ok: false; reason: string };

/** The request body, checked. */
export function checkBody(b: unknown): Checked {
  const o = b as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return { ok: false, reason: "expected { space, run?, name? }" };
  const { space, run, name } = o;
  if (typeof space !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(space)) return { ok: false, reason: "bad space id" };
  const bad = badRun(run);
  if (bad) return { ok: false, reason: bad };
  if (name !== undefined && (typeof name !== "string" || !NAME.test(name))) return { ok: false, reason: "name must be 1-32 of a-z 0-9 - _" };
  return { ok: true, body: { space, ...(typeof run === "string" && run.trim() ? { run } : {}), ...(name ? { name } : {}) } };
}

/** Why a `run` line is refused, or null: absent, or one line without control characters. */
export function badRun(run: unknown): string | null {
  if (run === undefined) return null;
  return typeof run !== "string" || run.length > MAX_RUN || /[\x00-\x1f\x7f]/.test(run) ? `run must be one line of at most ${MAX_RUN} characters` : null;
}

export interface StartDeps {
  /** The Herdr app's CLI. */
  herdrApp: string[];
  log: (line: string) => void;
}

export type Started = { ok: true; terminal: string } | { ok: false; status: number; reason: string };

let starting: Promise<unknown> = Promise.resolve();

/** One start from the phone at a time (a terminal or a space), so two requests can't both pass
 *  the cap. */
export function oneAtATime<T>(start: () => Promise<T>): Promise<T> {
  const next = starting.then(start);
  starting = next.catch(() => {});
  return next;
}

/** Starts the shell and returns its address; names its tab and types `run` afterwards, in the
 *  background. */
export function startTerminal(body: NewTerminalBody, deps: StartDeps): Promise<Started> {
  return oneAtATime(() => start(body, deps));
}

export type Refused = { ok: false; status: number; reason: string };

/** Why no more terminals may be started from the phone right now, or null. Counted by herdr, or
 *  not started at all: a failed or hung count never lets a start through. */
export async function overCap(): Promise<Refused | null> {
  const counted = await hc(["ls", "--json", "--label", `${PHONE_LABEL}=1`]);
  const mine = counted.code === 0 ? json(counted.out)?.terminals : null;
  if (!Array.isArray(mine)) return { ok: false, status: 502, reason: "herdr isn't answering on the computer" };
  const live = mine.filter((t: { state?: string }) => t?.state === "live").length;
  if (live >= MAX_PHONE_TERMINALS)
    return { ok: false, status: 429, reason: `${live} terminals started from the phone are still open; close some on the computer first (at most ${MAX_PHONE_TERMINALS})` };
  return null;
}

async function start(body: NewTerminalBody, deps: StartDeps): Promise<Started> {
  const over = await overCap();
  if (over) return over;
  const ls = await run([...deps.herdrApp, "ls"]);
  const spaces = ls?.code === 0 ? appSpaces(json(ls.out)) : null;
  if (!spaces) return { ok: false, status: 502, reason: "The Herdr app isn't answering on the computer" };
  const space = spaces.find((s) => s.id === body.space);
  if (!space) return { ok: false, status: 404, reason: "No such open space on the computer" };
  // Where the space's terminals are, not the app's own folder for the space: that one follows
  // whichever terminal last moved, so it can point into another project.
  const folder = spaceFolder(await terminalsOf(space.id), space.folder, isDir) ?? homedir();
  const tab = `tb-phone-${randomBytes(8).toString("hex")}`;
  const args = ["run", "--bg", "--json", "--no-parent", "--no-notify", "--cwd", folder];
  for (const label of [`herdr.space=${space.id}`, `herdr.tab=${tab}`, `${PHONE_LABEL}=1`]) args.push("--label", label);
  if (body.name) args.push("--name", body.name);
  const r = await hc(args, 15_000);
  const address = json(r.out)?.address;
  if (r.code !== 0 || typeof address !== "string") return refusal(r);
  if (body.name) void nameTab(tab, body.name, deps);
  if (body.run) void typeRun(address, body.run, deps);
  return { ok: true, terminal: address };
}

/** A space's live terminals with the folder each one works in: its program's (an agent started
 *  with a folder of its own) when herdr knows it, else its shell's. */
async function terminalsOf(space: string): Promise<{ state: string; cwd: string }[]> {
  const ls = await hc(["ls", "--json", "--label", `herdr.space=${space}`]);
  const list: { address?: unknown }[] = ls.code === 0 && Array.isArray(json(ls.out)?.terminals) ? json(ls.out).terminals : [];
  const got = await Promise.all(list.slice(0, 30).map((t) => (typeof t.address === "string" ? hcOn("get", t.address) : null)));
  return got.flatMap((r) => {
    const t = r?.code === 0 ? json(r.out) : null;
    const cwd = t?.foreground?.cwd ?? t?.cwd;
    return t && typeof cwd === "string" ? [{ state: String(t.state), cwd }] : [];
  });
}

/**
 * The folder a new terminal of a space starts in: the one most of the space's live terminals are
 * in (the first of them on a tie), else the app's folder for the space, else null. Only folders
 * that exist count.
 */
export function spaceFolder(terminals: unknown, appFolder: string | null | undefined, exists: (p: string) => boolean): string | null {
  const counts = new Map<string, number>();
  for (const t of Array.isArray(terminals) ? terminals : []) {
    const cwd = t?.state === "live" && typeof t.cwd === "string" ? t.cwd : "";
    if (cwd && exists(cwd)) counts.set(cwd, (counts.get(cwd) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [cwd, n] of counts) if (best === null || n > counts.get(best)!) best = cwd;
  return best ?? (appFolder && exists(appFolder) ? appFolder : null);
}

function refusal(r: HcResult): Started {
  const e = (json(r.err) ?? json(r.out))?.error;
  if (e?.kind === "name_taken") return { ok: false, status: 409, reason: "A terminal with that name is already running" };
  if (e?.kind === "invalid_params") return { ok: false, status: 400, reason: String(e.message ?? "herdr refused the name") };
  return { ok: false, status: 502, reason: e?.message ? `herdr couldn't start it: ${e.message}` : "herdr couldn't start it" };
}

export const isDir = (p: string) => {
  try {
    return existsSync(p) && statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The app adopts the tab a moment after the terminal starts; until then a rename fails. */
async function nameTab(tab: string, name: string, deps: StartDeps) {
  for (let i = 0; i < 20; i++) {
    const r = await run([...deps.herdrApp, "do", "tab.rename", "--id", tab, "--name", name]);
    if (r?.code === 0) return;
    await Bun.sleep(250);
  }
  deps.log(`${new Date().toISOString()} new terminal: couldn't name tab ${tab}`);
}

/**
 * Types the line once the shell shows its prompt. hc send waits for a quiet moment, but a shell
 * that is still loading prints nothing either: typed then, the terminal echoes the line above the
 * prompt as well. So first the screen must show something, then settle.
 */
export async function typeRun(address: string, line: string, deps: StartDeps, poll = 200) {
  for (let i = 0; i < 50; i++) {
    const text = json((await hcOn("read", address)).out)?.text;
    if (typeof text === "string" && text.trim()) break;
    await Bun.sleep(poll);
  }
  await Bun.sleep(poll * 2);
  const r = await hcOn("send", address, [line], 30_000);
  deps.log(`${new Date().toISOString()} write ${address} run: ${r.code === 0 ? "ok" : `failed (${r.code})`}`);
}

// Closing and renaming spaces and tabs from the phone. The Herdr app does both (`space.close`,
// `space.rename`, `tab.close`, `tab.rename`), exactly as its own menus do; the bridge only checks
// that the space or the tab is one the app has open now. Closing ends the terminals inside, so the
// phone asks first: `confirmed` here only skips the desktop's own question.

import { json } from "./hc.ts";
import type { ManageBody } from "./protocol.ts";
import { run } from "./sidebar.ts";
import type { Refused } from "./terminals.ts";

const MAX_NAME = 60;
const CONTROL = /[\x00-\x1f\x7f]/;

export type CheckedManage = { ok: true; body: ManageBody } | { ok: false; reason: string };

export function checkManageBody(b: unknown): CheckedManage {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  if (o.op === "close") return { ok: true, body: { op: "close" } };
  if (o.op !== "rename") return { ok: false, reason: 'expected { op: "close" } or { op: "rename", name }' };
  if (typeof o.name !== "string" || o.name.length > MAX_NAME || CONTROL.test(o.name)) return { ok: false, reason: `name must be one line of at most ${MAX_NAME} characters` };
  return { ok: true, body: { op: "rename", name: o.name.trim() } };
}

interface LsTab {
  id?: unknown;
  terminals?: { terminal?: unknown }[];
}
interface LsSpace {
  id?: unknown;
  machine?: unknown;
  tabs?: LsTab[];
}

/** This machine's spaces in `herdr-app ls`'s output, as far as this file needs them. */
const spacesOf = (ls: unknown): LsSpace[] => {
  const spaces = (ls as { spaces?: unknown } | null)?.spaces;
  return Array.isArray(spaces) ? spaces.filter((s) => s && typeof s.id === "string" && !s.machine) : [];
};

/** The id of the open tab that holds this terminal, or null. */
export function tabOf(ls: unknown, terminal: string): string | null {
  for (const s of spacesOf(ls))
    for (const t of s.tabs ?? []) if (typeof t.id === "string" && t.terminals?.some((x) => x.terminal === terminal)) return t.id;
  return null;
}

export type Managed = { ok: true } | Refused;

const NO_APP: Refused = { ok: false, status: 502, reason: "The Herdr app isn't answering on the computer" };

async function act(herdrApp: string[], what: "space" | "tab", id: string, body: ManageBody): Promise<Managed> {
  // One JSON object: a name like "7" stays a string.
  const args = body.op === "close" ? { id, confirmed: true } : { id, name: body.name };
  const r = await run([...herdrApp, "do", `${what}.${body.op}`, JSON.stringify(args)], { ms: 15_000 });
  if (!r) return NO_APP;
  if (r.code === 0) return { ok: true };
  const why = json(r.out)?.error ?? json(r.err)?.error;
  return { ok: false, status: 502, reason: typeof why === "string" ? `Herdr couldn't do it: ${why}` : `Herdr couldn't ${body.op} the ${what}` };
}

async function listing(herdrApp: string[]): Promise<unknown | null> {
  const ls = await run([...herdrApp, "ls"]);
  return ls?.code === 0 ? json(ls.out) : null;
}

export async function manageSpace(herdrApp: string[], space: string, body: ManageBody): Promise<Managed> {
  const ls = await listing(herdrApp);
  if (!ls) return NO_APP;
  if (!spacesOf(ls).some((s) => s.id === space)) return { ok: false, status: 404, reason: "That space isn't open on the computer any more" };
  return act(herdrApp, "space", space, body);
}

/** The tab is named by a terminal in it: the phone knows terminals, not tabs. */
export async function manageTab(herdrApp: string[], terminal: string, body: ManageBody): Promise<Managed> {
  const ls = await listing(herdrApp);
  if (!ls) return NO_APP;
  const tab = tabOf(ls, terminal);
  if (!tab) return { ok: false, status: 404, reason: "This terminal isn't in a tab on the computer" };
  return act(herdrApp, "tab", tab, body);
}

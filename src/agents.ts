// The phone's inbox: every live terminal that runs a coding agent, kept current by one shared
// `hc events` follower (its first line is a snapshot, then one line per change), so there is no
// polling per phone. Titles and previews come from the session transcript, read incrementally.

import type { Subprocess } from "bun";
import { closeSync, openSync, readSync, statSync } from "fs";
import { basename } from "path";
import { peekLine as agyPeekLine, pickAntigravitySession } from "./antigravity.ts";
import { peekLine as codexPeekLine, pickCodexSession } from "./codex.ts";
import { hcEnv, hcOn, isLocal, json } from "./hc.ts";
import type { AgentState, AgentSummary, BlockKind } from "./protocol.ts";
import { pickSession, type Session, type TerminalInfo } from "./resolve.ts";
import { safely } from "./safe.ts";

const COALESCE = 250; // at most one inbox frame per this many ms
const IDLE_STOP = 60_000; // stop following events this long after the last subscriber leaves
const PREVIEW = 160;

/** A herdr-core terminal as `hc get` and `hc events` give it. Only the fields used here. */
export interface HerdrTerminal {
  address: string;
  state: string;
  cwd: string;
  name?: string | null;
  parent?: string | null;
  turn?: number;
  title?: string;
  cols?: number;
  rows?: number;
  labels?: Record<string, string>;
  status?: { app?: string; state?: string; kind?: string | null; msg?: string } | null;
  status_ms?: number | null;
  created_ms?: number | null;
  foreground?: { pid?: number; cwd?: string; argv?: string[] } | null;
  /** The terminal's own (root) process. */
  pid?: number | null;
}

export const infoOf = (t: HerdrTerminal): TerminalInfo => ({
  address: t.address,
  cwd: t.cwd,
  foregroundCwd: t.foreground?.cwd,
  foregroundPid: t.foreground?.pid,
  where: t.labels?.where,
  status: t.status?.state,
  agent: t.status?.app,
});

/** The label on terminals started from the phone (src/terminals.ts): listed while they live. */
export const PHONE_LABEL = "hcv.phone";

/** The programs whose conversation the chat view can show. */
export const CHAT_PROGRAMS = new Set(["claude-code", "codex", "antigravity"]);

/** How a program's conversation file gives the start of its last message; undefined: Claude Code's own way. */
const PREVIEWS: Record<string, (line: string) => string | null> = { codex: codexPeekLine, antigravity: agyPeekLine };

/** Which conversation a terminal's program writes; null when none can be found (yet). */
export function sessionOf(t: HerdrTerminal, current: Session | null): Session | null {
  if (t.status?.app === "claude-code") return pickSession(t.address, infoOf(t), current);
  if (t.status?.app === "codex") return pickCodexSession(t.address, t.pid ?? t.foreground?.pid ?? undefined, t.foreground?.cwd ?? t.cwd);
  if (t.status?.app === "antigravity") return pickAntigravitySession(t.address, t.pid ?? t.foreground?.pid ?? undefined, t.foreground?.cwd ?? t.cwd);
  return null;
}

const STATES = new Set(["idle", "working", "done", "blocked", "error"]);
const KINDS = new Set(["permission", "question", "auth"]);

/** "Finished or blocked since the person last looked": herdr bumps `turn` each time an agent stops
 *  working, and Herdr sets the `herdr.seen` label to the turn the person has seen. */
export function isUnread(t: HerdrTerminal): boolean {
  if (t.status?.state === "working") return false;
  const seen = Number(t.labels?.["herdr.seen"] ?? 0) || 0;
  return (t.turn ?? 0) > seen;
}

/** "space / tab" from Herdr's `where` label. */
export function whereOf(t: HerdrTerminal): { space: string | null; tab: string | null } {
  const w = t.labels?.where;
  if (!w) return { space: null, tab: null };
  const i = w.indexOf(" / ");
  return i < 0 ? { space: w, tab: null } : { space: w.slice(0, i), tab: w.slice(i + 3) };
}

/** `spaceId`: the app's own answer (`herdr-app ls`) when known, else Herdr's `herdr.space` label. */
export function summarize(t: HerdrTerminal, session: Session | null, peek: Peek | null, spaceId?: string): AgentSummary {
  // A terminal started from the phone, running no agent (yet): a plain shell row.
  const shell = !t.status?.app && !!t.labels?.[PHONE_LABEL];
  const program = shell ? "shell" : (t.status?.app ?? "");
  const { space, tab } = whereOf(t);
  const cwd = t.foreground?.cwd ?? t.cwd ?? null;
  const st = shell ? "idle" : (t.status?.state ?? "");
  const kind = t.status?.kind ?? null;
  return {
    terminal: t.address,
    program,
    // Also before the agent has a conversation (a new one): the chat is empty and takes the first message.
    chat: CHAT_PROGRAMS.has(program),
    // An unnamed tab is only numbered by the desktop: a shell is better known by its folder.
    title: (shell && (t.name || (tab && !/^\d+$/.test(tab) ? tab : "") || (cwd ? basename(cwd) : ""))) || peek?.title || t.labels?.["session.name"] || tab || (cwd ? basename(cwd) : "") || t.name || t.address,
    space,
    spaceId: spaceId ?? t.labels?.["herdr.space"] ?? null,
    tab,
    tabId: t.labels?.["herdr.tab"] ?? null,
    cwd,
    state: (STATES.has(st) ? st : "unknown") as AgentState,
    kind: (kind && KINDS.has(kind) ? kind : null) as BlockKind,
    msg: t.status?.msg || null,
    since: t.status_ms ?? 0,
    parent: t.parent ?? null,
    started: t.created_ms ?? 0,
    unread: isUnread(t),
    pinned: !!t.labels?.["herdr.pinned"],
    preview: peek?.preview ?? null,
  };
}

// ------------------------------------------------------------------ transcript peeks

export interface Peek {
  title: string;
  preview: string | null;
}

interface PeekState extends Peek {
  offset: number; // read up to here (always a line end)
  mtime: number;
  size: number;
  custom: string;
  ai: string;
}

const WINDOW = 1024 * 1024; // first look: only the end of the file. Claude Code repeats its title lines often.
const peeks = new Map<string, PeekState>();

/** The title and the start of the last reply of a transcript, cached by path, size and mtime; a
 *  grown file is read only from where the last read stopped, and never more than WINDOW bytes at
 *  once. Null when the file isn't there or can't be read. */
export function peek(path: string, previewOf?: (line: string) => string | null): Peek | null {
  try {
    return readPeek(path, previewOf);
  } catch {
    peeks.delete(path);
    return null; // gone between the stat and the open, or unreadable
  }
}

function readPeek(path: string, previewOf?: (line: string) => string | null): Peek | null {
  let st;
  try {
    st = statSync(path);
  } catch {
    peeks.delete(path);
    return null;
  }
  let p = peeks.get(path);
  if (p && p.size === st.size && p.mtime === st.mtimeMs) return p;
  // New, rewritten, or far behind: look at the end only. Titles found before are kept.
  if (!p || st.size < p.offset || st.size - p.offset > WINDOW)
    p = { title: "", preview: null, offset: Math.max(0, st.size - WINDOW), mtime: 0, size: 0, custom: p?.custom ?? "", ai: p?.ai ?? "" };
  const fresh = p.offset > 0 && p.size === 0; // started mid-file: the first line is cut
  const buf = Buffer.alloc(st.size - p.offset);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, buf.length, p.offset);
  } finally {
    closeSync(fd);
  }
  const end = buf.lastIndexOf(0x0a);
  if (end >= 0) {
    const lines = buf.subarray(0, end).toString("utf8").split("\n");
    if (fresh) lines.shift();
    for (const line of lines) {
      if (!previewOf) readPeekLine(p, line);
      else {
        const text = previewOf(line);
        if (text) p.preview = plain(text);
      }
    }
    p.offset += end + 1;
  }
  p.size = st.size;
  p.mtime = st.mtimeMs;
  p.title = p.custom || p.ai;
  if (peeks.size > 300) peeks.clear();
  peeks.set(path, p);
  return p;
}

function readPeekLine(p: PeekState, line: string) {
  // Cheap checks first: most lines are tool results and progress.
  if (line.includes('"custom-title"') || line.includes('"ai-title"')) {
    const e = json(line);
    if (e?.type === "custom-title" && typeof e.customTitle === "string") p.custom = e.customTitle;
    if (e?.type === "ai-title" && typeof e.aiTitle === "string") p.ai = e.aiTitle;
  } else if (line.includes('"type":"assistant"') && line.includes('"text"')) {
    const e = json(line);
    if (e?.type !== "assistant" || e.isSidechain || e.isApiErrorMessage || !Array.isArray(e.message?.content)) return;
    const text = e.message.content
      .filter((b: any) => b?.type === "text" && typeof b.text === "string")
      .map((b: any) => b.text)
      .join(" ")
      .trim();
    if (text && text !== "(no content)") p.preview = plain(text);
  }
}

/** Markdown to one plain line, at most PREVIEW characters. */
export function plain(md: string): string {
  const s = md
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|`|~~)/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > PREVIEW ? `${s.slice(0, PREVIEW - 1).trimEnd()}…` : s;
}

// ------------------------------------------------------------------ the follower

type Listener = (agents: AgentSummary[]) => void;
type Change = (address: string) => void;

export class Inbox {
  private terminals = new Map<string, HerdrTerminal>();
  private sessions = new Map<string, Session | null>();
  private spaceIds = new Map<string, string>();
  private listeners = new Set<Listener>();
  private changes = new Set<Change>();
  private proc: Subprocess<"ignore", "pipe", "ignore"> | null = null;
  private loaded = false;
  private waiting: (() => void)[] = [];
  private backoff = 1000;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmit = 0;
  private lastJson = "";
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  /** Live inbox frames until the returned function is called. The first comes once the snapshot is in. */
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    this.start();
    this.ready().then(safely("inbox", () => this.listeners.has(fn) && fn(this.agents())));
    return () => {
      this.listeners.delete(fn);
      this.idle();
    };
  }

  /** Calls `fn(address)` when anything about a terminal changes (status, turn, labels…). */
  onChange(fn: Change): () => void {
    this.changes.add(fn);
    this.start();
    return () => {
      this.changes.delete(fn);
      this.idle();
    };
  }

  /** Resolves once the first snapshot is in (at once when following already). Following stops
   *  again a while later unless someone subscribes. */
  ready(): Promise<void> {
    this.start();
    this.idle();
    return this.loaded ? Promise.resolve() : new Promise((r) => this.waiting.push(r));
  }

  get isLoaded() {
    return this.loaded;
  }

  terminal(address: string): HerdrTerminal | undefined {
    return this.terminals.get(address);
  }

  /** A live agent terminal by address or name: the followed copy, else asked from hc. */
  async find(id: string): Promise<HerdrTerminal | null> {
    const own = this.terminals.get(id) ?? [...this.terminals.values()].find((t) => t.name === id);
    if (own && this.proc) return own;
    const t = json((await hcOn("get", id)).out) as HerdrTerminal | null;
    return t?.address ? t : null; // callers check that it's live and on this machine
  }

  /** Terminal -> space, from the Herdr app (src/sidebar.ts): a terminal started outside the app has
   *  no `herdr.space` label. A change is sent to phones like any other. */
  setSpaces(map: Map<string, string>) {
    const same = map.size === this.spaceIds.size && [...map].every(([k, v]) => this.spaceIds.get(k) === v);
    if (same) return;
    this.spaceIds = map;
    this.emit();
  }

  agents(): AgentSummary[] {
    const out: AgentSummary[] = [];
    for (const t of this.terminals.values()) {
      if (t.state !== "live" || !(t.status?.app || t.labels?.[PHONE_LABEL]) || !isLocal(t.address)) continue;
      const session = sessionOf(t, this.sessions.get(t.address) ?? null);
      if (session) this.sessions.set(t.address, session);
      else this.sessions.delete(t.address);
      out.push(summarize(t, session, session ? peek(session.path, PREVIEWS[t.status?.app ?? ""]) : null, this.spaceIds.get(t.address)));
    }
    return out;
  }

  private start() {
    if (this.stopTimer) clearTimeout(this.stopTimer), (this.stopTimer = null);
    if (this.proc || this.retryTimer) return;
    const started = Date.now();
    const again = (why: string) => {
      console.error(`hc events ${why}; following again in ${this.backoff / 1000}s`);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.listeners.size || this.changes.size) this.start();
      }, this.backoff);
      this.backoff = Math.min(this.backoff * 2, 30_000);
    };
    let p: Subprocess<"ignore", "pipe", "ignore">;
    try {
      p = Bun.spawn(["hc", "events", "--json"], { stdout: "pipe", stderr: "ignore", stdin: "ignore", env: hcEnv() });
    } catch (err) {
      return again(`didn't start (${err instanceof Error ? err.message : err})`);
    }
    this.proc = p;
    this.read(p).finally(() => {
      if (this.proc !== p) return; // stopped on purpose
      this.proc = null;
      if (Date.now() - started > 60_000) this.backoff = 1000;
      again("ended");
    });
    // Titles and previews change without a herdr event (the transcript grows while working).
    this.refreshTimer ??= setInterval(safely("inbox", () => this.emit()), 5000);
  }

  private idle() {
    if (this.listeners.size || this.changes.size || this.stopTimer) return;
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (this.listeners.size || this.changes.size) return;
      const p = this.proc;
      this.proc = null;
      p?.kill();
      if (this.refreshTimer) clearInterval(this.refreshTimer), (this.refreshTimer = null);
      this.loaded = false;
      this.lastJson = "";
      this.terminals.clear();
    }, IDLE_STOP);
  }

  private async read(p: Subprocess<"ignore", "pipe", "ignore">) {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of p.stdout) {
      rest += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = rest.indexOf("\n")) >= 0) {
        const line = rest.slice(0, nl);
        rest = rest.slice(nl + 1);
        try {
          this.line(json(line));
        } catch (err) {
          console.error("inbox:", err);
        }
      }
    }
  }

  /** One line from `hc events --json`: a snapshot, an event, a heartbeat, or "missed" (fell behind). */
  line(m: any) {
    if (!m) return;
    if (Array.isArray(m.terminals)) return this.snapshot(m.terminals);
    if (Array.isArray(m.params?.terminals)) return this.snapshot(m.params.terminals);
    if (m.method === "missed") {
      this.proc?.kill(); // a fresh follower starts with a fresh snapshot
      return;
    }
    if (m.method !== "event" || typeof m.params?.terminal !== "string") return;
    const { type, terminal: address, data = {} } = m.params;
    const t = this.terminals.get(address);
    switch (type) {
      case "status":
        if (!t) return void this.refetch(address);
        if ((t.status?.app ?? null) !== (data.status?.app ?? null)) void this.refetch(address); // a program started or ended: new foreground
        t.status = data.status ?? null;
        t.status_ms = data.status_ms ?? t.status_ms;
        break;
      case "turn":
        if (t) t.turn = data.turn ?? t.turn;
        break;
      case "labels":
        if (t) t.labels = data.labels ?? {};
        break;
      case "title":
        if (t && typeof data.title === "string") t.title = data.title;
        break;
      case "size":
        if (t) Object.assign(t, { cols: data.cols ?? t.cols, rows: data.rows ?? t.rows });
        break;
      case "finished":
      case "removed":
      case "lost":
        this.terminals.delete(address);
        this.sessions.delete(address);
        break;
      case "keep":
      case "doc":
        return;
      default: // created, restarted and anything new: ask for the whole terminal
        return void this.refetch(address);
    }
    this.changed(address);
  }

  private snapshot(list: HerdrTerminal[]) {
    this.terminals = new Map(list.filter((t) => t?.address && t.state === "live").map((t) => [t.address, t]));
    this.loaded = true;
    for (const r of this.waiting.splice(0)) r();
    for (const a of this.terminals.keys()) this.changed(a);
  }

  /** Never rejects: it is started without waiting for it. */
  private async refetch(address: string) {
    try {
      await this.fetchOne(address);
    } catch (err) {
      console.error(`inbox ${address}:`, err);
    }
  }

  private async fetchOne(address: string) {
    const t = json((await hcOn("get", address)).out) as HerdrTerminal | null;
    if (t?.address && t.state === "live") this.terminals.set(address, t);
    else this.terminals.delete(address);
    this.changed(address);
  }

  private changed(address: string) {
    for (const fn of this.changes) safely("inbox", fn)(address);
    this.emit();
  }

  /** Coalesces bursts: at most one frame per COALESCE ms, and only when something differs. */
  private emit() {
    if (this.emitTimer || !this.loaded) return;
    const wait = Math.max(0, this.lastEmit + COALESCE - Date.now());
    this.emitTimer = setTimeout(safely("inbox", () => {
      this.emitTimer = null;
      this.lastEmit = Date.now();
      if (!this.listeners.size) return;
      const agents = this.agents();
      const s = JSON.stringify(agents);
      if (s === this.lastJson) return;
      this.lastJson = s;
      for (const fn of this.listeners) fn(agents);
    }), wait);
  }
}

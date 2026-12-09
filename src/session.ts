// One terminal's Claude session for the phone: the transcript as display ops, kept in memory while
// someone watches it (shared by every phone that does), paged backwards by turns, and the session's
// meta (title, state, send gate, the blocked dialog as a Prompt).

import { gateOf } from "./input.ts";
import { hcOn, json } from "./hc.ts";
import { infoOf, type Inbox } from "./agents.ts";
import { Transcript, type Op } from "./parse.ts";
import { parsePrompt } from "./prompt.ts";
import type { AgentState, Gate, OpsPage, ServerFrame, SessionMeta } from "./protocol.ts";
import { pickSession, type Session } from "./resolve.ts";
import { Tail } from "./tail.ts";

const TICK = 400; // how often the transcript is checked for new lines
const META_TICK = 2000; // how often the gate and the dialog are read off the screen while watched
const LINGER = 120_000; // keep a session in memory this long after the last watcher, for paging
export const DEFAULT_TURNS = 20;
export const MAX_TURNS = 200;

/** A turn starts where the person (or another agent, or a command) speaks. */
const startsTurn = (o: Op) => o.op === "block" && (o.block.kind === "user" || o.block.kind === "command");

/** The `turns` turns that end right before op `before`, and the cursor for the ones before them. */
export function pageOps(ops: Op[], before: number, turns: number): { ops: Op[]; start: number } {
  let i = before - 1;
  for (let found = 0; i >= 0; i--) if (startsTurn(ops[i]!) && ++found === turns) break;
  const start = Math.max(i, 0);
  return { ops: ops.slice(start, before), start };
}

let generations = 0;

type Send = (frame: ServerFrame) => void;
interface Watcher {
  send: Send;
  turns: number;
}

export class SessionFeed {
  private session: Session | null = null;
  private tail: Tail | null = null;
  private tr = new Transcript();
  private ops: Op[] = [];
  private gen = ++generations;
  private loaded = false; // the transcript has been read at least once (it may not exist yet)
  private unavailable: string | null = null;
  private meta: SessionMeta | null = null;
  private metaJson = "";
  private watchers = new Set<Watcher>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private offChange: (() => void) | null = null;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;
  private metaBusy = false;

  constructor(
    readonly terminal: string,
    private inbox: Inbox,
    private onGone: () => void,
  ) {}

  /** Sends the latest turns, then live changes, until the returned function is called. */
  watch(send: Send, turns = DEFAULT_TURNS): () => void {
    const w: Watcher = { send, turns: Math.min(Math.max(1, turns | 0 || DEFAULT_TURNS), MAX_TURNS) };
    this.watchers.add(w);
    this.wake();
    if (this.unavailable) send({ type: "unavailable", terminal: this.terminal, reason: this.unavailable });
    else if (this.session && this.loaded) this.greet(w);
    if (this.meta) send({ type: "meta", terminal: this.terminal, meta: this.meta });
    return () => {
      this.watchers.delete(w);
      if (!this.watchers.size) this.sleep();
    };
  }

  /** A page of history. `before` is a cursor from an earlier page or `ops` frame; null: the latest turns. */
  async history(before: string | null, turns: number): Promise<OpsPage | { error: string }> {
    if (!this.timers.length) await this.load(); // nobody watches: catch up now
    if (!this.session) return { error: this.unavailable ?? "No Claude session in this terminal" };
    let end = this.ops.length;
    if (before !== null) {
      const m = before.match(/^(\d+)\.(\d+)$/);
      if (!m || Number(m[1]) !== this.gen || Number(m[2]) > this.ops.length) return { error: "The session changed; load it again" };
      end = Number(m[2]);
    }
    const p = pageOps(this.ops, end, Math.min(Math.max(1, turns | 0 || DEFAULT_TURNS), MAX_TURNS));
    this.linger();
    return { ops: p.ops, earlier: this.cursor(p.start) };
  }

  /** Reads the transcript once (for history without a watcher). */
  async load() {
    await this.inbox.ready();
    this.tick();
    this.linger();
  }

  private cursor = (start: number) => (start > 0 ? `${this.gen}.${start}` : null);

  private greet(w: Watcher) {
    const s = this.session!;
    w.send({ type: "session", terminal: this.terminal, sessionId: s.sessionId, cwd: s.cwd, guess: s.guess });
    const p = pageOps(this.ops, this.ops.length, w.turns);
    w.send({ type: "ops", terminal: this.terminal, reset: true, ops: p.ops, earlier: this.cursor(p.start) });
  }

  private wake() {
    if (this.lingerTimer) clearTimeout(this.lingerTimer), (this.lingerTimer = null);
    if (this.timers.length) return;
    const safe = (f: () => unknown) => () => {
      try {
        f();
      } catch (err) {
        console.error(`session ${this.terminal}:`, err);
      }
    };
    this.timers = [setInterval(safe(() => this.tick()), TICK), setInterval(safe(() => this.refreshMeta()), META_TICK)];
    // A herdr event for this terminal (it got blocked, finished…) updates the meta at once.
    this.offChange = this.inbox.onChange((a) => a === this.terminal && this.refreshMeta());
    this.inbox.ready().then(() => {
      this.tick();
      this.refreshMeta();
    });
  }

  private sleep() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.offChange?.();
    this.offChange = null;
    this.linger();
  }

  private linger() {
    if (this.watchers.size) return;
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = setTimeout(() => this.onGone(), LINGER);
  }

  private broadcast(frame: ServerFrame) {
    for (const w of this.watchers) w.send(frame);
  }

  private tick() {
    if (!this.inbox.isLoaded) return;
    const t = this.inbox.terminal(this.terminal);
    if (!t || t.state !== "live" || t.status?.app !== "claude-code") {
      return this.setUnavailable(t?.status?.app ? `No chat view for ${t.status.app}: use the screen` : "Claude isn't running in this terminal");
    }
    const next = pickSession(this.terminal, infoOf(t), this.session);
    if (!next) return this.setUnavailable("No Claude session found for this terminal");
    if (next.path !== this.session?.path) {
      this.session = next;
      this.tail = new Tail(next.path);
      this.restart();
      this.unavailable = null;
    }
    const lines = this.tail!.read();
    if (lines === null) {
      // Not written yet (a new session has no file until its first message) or rewritten: start over.
      if (!this.loaded || this.ops.length) {
        this.tail = new Tail(this.session.path);
        this.restart();
        this.loaded = true;
        for (const w of this.watchers) this.greet(w);
      }
      return;
    }
    if (!lines.length && this.loaded) return;
    const r = this.tr.push(lines);
    if (!this.loaded || r.reset) {
      if (r.reset) this.gen = ++generations;
      this.ops = r.reset ? r.ops : [...this.ops, ...r.ops];
      this.loaded = true;
      for (const w of this.watchers) this.greet(w);
    } else if (r.ops.length) {
      this.ops.push(...r.ops);
      this.broadcast({ type: "ops", terminal: this.terminal, reset: false, ops: r.ops });
    }
    if (this.meta && this.tr.title && this.meta.title !== this.tr.title) this.setMeta({ ...this.meta, title: this.tr.title });
  }

  private restart() {
    this.tr = new Transcript();
    this.ops = [];
    this.gen = ++generations;
    this.loaded = false;
  }

  private setUnavailable(reason: string) {
    if (this.unavailable === reason) return;
    this.unavailable = reason;
    this.session = null;
    this.tail = null;
    this.restart();
    this.loaded = true;
    this.broadcast({ type: "unavailable", terminal: this.terminal, reason });
  }

  private async refreshMeta() {
    if (this.metaBusy) return;
    this.metaBusy = true;
    try {
      const [t, screen] = await Promise.all([
        hcOn("get", this.terminal).then((r) => json(r.out)),
        hcOn("read", this.terminal).then((r) => json(r.out)?.text),
      ]);
      this.setMeta(metaOf(t, screen, this.tr.title || this.inbox.terminal(this.terminal)?.labels?.["session.name"] || ""));
    } finally {
      this.metaBusy = false;
    }
  }

  private setMeta(meta: SessionMeta) {
    const s = JSON.stringify(meta);
    if (s === this.metaJson) return;
    this.metaJson = s;
    this.meta = meta;
    this.broadcast({ type: "meta", terminal: this.terminal, meta });
  }
}

/** Names one blocked state of a terminal: herdr changes status_ms when the status word changes,
 *  and turn each time the agent stops working. Salts the dialog's option ids (src/prompt.ts). */
export const blockedState = (t: any) => `${t?.status_ms ?? ""}:${t?.turn ?? ""}`;

/** The meta from `hc get` and `hc read` taken together. */
export function metaOf(t: any, screen: unknown, title: string): SessionMeta {
  const st = t?.status?.state;
  const state: AgentState = ["idle", "working", "done", "blocked", "error"].includes(st) ? st : "unknown";
  const input: Gate = gateOf(t, typeof screen === "string" ? screen : undefined) ?? { ok: false, reason: "Can't read the terminal's screen" };
  const prompt = state === "blocked" && typeof screen === "string" ? parsePrompt(screen, t.status, blockedState(t)) : null;
  return { title, state, input, prompt };
}

/** Every watched (or recently paged) session, one per terminal. */
export class Sessions {
  private feeds = new Map<string, SessionFeed>();
  constructor(private inbox: Inbox) {}

  get(terminal: string): SessionFeed {
    let f = this.feeds.get(terminal);
    if (!f) {
      f = new SessionFeed(terminal, this.inbox, () => this.feeds.delete(terminal));
      this.feeds.set(terminal, f);
    }
    return f;
  }
}

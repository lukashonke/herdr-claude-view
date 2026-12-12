// One terminal's Claude session for the phone: the transcript as display ops, kept in memory while
// someone watches it (shared by every phone that does), paged backwards by turns, and the session's
// meta (title, state, send gate, the blocked dialog as a Prompt).

import { backgroundOf } from "./footer.ts";
import { withoutSuggestion } from "./ghost.ts";
import { gateOf, plainGate } from "./input.ts";
import { hcOn, json } from "./hc.ts";
import { infoOf, type Inbox } from "./agents.ts";
import { AntigravityTranscript, pickAntigravitySession } from "./antigravity.ts";
import { CodexTranscript, pickCodexSession } from "./codex.ts";
import { Transcript, type Op } from "./parse.ts";
import { readAgyDialog } from "./agyprompt.ts";
import { PictureOps, type Shown } from "./pictures.ts";
import { parsePrompt } from "./prompt.ts";
import type { AgentState, Gate, OpsPage, ServerFrame, SessionMeta } from "./protocol.ts";
import { pickSession, type Session } from "./resolve.ts";
import { safely } from "./safe.ts";
import { Tail } from "./tail.ts";

const TICK = 400; // how often the transcript is checked for new lines
const SLICE = 4 * 1024 * 1024; // bytes of transcript read at once
const SLICE_MS = 40; // reading slices stops after this long in one tick; the next tick goes on
const SUGGESTION_MEMO_MS = 10_000; // how long one look at the box's styles stands for the same text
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

/** For tests: which transcript a terminal shows, and the slice size. */
export interface FeedOptions {
  pick?: typeof pickSession;
  pickCodex?: typeof pickCodexSession;
  pickAntigravity?: typeof pickAntigravitySession;
  slice?: number;
  /** Which picture files are the phone's attachments (see TranscriptOptions). */
  attachmentOf?: (path: string) => string | null;
  /** The pictures agents made, read or named: with it, replies and calls carry them. */
  shown?: Shown;
}

export class SessionFeed {
  private session: Session | null = null;
  private tail: Tail | null = null;
  private tr: Transcript | CodexTranscript | AntigravityTranscript;
  private app = "claude-code"; // the program whose conversation is read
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
    private o: FeedOptions = {},
  ) {
    this.tr = this.transcript();
    this.pictures = o.shown ? new PictureOps(o.shown, () => this.session?.cwd || undefined) : null;
  }

  private pictures: PictureOps | null;

  private transcript = () => 
    this.app === "codex" ? new CodexTranscript() : this.app === "antigravity" ? new AntigravityTranscript() : new Transcript({ attachmentOf: this.o.attachmentOf });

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
    if (!this.timers.length || !this.loaded) await this.load(); // nobody watches, or still reading: catch up now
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

  /** Reads the transcript to its end (for history without a watcher), yielding between slices. */
  async load() {
    await this.inbox.ready();
    for (let i = 0; i < 100_000; i++) {
      this.tick();
      if (this.loaded && !this.tail?.behind) break;
      await Bun.sleep(0);
    }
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
    const what = `session ${this.terminal}`;
    this.timers = [setInterval(safely(what, () => this.tick()), TICK), setInterval(safely(what, () => this.refreshMeta()), META_TICK)];
    // A herdr event for this terminal (it got blocked, finished…) updates the meta at once.
    this.offChange = this.inbox.onChange(safely(what, (a: string) => a === this.terminal && this.refreshMeta()));
    this.inbox.ready().then(
      safely(what, () => {
        this.tick();
        return this.refreshMeta();
      }),
    );
  }

  private sleep() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.offChange?.();
    this.offChange = null;
    this.linger();
  }

  /** Nobody watches it: it only lingers to keep a quick re-watch cheap. */
  get idle() {
    return !this.watchers.size;
  }

  /** Stops it at once (it must be idle). */
  drop() {
    if (this.lingerTimer) clearTimeout(this.lingerTimer), (this.lingerTimer = null);
    this.onGone();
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
    const app = t?.state === "live" ? t.status?.app : undefined;
    if (!t || (app !== "claude-code" && app !== "codex" && app !== "antigravity")) {
      return this.setUnavailable(app ? `No chat view for ${app}: use the screen` : "Claude isn't running in this terminal");
    }
    const root = t.pid ?? t.foreground?.pid ?? undefined;
    const cwd = t.foreground?.cwd ?? t.cwd;
    const found =
      app === "codex"
        ? (this.o.pickCodex ?? pickCodexSession)(this.terminal, root, cwd)
        : app === "antigravity"
          ? (this.o.pickAntigravity ?? pickAntigravitySession)(this.terminal, root, cwd)
          : (this.o.pick ?? pickSession)(this.terminal, infoOf(t), this.app === app ? this.session : null);
    // No conversation yet (a new agent: they all start theirs with the first message): an empty
    // chat, so the first message can be sent from it. The real one takes over once it is found.
    const next = found ?? { path: "", sessionId: "", cwd: cwd ?? "", guess: false };
    if (next.path !== this.session?.path) {
      this.app = app;
      this.session = next;
      this.tail = next.path ? new Tail(next.path) : null;
      this.restart();
      this.unavailable = null;
    }
    // A long transcript (hundreds of MB) is read in slices, a few per tick, so the server keeps
    // answering meanwhile; watchers are greeted once it has been read to its end.
    const started = performance.now();
    do this.step();
    while (this.tail?.behind && performance.now() - started < SLICE_MS);
    if (this.meta && this.tr.title && this.meta.title !== this.tr.title) this.setMeta({ ...this.meta, title: this.tr.title });
  }

  /** Reads one slice of the transcript. */
  private step() {
    if (this.session && !this.session.path && !this.loaded) {
      this.loaded = true; // nothing to read: the empty chat is ready
      for (const w of this.watchers) this.greet(w);
    }
    if (!this.session || !this.tail) return;
    const lines = this.tail.read(this.o.slice ?? SLICE);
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
    if (r.reset) this.pictures?.reset();
    if (this.pictures) r.ops = this.pictures.add(r.ops);
    if (r.reset) this.ops = r.ops;
    else for (const op of r.ops) this.ops.push(op);
    if (!this.loaded) {
      if (this.tail.behind) return; // more to read before anyone sees it
      this.loaded = true;
      for (const w of this.watchers) this.greet(w);
    } else if (r.reset) {
      this.gen = ++generations;
      for (const w of this.watchers) this.greet(w);
    } else if (r.ops.length || r.again.length) {
      this.broadcast({ type: "ops", terminal: this.terminal, reset: false, ops: [...r.again, ...r.ops] });
    }
  }

  private restart() {
    this.tr = this.transcript();
    this.pictures?.reset();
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

  /** A key was just pressed in the terminal: read the gate and the dialog again now and once
   *  more shortly after (the screen redraws within a moment), not at the next tick. */
  pokeMeta() {
    for (const ms of [250, 1000]) setTimeout(() => void this.refreshMeta().catch(() => {}), ms);
  }

  private async refreshMeta() {
    if (this.metaBusy) return;
    this.metaBusy = true;
    try {
      const [t, screen] = await Promise.all([
        hcOn("get", this.terminal).then((r) => json(r.out)),
        hcOn("read", this.terminal).then((r) => {
          const text = json(r.out)?.text;
          // Claude Code's grey suggestion is its own; another program's screen is taken as it reads.
          return this.inbox.terminal(this.terminal)?.status?.app === "claude-code" ? withoutSuggestion(this.terminal, text, SUGGESTION_MEMO_MS) : text;
        }),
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
  // Claude Code: its input box is read off the screen. Any other program: herdr's own guards.
  const claude = !(t?.state === "live" && (t.status?.app === "codex" || t.status?.app === "antigravity"));
  const input: Gate = claude ? (gateOf(t, typeof screen === "string" ? screen : undefined) ?? { ok: false, reason: "Can't read the terminal's screen" }) : plainGate(t);
  const read = claude ? parsePrompt : t.status?.app === "antigravity" ? (s: string, st: any, salt: string) => readAgyDialog(s, st, salt)?.prompt ?? null : null;
  const prompt = read && state === "blocked" && typeof screen === "string" ? read(screen, t.status, blockedState(t)) : null;
  const background = typeof screen === "string" ? backgroundOf(screen) : [];
  return { title, state, input, prompt, ...(background.length ? { background } : {}) };
}

/** Every watched (or recently paged) session, one per terminal. */
/** The feeds the bridge follows at once, all phones together: each one reads a transcript and polls hc. */
export const MAX_FEEDS = 32;

export class Sessions {
  private feeds = new Map<string, SessionFeed>();
  constructor(
    private inbox: Inbox,
    private o: FeedOptions & { max?: number } = {},
  ) {}

  /** The terminal's feed; null when the bridge already follows as many as it may. */
  /** See SessionFeed.pokeMeta; nothing when no phone watches the terminal. */
  poke(terminal: string) {
    this.feeds.get(terminal)?.pokeMeta();
  }

  get(terminal: string): SessionFeed | null {
    let f = this.feeds.get(terminal);
    if (!f) {
      const max = this.o.max ?? MAX_FEEDS;
      if (this.feeds.size >= max) [...this.feeds.values()].find((x) => x.idle)?.drop(); // a lingering one makes room
      if (this.feeds.size >= max) return null;
      f = new SessionFeed(terminal, this.inbox, () => this.feeds.delete(terminal), this.o);
      this.feeds.set(terminal, f);
    }
    return f;
  }
}

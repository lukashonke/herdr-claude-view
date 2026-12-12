// The phone app's API under /m/: HTTP for reads and writes, one WebSocket for the inbox and the
// watched sessions. The contract is src/protocol.ts. Every request needs the pairing token, one of
// the server's own addresses as Host, and no foreign Origin (src/auth.ts); every write is limited
// to $HERDR_CLAUDE_VIEW_WRITE_ALLOW when that is set, and logged.

import type { ServerWebSocket } from "bun";
import { hostname } from "os";
import { AppBuilds } from "./appbuild.ts";
import { Attachments, MAX_ATTACHMENT, MAX_ATTACHMENTS_PER_SEND } from "./attachments.ts";
import { readCapped, readJson } from "./body.ts";
import { hostsFor, readToken, refuseMobile, refuseOrigin, sameToken } from "./auth.ts";
import { Inbox, type HerdrTerminal } from "./agents.ts";
import { hc, hcError, hcOn, isLocal, json, type HcResult } from "./hc.ts";
import { clearDraft, MAX_MESSAGE, sendMessage, sendPictures, sendPlain } from "./input.ts";
import { Shown } from "./pictures.ts";
import { checkManageBody, manageSpace, manageTab } from "./manage.ts";
import { readAgyDialog } from "./agyprompt.ts";
import { answerPlan, checkAnswer, readDialog, type Answer } from "./prompt.ts";
import type { ActionResult, Attachment, ClientFrame, Feature, Health, KeyName, NewSpace, NewTerminal, Screen, ServerFrame } from "./protocol.ts";
import { STATE_DIR, validTerminal } from "./resolve.ts";
import { safely } from "./safe.ts";
import { appSpaces, run, SidebarSource } from "./sidebar.ts";
import { checkSpaceBody, listFolders, startSpace } from "./spaces.ts";
import { checkBody, startTerminal } from "./terminals.ts";
import { blockedState, Sessions } from "./session.ts";

export const PROTOCOL = 1 as const;
export const SERVER = "herdr-claude-view";
export const MACHINE = hostname().replace(/\.local$/, "");
export const FEATURES: Feature[] = ["pictures", "terminals", "app", "spaces", "manage"];
const AUTH_WAIT = 5000;
const MAX_WATCHES = 8;
const ANSWER_AGAIN_MS = 8000; // a step of a dialog that didn't change after an answer: answerable again after this
/** The largest frame a client may send: Bun closes a socket that sends more, before buffering it all.
 *  Use it as the server's websocket maxPayloadLength (it applies to received frames only). */
export const MAX_FRAME = 64 * 1024;
const MAX_PENDING = 16; // sockets not authenticated yet: the oldest is closed for a new one
const MAX_PHONES = 16; // authenticated sockets
/** Close codes. 4001: refused (wrong token, not paired, bad first frame): pairing must change
 *  before a retry helps. 4002: no auth frame in time: retry. 4003: too many connections: retry later. */
export const CLOSE = { denied: 4001, timeout: 4002, busy: 4003 } as const;
const KEYS = new Set<KeyName>(["enter", "esc", "tab", "shift+tab", "up", "down", "left", "right", "space", "backspace", "ctrl+c", "1", "2", "3", "4", "5", "6", "7", "8", "9", "y", "n"]);

export interface MobileSocketData {
  kind: "mobile";
  token: string | null; // the token it authenticated with; null until then
  stops: Map<string, () => void>; // watched terminals
  asked?: Map<string, number>; // the latest watch/unwatch per terminal, while a watch is being checked
  stopInbox?: () => void;
  stopSidebar?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}
type Socket = ServerWebSocket<MobileSocketData>;

export interface MobileOptions {
  stateDir?: string;
  /** Accepted Host header values (see hostsFor). Set later with listenOn() when not known yet. */
  hosts?: Set<string>;
  /** Terminal addresses or names that may be written to, `space:new` for making spaces, and `space:<id>` for the spaces new
   *  terminals may be started in; empty: any agent terminal, any space. */
  writeAllow?: string[];
  /** The Herdr app's CLI (new terminals: its spaces, naming a tab). */
  herdrApp?: string[];
  /** Where the phone app's release build is (default: mobile/dist next to this code, or
   *  $HERDR_CLAUDE_VIEW_APP_DIR). */
  appDir?: string;
  inbox?: Inbox;
  /** The desktop sidebar's arrangement; default: read from the Herdr app on this machine. */
  sidebar?: Pick<SidebarSource, "subscribe">;
  log?: (line: string) => void;
  /** For tests: how long a socket may stay unauthenticated, and how often the token is re-read. */
  authWait?: number;
  rotationCheck?: number;
}

export const parseAllow = (s = process.env.HERDR_CLAUDE_VIEW_WRITE_ALLOW ?? "") =>
  s.split(",").map((x) => x.trim()).filter(Boolean);

const fail = (status: number, reason: string) => Response.json({ ok: false, reason }, { status });

export class Mobile {
  readonly inbox: Inbox;
  private sidebar: Pick<SidebarSource, "subscribe"> & { refresh?: () => Promise<void> };
  private sessions: Sessions;
  readonly attachments: Attachments;
  /** Pictures agents made, read or named in their conversations. */
  readonly shown = new Shown();
  private sweeper: ReturnType<typeof setInterval>;
  private stateDir: string;
  private allow: string[];
  private herdrApp: string[];
  private builds: AppBuilds;
  private log: (line: string) => void;
  private sockets = new Set<Socket>();
  private pending = new Set<Socket>(); // in the order they opened
  private authWait: number;
  private rotationCheck: number;
  private hosts: Set<string>;
  private rotationTimer: ReturnType<typeof setInterval> | null = null;
  /** Per terminal: the dialog screen (its fingerprint) the last answer was pressed on. */
  private answered = new Map<string, { screen: string; at: number }>();
  /** Terminals an answer is being pressed in right now. */
  private answering = new Set<string>();

  constructor(o: MobileOptions = {}) {
    this.stateDir = o.stateDir ?? STATE_DIR;
    this.hosts = o.hosts ?? new Set();
    this.allow = o.writeAllow ?? parseAllow();
    this.herdrApp = o.herdrApp ?? ["herdr-app"];
    this.builds = new AppBuilds(o.appDir);
    this.inbox = o.inbox ?? new Inbox();
    this.sidebar = o.sidebar ?? new SidebarSource(this.inbox);
    this.attachments = new Attachments(this.stateDir);
    this.sessions = new Sessions(this.inbox, { attachmentOf: (path) => this.attachments.idOf(path), shown: this.shown });
    this.attachments.sweep();
    this.sweeper = setInterval(safely("attachments", () => this.attachments.sweep()), 3600_000);
    this.sweeper.unref?.();
    this.log = o.log ?? ((l) => console.log(l));
    this.authWait = o.authWait ?? AUTH_WAIT;
    this.rotationCheck = o.rotationCheck ?? 5000;
  }

  private token = () => readToken(this.stateDir);

  /** The addresses (and port) the server listens on: the only Host values /m/ answers. */
  listenOn(addresses: string[], port: number) {
    this.hosts = hostsFor(addresses, port);
  }

  // ---------------------------------------------------------------- HTTP

  /** Bun.serve routes. Every handler checks the token first. */
  routes() {
    const guard =
      (h: (req: Bun.BunRequest<any>) => Promise<Response> | Response) =>
      async (req: Bun.BunRequest<any>): Promise<Response> => {
        const bad = refuseMobile(req, this.token(), this.hosts);
        if (bad) return bad;
        const id = (req.params as { id?: string }).id;
        if (id !== undefined && !validTerminal(id)) return fail(400, "bad terminal id");
        try {
          return await h(req);
        } catch (err) {
          console.error(`${req.method} ${new URL(req.url).pathname}:`, err);
          return fail(500, "internal error");
        }
      };
    // `anyLive`: also terminals without a coding agent (a shell in the Screen view). A handler can
    // add a note to the log line (a size, a count; never content).
    type Handled = Response | [Response, string];
    const write = (action: string, h: (t: HerdrTerminal, req: Bun.BunRequest<any>) => Promise<Handled>, anyLive = false) =>
      guard(async (req) => {
        const id = req.params.id as string;
        const t = anyLive ? await this.live(id) : await this.agent(id);
        const refused = !t ? `not a live ${anyLive ? "" : "agent "}terminal on this machine` : this.writable(t) ? null : "writes to this terminal are not allowed here";
        if (refused) {
          this.logWrite(id, action, `refused: ${refused}`);
          return fail(t ? 403 : 404, refused);
        }
        const out = await h(t!, req);
        const [res, note] = Array.isArray(out) ? out : [out, ""];
        this.logWrite(t!.address, note ? `${action} (${note})` : action, res.ok ? "ok" : `refused (${res.status})`);
        return res;
      });

    return {
      "/m/health": guard(() => Response.json({ ok: true, protocol: PROTOCOL, machine: MACHINE, server: SERVER, features: FEATURES } satisfies Health)),
      "/m/ws": (req: Request, server: { upgrade(req: Request, o: { data: MobileSocketData }): boolean }) => {
        // The token comes in the first frame; refuse foreign hosts and web pages before upgrading.
        const bad = refuseOrigin(req, this.hosts, true);
        if (bad) return bad;
        if (server.upgrade(req, { data: { kind: "mobile", token: null, stops: new Map() } })) return undefined;
        return fail(426, "expected a WebSocket");
      },
      "/m/t/:id/history": {
        GET: guard(async (req) => {
          const t = await this.agent(req.params.id as string);
          if (!t) return fail(404, "not a live agent terminal on this machine");
          const url = new URL(req.url);
          const feed = this.sessions.get(t.address);
          if (!feed) return fail(503, "Too many sessions are open on this computer; try again soon");
          const page = await feed.history(url.searchParams.get("before"), Number(url.searchParams.get("turns") ?? 0));
          return "error" in page ? fail(409, page.error) : Response.json(page);
        }),
      },
      "/m/t/:id/screen": {
        GET: guard(async (req) => {
          const t = await this.live(req.params.id as string);
          if (!t) return fail(404, "not a live terminal on this machine");
          const r = await hcOn("read", t.address);
          const text = json(r.out)?.text;
          if (typeof text !== "string") return fail(502, hcError(r, "Couldn't read the screen"));
          return Response.json({ text, cols: t.cols ?? 0, rows: t.rows ?? 0 } satisfies Screen);
        }),
      },
      "/m/t/:id/send": {
        POST: write("send", async (t, req) => {
          const raw = await readJson(req);
          if (!raw) return fail(413, "request too big");
          const body = raw.value as { text?: unknown; overDraft?: unknown; attachments?: unknown } | null;
          const text = body?.text;
          const ids = body?.attachments ?? [];
          if (!Array.isArray(ids) || ids.length > MAX_ATTACHMENTS_PER_SEND || !ids.every((x) => typeof x === "string"))
            return fail(400, `attachments must be at most ${MAX_ATTACHMENTS_PER_SEND} ids`);
          if (typeof text !== "string" || (!text.trim() && !ids.length)) return fail(400, "empty message");
          if (text.length > MAX_MESSAGE) return fail(413, `longer than ${MAX_MESSAGE} characters`);
          const claude = t.status?.app === "claude-code";
          if (!ids.length) {
            // Claude Code: its input box is read first (src/input.ts). Anything else: herdr's guards only.
            const g = claude ? await sendMessage(t.address, text, body?.overDraft === true) : await sendPlain(t, text);
            return Response.json(g, { status: g.ok ? 200 : 409 });
          }
          if (!claude) return fail(409, "Only Claude Code can take pictures");
          const paths: string[] = [];
          for (const id of ids as string[]) {
            const found = this.attachments.find(id);
            if (!found) return fail(404, "A picture is no longer on the computer; attach it again");
            paths.push(found.path);
          }
          // Claude Code splits the pasted line at spaces.
          if (paths.some((p) => /\s/.test(p))) return fail(500, "The bridge's state folder has a space in its path, so pictures can't be pasted");
          const { gate: g, enters } = await sendPictures(t.address, paths, text, body?.overDraft === true);
          const again = enters ? `, Enter pressed again ×${enters}` : "";
          return [Response.json(g, { status: g.ok ? 200 : 409 }), `${ids.length} picture${ids.length > 1 ? "s" : ""}${again}`];
        }, true),
      },
      "/m/t/:id/attach": {
        POST: write("attach", async (t, req) => {
          if (t.status?.app !== "claude-code") return fail(409, "Only Claude Code can take pictures");
          const bytes = await readCapped(req, MAX_ATTACHMENT);
          if (!bytes) return fail(413, `A picture can be at most ${MAX_ATTACHMENT / 1024 / 1024} MB`);
          if (!bytes.length) return fail(400, "No picture in the request");
          const saved = await this.attachments.save(bytes);
          if (!saved.ok) return [fail(saved.status, saved.reason), `${bytes.length} bytes`];
          const { id, type } = saved;
          return [Response.json({ id, bytes: saved.bytes, type } satisfies Attachment), `${saved.bytes} bytes ${type}`];
        }),
      },
      "/m/terminals": {
        POST: guard(async (req) => {
          const raw = await readJson(req);
          if (!raw) return fail(413, "request too big");
          const checked = checkBody(raw.value);
          if (!checked.ok) return fail(400, checked.reason);
          const { space, run, name } = checked.body;
          const what = `new terminal in space ${space}${name ? ` named ${name}` : ""}${run ? " with a line to run" : ""}`;
          if (this.allow.length && !this.allow.includes(`space:${space}`)) {
            this.logWrite("-", what, "refused: not in the write allowlist");
            return fail(403, "starting terminals in this space is not allowed here");
          }
          const r = await startTerminal(checked.body, { herdrApp: this.herdrApp, log: this.log });
          this.logWrite(r.ok ? r.terminal : "-", what, r.ok ? "ok" : `refused (${r.status}): ${r.reason}`);
          return r.ok ? Response.json({ terminal: r.terminal } satisfies NewTerminal) : fail(r.status, r.reason);
        }),
      },
      "/m/folders": {
        GET: guard(async (req) => {
          const ls = await run([...this.herdrApp, "ls"]);
          const r = await listFolders(new URL(req.url).searchParams.get("path"), (ls?.code === 0 && appSpaces(json(ls.out))) || []);
          return r.ok ? Response.json(r.folders) : fail(r.status, r.reason);
        }),
      },
      "/m/spaces": {
        POST: guard(async (req) => {
          const raw = await readJson(req);
          if (!raw) return fail(413, "request too big");
          const checked = checkSpaceBody(raw.value);
          if (!checked.ok) return fail(400, checked.reason);
          const { name, run: line } = checked.body;
          // The folder and the name stay out of the log, like every other content.
          const what = `new space${name ? " with a name" : ""}${line ? " with a line to run" : ""}`;
          if (this.allow.length && !this.allow.includes("space:new")) {
            this.logWrite("-", what, "refused: not in the write allowlist");
            return fail(403, "making spaces is not allowed here");
          }
          const r = await startSpace(checked.body, { herdrApp: this.herdrApp, log: this.log });
          this.logWrite(r.ok ? r.terminal : "-", what, r.ok ? `ok, space ${r.space}` : `refused (${r.status}): ${r.reason}`);
          return r.ok ? Response.json({ space: r.space, terminal: r.terminal } satisfies NewSpace) : fail(r.status, r.reason);
        }),
      },
      "/m/spaces/:id": {
        POST: guard(async (req) => {
          const raw = await readJson(req);
          if (!raw) return fail(413, "request too big");
          const checked = checkManageBody(raw.value);
          if (!checked.ok) return fail(400, checked.reason);
          const space = String(req.params.id);
          if (!validTerminal(space)) return fail(400, "bad space id");
          // The name stays out of the log.
          const what = `${checked.body.op} space ${space}`;
          if (this.allow.length && !this.allow.includes(`space:${space}`)) {
            this.logWrite("-", what, "refused: not in the write allowlist");
            return fail(403, "changing this space is not allowed here");
          }
          const r = await manageSpace(this.herdrApp, space, checked.body);
          this.logWrite("-", what, r.ok ? "ok" : `refused (${r.status}): ${r.reason}`);
          if (r.ok) void this.sidebar.refresh?.();
          return r.ok ? action(200) : action(r.status, r.reason);
        }),
      },
      "/m/t/:id/tab": {
        POST: write("tab", async (t, req) => {
          const raw = await readJson(req);
          if (!raw) return action(413, "request too big");
          const checked = checkManageBody(raw.value);
          if (!checked.ok) return action(400, checked.reason);
          const r = await manageTab(this.herdrApp, t.address, checked.body);
          if (r.ok) void this.sidebar.refresh?.();
          return [r.ok ? action(200) : action(r.status, r.reason), checked.body.op];
        }, true),
      },
      "/m/app": {
        GET: guard(async () => {
          const offer = await this.builds.current();
          return offer.build ? Response.json(offer.build) : fail(404, offer.reason);
        }),
      },
      "/m/app/apk": {
        GET: guard(async () => {
          const offer = await this.builds.current();
          if (!offer.build) return fail(404, offer.reason);
          this.log(`${new Date().toISOString()} app download ${offer.build.version} (${offer.build.versionCode})`);
          return new Response(Bun.file(offer.apk), {
            headers: {
              "Content-Type": "application/vnd.android.package-archive",
              "Content-Disposition": `attachment; filename="herdr-chat-${offer.build.versionCode}.apk"`,
              "Cache-Control": "no-store",
            },
          });
        }),
      },
      "/m/attachments/:aid": {
        GET: guard((req) => {
          const aid = String(req.params.aid);
          const found = this.attachments.find(aid) ?? this.shown.find(aid); // sent from the phone, or an agent's
          if (!found) return fail(404, "No such picture on this computer (pictures are kept 7 days)");
          return new Response(Bun.file(found.path), {
            headers: { "Content-Type": found.type, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
          });
        }),
      },
      "/m/t/:id/clear-draft": {
        POST: write("clear-draft", async (t) => {
          if (t.status?.app !== "claude-code") return action(409, "Only Claude Code's input box can be cleared from here");
          const r = await clearDraft(t.address);
          return Response.json(r, { status: r.ok ? 200 : 409 });
        }),
      },
      "/m/t/:id/interrupt": {
        POST: write("interrupt", async (t) => {
          if (t.status?.state !== "working") return action(409, "The agent isn't working");
          const r = await hcOn("interrupt", t.address, [], 15_000);
          return r.code === 0 ? action(200) : action(502, hcError(r, "Couldn't interrupt"));
        }),
      },
      "/m/t/:id/keys": {
        POST: write("keys", async (t, req) => {
          const raw = await readJson(req);
          if (!raw) return action(413, "request too big");
          const keys = (raw.value as { keys?: unknown } | null)?.keys;
          if (!Array.isArray(keys) || !keys.length || keys.length > 16 || !keys.every((k) => KEYS.has(k)))
            return action(400, "keys must be 1 to 16 names from the allowed list");
          const r = await hcOn("keys", t.address, keys, 15_000);
          return r.code === 0 ? action(200) : action(502, hcError(r, "Couldn't press the keys"));
        }, true),
      },
      "/m/t/:id/answer": {
        POST: write("answer", async (t, req) => {
          const raw = await readJson(req);
          if (!raw) return action(413, "request too big");
          const answer = checkAnswer(raw.value);
          if (typeof answer === "string") return action(400, answer);
          // One at a time per terminal: the keys of two answers must not mix.
          if (this.answering.has(t.address)) return action(409, "Still sending the last answer");
          this.answering.add(t.address);
          try {
            return await this.answer(t.address, answer);
          } finally {
            this.answering.delete(t.address);
          }
        }),
      },
      "/m/t/:id/seen": {
        POST: write("seen", async (t) => {
          // Fresh, so a turn that ended since the phone's last frame isn't marked seen unread.
          const now = json((await hcOn("get", t.address)).out) as HerdrTerminal | null;
          if (!now) return action(502, "Can't reach this terminal");
          const turn = now.turn ?? 0;
          if (Number(now.labels?.["herdr.seen"] ?? -1) >= turn) return action(200);
          const r = await hcOn("label", t.address, [`herdr.seen=${turn}`]);
          return r.code === 0 ? action(200) : action(502, hcError(r, "Couldn't mark it seen"));
        }),
      },
    };
  }

  /**
   * Re-reads the screen and presses the answer's keys only if the same dialog is still there, in
   * the same blocked state (an option's id is salted with it), and that screen wasn't answered
   * yet: a double tap or a retry can't fall through to the next dialog. One race
   * remains: the person can answer on the desktop between this read and herdr pressing the keys
   * (hc waits ~3 s of quiet).
   */
  private async answer(terminal: string, answer: Answer): Promise<Response> {
    const [t, screen] = await Promise.all([
      hcOn("get", terminal).then((r) => json(r.out)),
      hcOn("read", terminal).then((r) => json(r.out)?.text),
    ]);
    if (t?.status?.state !== "blocked") {
      this.answered.delete(terminal);
      return action(409, "The agent isn't waiting for an answer any more");
    }
    const read = t.status?.app === "antigravity" ? readAgyDialog : readDialog;
    const dialog = typeof screen === "string" ? read(screen, t.status, blockedState(t)) : null;
    if (!dialog) return action(409, "The dialog on the screen can't be read; answer it from the screen");
    const plan = answerPlan(dialog, answer);
    if ("refuse" in plan) return action(409, plan.refuse);
    // Every answer changes the screen (a new step, a tick, the dialog gone), so a second answer to
    // the same screen is a double tap or a retry. A dialog of one step is never answered twice; in
    // one of several steps the screen is given a few seconds to change, then it may be tried again.
    const stepwise = !!dialog.prompt.steps || !!dialog.prompt.confirm;
    const last = this.answered.get(terminal);
    if (last?.screen === dialog.fingerprint && (!stepwise || Date.now() - last.at < ANSWER_AGAIN_MS))
      return action(409, "This dialog was already answered; wait for the next one");
    this.answered.set(terminal, { screen: dialog.fingerprint, at: Date.now() });
    const failed = (r: HcResult, what: string) => {
      this.answered.delete(terminal);
      return action(502, hcError(r, what));
    };
    if (plan.keys.length) {
      const r = await hcOn("keys", terminal, plan.keys, 15_000);
      if (r.code !== 0) return failed(r, "Couldn't press the keys");
    }
    if (plan.text !== undefined) {
      // Pasted into the option's text field, then Enter. --force: the program is blocked, and
      // the text is the answer to its dialog.
      const r = await hc(["send", "--force", "--json", "--", terminal, plan.text], 20_000);
      if (r.code !== 0) return failed(r, "Couldn't type the text");
    }
    this.sessions.poke(terminal);
    return action(200);
  }

  /** The terminal if it is live and runs a coding agent. */
  private async agent(id: string): Promise<HerdrTerminal | null> {
    const t = await this.live(id);
    return t?.status?.app ? t : null;
  }

  /** The terminal if it is live and on this machine, whatever runs in it. A name can resolve to
   *  another machine's terminal (`vps/t7`): those are never read or written from here. */
  private async live(id: string): Promise<HerdrTerminal | null> {
    const t = await this.inbox.find(id);
    return t && t.state === "live" && isLocal(t.address) ? t : null;
  }

  private writable(t: HerdrTerminal) {
    return !this.allow.length || this.allow.includes(t.address) || (!!t.name && this.allow.includes(t.name));
  }

  private logWrite(terminal: string, action: string, outcome: string) {
    this.log(`${new Date().toISOString()} write ${terminal} ${action}: ${outcome}`);
  }

  // ---------------------------------------------------------------- WebSocket

  open(ws: Socket) {
    this.sockets.add(ws);
    this.pending.add(ws);
    if (this.pending.size > MAX_PENDING) {
      const oldest = this.pending.values().next().value!;
      this.pending.delete(oldest);
      this.deny(oldest, "too many connections waiting to authenticate", CLOSE.busy);
    }
    ws.data.timer = setTimeout(() => this.deny(ws, "no auth frame in time", CLOSE.timeout), this.authWait);
    this.rotationTimer ??= setInterval(() => this.checkRotation(), this.rotationCheck);
  }

  close(ws: Socket) {
    this.sockets.delete(ws);
    this.pending.delete(ws);
    clearTimeout(ws.data.timer);
    ws.data.stopInbox?.();
    ws.data.stopSidebar?.();
    for (const stop of ws.data.stops.values()) stop();
    ws.data.stops.clear();
    if (!this.sockets.size && this.rotationTimer) clearInterval(this.rotationTimer), (this.rotationTimer = null);
  }

  message(ws: Socket, raw: string | Buffer) {
    if (raw.length > MAX_FRAME) return ws.close(1009, "frame too big");
    const f = json(String(raw)) as ClientFrame | null;
    if (!f || typeof f.type !== "string") return ws.data.token ? undefined : this.deny(ws, "expected an auth frame");
    if (!ws.data.token) {
      const token = this.token();
      if (f.type !== "auth" || typeof f.token !== "string") return this.deny(ws, "expected an auth frame");
      if (!token) return this.deny(ws, "not paired yet: run `herdr-claude-view pair` on the computer");
      if (!sameToken(f.token, token)) return this.deny(ws, "wrong token");
      clearTimeout(ws.data.timer);
      this.pending.delete(ws);
      if (this.sockets.size - this.pending.size > MAX_PHONES) return this.deny(ws, `at most ${MAX_PHONES} connections at once`, CLOSE.busy);
      ws.data.token = token;
      this.send(ws, { type: "hello", protocol: PROTOCOL, machine: MACHINE, server: SERVER, features: FEATURES });
      ws.data.stopInbox = this.inbox.subscribe((agents) => {
        this.send(ws, { type: "agents", agents });
        // The sidebar after the first agents frame, then whenever it changes.
        if (!ws.data.stopSidebar && ws.readyState === 1) ws.data.stopSidebar = this.sidebar.subscribe((sidebar) => this.send(ws, { type: "sidebar", sidebar }));
      });
      return;
    }
    switch (f.type) {
      case "ping":
        return this.send(ws, { type: "pong" });
      case "watch": {
        if (typeof f.terminal !== "string" || !validTerminal(f.terminal)) return;
        const turns = typeof f.turns === "number" ? f.turns : undefined;
        if (this.inbox.terminal(f.terminal)) return this.watch(ws, f.terminal, turns);
        // Not an agent in the inbox (a shell, or the inbox is still loading): only a live local
        // terminal by its address, so a client can't make the bridge follow made-up names.
        const asked = (ws.data.asked ??= new Map());
        const n = (asked.get(f.terminal) ?? 0) + 1;
        asked.set(f.terminal, n);
        void this.live(f.terminal).then(
          safely("watch", (t: HerdrTerminal | null) => {
            if (asked.get(f.terminal) !== n || ws.readyState !== 1) return; // unwatched or watched again meanwhile
            asked.delete(f.terminal);
            if (t?.address !== f.terminal) return this.send(ws, { type: "unavailable", terminal: f.terminal, reason: "Not a live terminal on this machine" });
            this.watch(ws, f.terminal, turns);
          }),
        );
        return;
      }
      case "unwatch":
        if (typeof f.terminal !== "string") return;
        if (ws.data.asked?.has(f.terminal)) ws.data.asked.set(f.terminal, ws.data.asked.get(f.terminal)! + 1);
        ws.data.stops.get(f.terminal)?.();
        ws.data.stops.delete(f.terminal);
        return;
    }
  }

  private watch(ws: Socket, terminal: string, turns?: number) {
    ws.data.stops.get(terminal)?.();
    ws.data.stops.delete(terminal);
    const refuse = (reason: string) => this.send(ws, { type: "unavailable", terminal, reason });
    if (ws.data.stops.size >= MAX_WATCHES) return refuse(`At most ${MAX_WATCHES} sessions at once`);
    const feed = this.sessions.get(terminal);
    if (!feed) return refuse("Too many sessions are open on this computer; close some");
    ws.data.stops.set(terminal, feed.watch((frame) => this.send(ws, frame), turns));
  }

  private send(ws: Socket, frame: ServerFrame) {
    if (ws.readyState === 1) ws.send(JSON.stringify(frame));
  }

  private deny(ws: Socket, reason: string, code: number = CLOSE.denied) {
    clearTimeout(ws.data.timer);
    this.send(ws, { type: "denied", reason });
    ws.close(code, code === CLOSE.denied ? "denied" : code === CLOSE.timeout ? "auth timeout" : "busy");
  }

  /** After `pair --rotate`, sockets opened with the old token are closed. */
  private checkRotation() {
    const token = this.token();
    for (const ws of this.sockets) if (ws.data.token && ws.data.token !== token) this.deny(ws, "the pairing token was renewed: pair again");
  }
}

const action = (status: number, reason?: string) =>
  Response.json((reason ? { ok: false, reason } : { ok: true }) satisfies ActionResult, { status });

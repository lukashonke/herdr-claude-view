// The real connection: HTTP + one WebSocket to the bridge's /m/ API (see src/protocol.ts at the
// repo root). No React Native imports: the platform pieces (WebSocket, fetch, timers) come in
// through BridgeDeps, so the unit tests can drive it with fakes. App lifecycle (foreground,
// network change) is wired outside, in src/state/lifecycle.ts, which calls reconnectNow().
import { RequestError, type AttachResult, type Connection, type ConnectionSink, type FoldersResult, type NewSpaceResult, type NewTerminalResult, type PictureFile, type PictureSource } from "./connection";
import type {
  ActionResult,
  ClientFrame,
  Gate,
  Health,
  KeyName,
  Folders,
  NewSpaceBody,
  NewTerminalBody,
  OpsPage,
  Screen,
  SendBody,
  ServerFrame,
  AnswerBody,
  ManageBody,
} from "./protocol";
import { step, toStatus, type LinkEffect, type LinkEvent, type LinkState } from "./reconnect";

/** The part of the WebSocket API this file uses (the browser/React Native one). */
export interface SocketLike {
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** One file sent as a request's raw body, with upload progress. */
export interface UploadRequest {
  url: string;
  fileUri: string;
  contentType: string;
  headers: Record<string, string>;
  onProgress?: (sent: number, total: number) => void;
}

export interface BridgeDeps {
  openSocket(url: string): SocketLike;
  fetch: typeof fetch;
  /** Sends a file's bytes (the app's file system module). Without it, pictures can't be attached. */
  upload?: (req: UploadRequest) => Promise<{ status: number; body: string }>;
  now(): number;
  random(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface BridgeOptions {
  /** The bridge's base URL from the pairing link, e.g. http://100.76.1.2:7841 */
  url: string;
  token: string;
  client: { name: string; version: string };
  sink: ConnectionSink;
  deps?: Partial<BridgeDeps>;
}

/** Give up on a try when `hello` hasn't come by then (the bridge wants `auth` within 5 s). */
/** Close code the bridge uses after refusing the token: only a new pairing helps. */
export const DENIED_CLOSE_CODE = 4001;
/** No auth frame reached the bridge in time (a slow network): retry as usual. */
export const AUTH_TIMEOUT_CLOSE_CODE = 4002;
/** The bridge has too many connections: retry later, with the usual growing backoff. */
export const BUSY_CLOSE_CODE = 4003;
export const HELLO_TIMEOUT_MS = 8_000;
/** While online, ping this often... */
export const PING_INTERVAL_MS = 15_000;
/** ...and call the link dead when nothing at all arrives this long after a ping. */
export const PONG_TIMEOUT_MS = 8_000;
export const HTTP_TIMEOUT_MS = 12_000;
const DEFAULT_TURNS = 20;

export function defaultDeps(): BridgeDeps {
  return {
    openSocket: (url) => new WebSocket(url) as unknown as SocketLike,
    fetch: (...args) => fetch(...args),
    now: () => Date.now(),
    random: () => Math.random(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  };
}

/** "http://host:7841/" -> "http://host:7841". Throws on anything that is not http(s). */
export function normalizeBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+$/i.test(url)) throw new Error(`Not a bridge address: ${raw}`);
  return url;
}

export function socketUrl(base: string): string {
  return `${normalizeBaseUrl(base).replace(/^http/i, "ws")}/m/ws`;
}

export class BridgeConnection implements Connection {
  readonly kind = "bridge" as const;
  private readonly base: string;
  private readonly deps: BridgeDeps;
  private link: LinkState = { phase: "stopped" };
  private socket: SocketLike | null = null;
  /** Bumped for every socket, so events from an old one are ignored. */
  private generation = 0;
  /** The reason in the bridge's last `denied` frame on the current socket. The frame comes before
   *  every refusal close; only the close code says whether retrying can help. */
  private deniedReason: string | null = null;
  private backoffTimer: unknown = null;
  private helloTimer: unknown = null;
  private pingTimer: unknown = null;
  private pongTimer: unknown = null;
  /** terminal -> number of live watch() handles, and the turns the first one asked for. */
  private readonly watches = new Map<string, { count: number; turns: number }>();

  constructor(private readonly options: BridgeOptions) {
    this.base = normalizeBaseUrl(options.url);
    this.deps = { ...defaultDeps(), ...options.deps };
  }

  // ---------------------------------------------------------------- life cycle

  start() {
    this.dispatch({ type: "start" });
  }

  stop() {
    this.dispatch({ type: "stop" });
  }

  reconnectNow() {
    this.dispatch({ type: "wake" });
  }

  /** For tests and diagnostics. */
  get state(): LinkState {
    return this.link;
  }

  private dispatch(event: LinkEvent) {
    const { state, effects } = step(this.link, event, { now: this.deps.now(), random: this.deps.random() });
    const changed = state !== this.link;
    this.link = state;
    for (const effect of effects) this.run(effect);
    if (changed) this.options.sink.status(toStatus(state));
    if (event.type === "hello" && state.phase === "online") this.onOnline();
  }

  private run(effect: LinkEffect) {
    switch (effect.type) {
      case "open":
        return this.open();
      case "close":
        return this.closeSocket();
      case "schedule":
        this.clear("backoffTimer");
        this.backoffTimer = this.deps.setTimeout(() => {
          this.backoffTimer = null;
          this.dispatch({ type: "timer" });
        }, effect.ms);
        return;
      case "cancelTimer":
        return this.clear("backoffTimer");
      case "probe":
        return this.ping();
    }
  }

  private open() {
    this.closeSocket();
    const generation = ++this.generation;
    let socket: SocketLike;
    try {
      socket = this.deps.openSocket(socketUrl(this.base));
    } catch (e) {
      // Defer, so the state machine is not re-entered from inside its own effect.
      this.deps.setTimeout(() => this.lost(generation, `Could not open the socket: ${String(e)}`), 0);
      return;
    }
    this.socket = socket;
    this.deniedReason = null;
    const current = () => generation === this.generation;
    let opened = false;
    socket.onopen = () => {
      if (!current()) return;
      opened = true;
      this.sendFrame({ type: "auth", token: this.options.token, client: this.options.client });
    };
    socket.onmessage = (ev) => {
      if (current()) this.onFrame(ev.data);
    };
    socket.onerror = () => {
      // React Native follows an error with close; report on close only.
    };
    socket.onclose = (ev) => {
      if (!current()) return;
      // 4001: the bridge refused the token. Retrying can't help until the pairing changes. Any
      // other code (4002 auth timeout, 4003 too many connections, a dropped link) retries.
      if (ev.code === DENIED_CLOSE_CODE)
        return this.dispatch({ type: "denied", reason: this.deniedReason ?? (ev.reason && ev.reason !== "denied" ? ev.reason : "The pairing is no longer valid") });
      this.lost(generation, closeReason(ev, opened));
    };
    this.helloTimer = this.deps.setTimeout(() => {
      this.helloTimer = null;
      this.lost(generation, "The bridge did not answer");
    }, HELLO_TIMEOUT_MS);
  }

  private lost(generation: number, reason: string) {
    if (generation !== this.generation) return;
    this.dispatch({ type: "lost", reason });
  }

  private closeSocket() {
    this.clear("helloTimer");
    this.clear("pingTimer");
    this.clear("pongTimer");
    const socket = this.socket;
    this.socket = null;
    this.generation++;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try {
        socket.close(1000, "bye");
      } catch {
        // already closed
      }
    }
  }

  private clear(name: "backoffTimer" | "helloTimer" | "pingTimer" | "pongTimer") {
    if (this[name] != null) this.deps.clearTimeout(this[name]);
    this[name] = null;
  }

  private onOnline() {
    this.clear("helloTimer");
    for (const [terminal, w] of this.watches) this.sendFrame({ type: "watch", terminal, turns: w.turns });
    this.schedulePing();
  }

  private schedulePing() {
    this.clear("pingTimer");
    this.pingTimer = this.deps.setTimeout(() => {
      this.pingTimer = null;
      this.ping();
    }, PING_INTERVAL_MS);
  }

  private ping() {
    if (this.link.phase !== "online") return;
    this.sendFrame({ type: "ping" });
    if (this.pongTimer == null) {
      const generation = this.generation;
      this.pongTimer = this.deps.setTimeout(() => {
        this.pongTimer = null;
        this.lost(generation, "The bridge stopped answering");
      }, PONG_TIMEOUT_MS);
    }
  }

  private onFrame(data: unknown) {
    let frame: ServerFrame;
    try {
      frame = JSON.parse(String(data)) as ServerFrame;
    } catch {
      return; // not ours to crash on; the bridge only sends JSON
    }
    // Anything at all proves the link is alive.
    this.clear("pongTimer");
    if (this.link.phase === "online" && this.pingTimer == null) this.schedulePing();
    const sink = this.options.sink;
    switch (frame.type) {
      case "hello":
        // A bridge before 0.4.0 lists no features.
        return this.dispatch({ type: "hello", machine: frame.machine, server: frame.server, features: frame.features ?? [] });
      case "denied":
        // Not final by itself: the close that follows carries the code that decides.
        this.deniedReason = frame.reason;
        return;
      case "agents":
        return sink.agents(frame.agents);
      case "sidebar":
        return sink.sidebar(frame.sidebar);
      case "session":
        return sink.session(frame.terminal, { sessionId: frame.sessionId, cwd: frame.cwd, guess: frame.guess });
      case "ops":
        return sink.ops(frame.terminal, { reset: frame.reset, ops: frame.ops, earlier: frame.earlier });
      case "meta":
        return sink.meta(frame.terminal, frame.meta);
      case "unavailable":
        return sink.unavailable(frame.terminal, frame.reason);
      case "pong":
        return;
    }
  }

  private sendFrame(frame: ClientFrame) {
    try {
      this.socket?.send(JSON.stringify(frame));
    } catch {
      // a dead socket reports itself through onclose
    }
  }

  // ---------------------------------------------------------------- watching

  watch(terminal: string, turns = DEFAULT_TURNS): () => void {
    const w = this.watches.get(terminal);
    if (w) w.count++;
    else {
      this.watches.set(terminal, { count: 1, turns });
      if (this.link.phase === "online") this.sendFrame({ type: "watch", terminal, turns });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const cur = this.watches.get(terminal);
      if (!cur) return;
      if (--cur.count > 0) return;
      this.watches.delete(terminal);
      if (this.link.phase === "online") this.sendFrame({ type: "unwatch", terminal });
    };
  }

  // ---------------------------------------------------------------- HTTP

  health(): Promise<Health> {
    return this.request<Health>("GET", "/m/health");
  }

  async history(terminal: string, before: string, turns = DEFAULT_TURNS): Promise<OpsPage> {
    const q = `before=${encodeURIComponent(before)}&turns=${turns}`;
    try {
      return await this.request<OpsPage>("GET", `/m/t/${encodeURIComponent(terminal)}/history?${q}`);
    } catch (e) {
      // 409 "The session changed": the cursor belongs to an old session generation. Watching
      // again makes the bridge send a reset batch with a fresh cursor.
      const w = this.watches.get(terminal);
      if (e instanceof RequestError && e.status === 409 && w && this.link.phase === "online")
        this.sendFrame({ type: "watch", terminal, turns: w.turns });
      throw e;
    }
  }

  screen(terminal: string): Promise<Screen> {
    return this.request<Screen>("GET", `/m/t/${encodeURIComponent(terminal)}/screen`);
  }

  send(terminal: string, text: string, opts?: { overDraft?: boolean; attachments?: string[] }): Promise<Gate> {
    // A closed gate comes back as 409 with the Gate as the body: that is an answer, not an error.
    const body: SendBody = { text };
    if (opts?.overDraft) body.overDraft = true;
    if (opts?.attachments?.length) body.attachments = opts.attachments;
    return this.request<Gate>("POST", `/m/t/${encodeURIComponent(terminal)}/send`, body, [409]);
  }

  async attach(terminal: string, file: PictureFile, onProgress?: (fraction: number) => void): Promise<AttachResult> {
    const upload = this.deps.upload;
    if (!upload) return { ok: false, reason: "This version of the app can't send pictures" };
    let res: { status: number; body: string };
    try {
      res = await upload({
        url: `${this.base}/m/t/${encodeURIComponent(terminal)}/attach`,
        fileUri: file.uri,
        contentType: file.type,
        headers: { Authorization: `Bearer ${this.options.token}`, Accept: "application/json" },
        onProgress: onProgress && ((sent, total) => onProgress(total > 0 ? sent / total : 0)),
      });
    } catch (e) {
      return { ok: false, reason: `Couldn't upload the picture (${errorText(e)})` };
    }
    return attachResult(res);
  }

  pictureSource(id: string): PictureSource {
    return { uri: `${this.base}/m/attachments/${encodeURIComponent(id)}`, headers: { Authorization: `Bearer ${this.options.token}` } };
  }

  clearDraft(terminal: string): Promise<ActionResult> {
    return this.action(terminal, "clear-draft");
  }

  interrupt(terminal: string): Promise<ActionResult> {
    return this.action(terminal, "interrupt");
  }

  answer(terminal: string, answer: AnswerBody): Promise<ActionResult> {
    return this.action(terminal, "answer", answer);
  }

  manageTab(terminal: string, body: ManageBody): Promise<ActionResult> {
    return this.action(terminal, "tab", body);
  }

  keys(terminal: string, keys: KeyName[]): Promise<ActionResult> {
    return this.action(terminal, "keys", { keys });
  }

  seen(terminal: string): Promise<ActionResult> {
    return this.action(terminal, "seen");
  }

  async newTerminal(space: string, opts?: { run?: string; name?: string }): Promise<NewTerminalResult> {
    const body: NewTerminalBody = { space };
    if (opts?.run) body.run = opts.run;
    if (opts?.name) body.name = opts.name;
    try {
      return newTerminalResult(await this.request<unknown>("POST", "/m/terminals", body, "any-json"));
    } catch (e) {
      // No JSON reason: a bridge from before 0.4.0 has no such route.
      if (e instanceof RequestError && e.status === 404) return { ok: false, reason: "This computer's bridge is too old to start terminals. Update it." };
      return { ok: false, reason: e instanceof RequestError ? e.message : errorText(e) };
    }
  }

  /** Write calls answer `{ ok: false, reason }` with a 4xx when refused: return it as a result. */
  async folders(path?: string): Promise<FoldersResult> {
    try {
      return foldersResult(await this.request<unknown>("GET", `/m/folders${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`, undefined, "any-json"));
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) return { ok: false, reason: TOO_OLD_FOR_SPACES };
      return { ok: false, reason: e instanceof RequestError ? e.message : errorText(e) };
    }
  }

  async newSpace(folder: string, opts?: { name?: string; run?: string }): Promise<NewSpaceResult> {
    const body: NewSpaceBody = { folder };
    if (opts?.name) body.name = opts.name;
    if (opts?.run) body.run = opts.run;
    try {
      return newSpaceResult(await this.request<unknown>("POST", "/m/spaces", body, "any-json"));
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) return { ok: false, reason: TOO_OLD_FOR_SPACES };
      return { ok: false, reason: e instanceof RequestError ? e.message : errorText(e) };
    }
  }

  manageSpace(space: string, body: ManageBody): Promise<ActionResult> {
    return this.request<ActionResult>("POST", `/m/spaces/${encodeURIComponent(space)}`, body, "any-json");
  }

  private action(terminal: string, name: string, body?: unknown): Promise<ActionResult> {
    return this.request<ActionResult>("POST", `/m/t/${encodeURIComponent(terminal)}/${name}`, body ?? {}, "any-json");
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, accept: number[] | "any-json" = []): Promise<T> {
    return bridgeRequest<T>(this.deps, this.base, this.options.token, method, path, body, accept);
  }
}

/**
 * What to tell the person when the socket closes. React Native reports a failed socket as code
 * 1006 with the network library's own text as the reason ("unexpected end of stream on
 * http://…", "Failed to connect to /100.76.1.2:7841"), which means nothing to a person; only a
 * reason the bridge itself sent is worth showing.
 */
export function closeReason(ev: { code?: number; reason?: string }, opened: boolean): string {
  if (ev.code === AUTH_TIMEOUT_CLOSE_CODE) return "The bridge didn't get this phone's key in time";
  if (ev.code === BUSY_CLOSE_CODE) return "The bridge has too many connections open";
  if (ev.reason && ev.code !== undefined && ev.code !== 1006) return `The bridge closed the connection: ${ev.reason}`;
  return opened ? "Lost the connection to the bridge" : "Can't reach the bridge";
}

/** One HTTP call to the bridge. Exported for the pairing check, which has no connection yet. */
export async function bridgeRequest<T>(
  deps: Pick<BridgeDeps, "fetch" | "setTimeout" | "clearTimeout">,
  base: string,
  token: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  accept: number[] | "any-json" = [],
): Promise<T> {
  const controller = new AbortController();
  const timer = deps.setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  let res: Response;
  try {
    res = await deps.fetch(`${normalizeBaseUrl(base)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    throw new RequestError(controller.signal.aborted ? "The bridge did not answer in time" : `Cannot reach the bridge (${errorText(e)})`, null);
  } finally {
    deps.clearTimeout(timer);
  }
  let json: unknown = undefined;
  try {
    json = await res.json();
  } catch {
    // fall through: handled below
  }
  const okStatus = res.ok || (accept !== "any-json" && accept.includes(res.status)) || (accept === "any-json" && isResult(json));
  if (okStatus && json !== undefined) return json as T;
  const reason = isResult(json) && !json.ok ? json.reason : `HTTP ${res.status}`;
  throw new RequestError(res.status === 401 || res.status === 403 ? `Not allowed: ${reason}` : reason, res.status);
}

/** The bridge's answer to POST /m/terminals: `{ terminal }`, or `{ ok: false, reason }`. */
export function newTerminalResult(json: unknown): NewTerminalResult {
  const v = json as { terminal?: unknown } | null;
  if (v && typeof v.terminal === "string" && v.terminal) return { ok: true, terminal: v.terminal };
  if (isResult(json) && !json.ok) return { ok: false, reason: json.reason || "Herdr didn't start the terminal." };
  return { ok: false, reason: NOT_UNDERSTOOD };
}

// A 404 with no JSON reason: a bridge from before 0.4.1 has no such route.
const TOO_OLD_FOR_SPACES = "This computer's bridge is too old to make spaces. Update it.";
const NOT_UNDERSTOOD = "The bridge gave an answer the app doesn't understand.";

/** The bridge's answer to GET /m/folders: a listing, or `{ ok: false, reason }`. */
export function foldersResult(json: unknown): FoldersResult {
  if (isResult(json) && !json.ok) return { ok: false, reason: json.reason || "The computer couldn't list that folder." };
  const v = json as Partial<Folders> | null;
  const strings = (a: unknown): a is string[] => Array.isArray(a) && a.every((x) => typeof x === "string");
  if (!v || typeof v.path !== "string" || typeof v.home !== "string" || !strings(v.folders)) return { ok: false, reason: NOT_UNDERSTOOD };
  return {
    ok: true,
    folders: { path: v.path, parent: typeof v.parent === "string" ? v.parent : null, home: v.home, folders: v.folders, ...(v.more === true ? { more: true } : {}), places: strings(v.places) ? v.places : [] },
  };
}

/** The bridge's answer to POST /m/spaces: `{ space, terminal }`, or `{ ok: false, reason }`. */
export function newSpaceResult(json: unknown): NewSpaceResult {
  const v = json as { space?: unknown; terminal?: unknown } | null;
  if (v && typeof v.space === "string" && v.space && typeof v.terminal === "string" && v.terminal) return { ok: true, space: v.space, terminal: v.terminal };
  if (isResult(json) && !json.ok) return { ok: false, reason: json.reason || "Herdr didn't make the space." };
  return { ok: false, reason: NOT_UNDERSTOOD };
}

/** The bridge's answer to an upload: the picture's id, or its reason for refusing it. */
export function attachResult(res: { status: number; body: string }): AttachResult {
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = undefined;
  }
  const v = json as { id?: unknown; bytes?: unknown; type?: unknown } | undefined;
  if (res.status >= 200 && res.status < 300 && v && typeof v.id === "string")
    return { ok: true, picture: { id: v.id, bytes: typeof v.bytes === "number" ? v.bytes : 0, type: typeof v.type === "string" ? v.type : "" } };
  if (isResult(json) && !json.ok) return { ok: false, reason: json.reason };
  if (res.status === 413) return { ok: false, reason: "The picture is too big for the bridge" };
  if (res.status === 404) return { ok: false, reason: "The bridge on this computer can't take pictures yet. Update herdr-claude-view." };
  return { ok: false, reason: `The bridge refused the picture (HTTP ${res.status})` };
}

function isResult(v: unknown): v is ActionResult {
  return typeof v === "object" && v !== null && typeof (v as { ok?: unknown }).ok === "boolean";
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

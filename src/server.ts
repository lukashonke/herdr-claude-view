import type { ServerWebSocket } from "bun";
import { timingSafeEqual } from "crypto";
import index from "../web/index.html";
import { listenAddresses, listenSpec } from "./auth.ts";
import { MAX_BODY, readJson } from "./body.ts";
import { gate, MAX_MESSAGE, sendMessage } from "./input.ts";
import { MAX_FRAME, Mobile, type MobileSocketData } from "./mobile.ts";
import { keepServing } from "./safe.ts";
import { Transcript } from "./parse.ts";
import { listTerminals, pickSession, STATE_DIR, terminalInfo, validTerminal, type Session, type TerminalInfo } from "./resolve.ts";
import { Tail } from "./tail.ts";

export const PORT = Number(process.env.HERDR_CLAUDE_VIEW_PORT ?? 7841);
const TICK = 400; // how often the transcript is checked for new lines
const STATUS_TICK = 3000; // how often Herdr is asked for the agent's status

type DesktopSocketData = { kind: "desktop"; terminal: string; stop?: () => void };
type Socket = ServerWebSocket<DesktopSocketData | MobileSocketData>;

// The page can type into a terminal whose agent may run in auto mode, so every API call must come
// from this server's own page: the right Host (no DNS rebinding), no other site's Origin, and for
// writes a token that only reaches the page over the Origin-checked WebSocket.
const TOKEN = crypto.randomUUID();
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));

export function foreign(req: Request): Response | null {
  if (!HOSTS.has(req.headers.get("host") ?? "")) return new Response("wrong host", { status: 421 });
  const origin = req.headers.get("origin");
  if (origin && !ORIGINS.has(origin)) return new Response("wrong origin", { status: 403 });
  return null;
}

/** For writes: also the token, and JSON only, so a cross-site form can't post without a preflight. */
function unauthorized(req: Request): Response | null {
  const bad = foreign(req);
  if (bad) return bad;
  const token = Buffer.from(req.headers.get("x-claude-view-token") ?? "");
  if (token.length !== TOKEN.length || !timingSafeEqual(token, Buffer.from(TOKEN))) return new Response("bad token", { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return new Response("expected JSON", { status: 415 });
  return null;
}

/** Both kinds of listener: room for a picture upload (every route still caps what it reads). */
const LISTENER = { development: false, maxRequestBodySize: MAX_BODY } as const;

/** A listener with the phone's /m/ API and nothing else: any other path is 404. */
export function phoneOnly(mobile: Mobile, hostname: string, port: number, websocket: Bun.WebSocketHandler<any>) {
  return Bun.serve<any>({
    port,
    hostname,
    ...LISTENER,
    websocket,
    routes: mobile.routes() as any,
    fetch: () => new Response("not found", { status: 404 }),
  });
}

/** The desktop page and its API on 127.0.0.1; the phone's /m/ API there and on every extra address
 *  of the listen setting (src/auth.ts). Returns the addresses it listens on. */
export function serve(): string[] {
  keepServing();
  const mobile = new Mobile();
  const { addresses, problems, errors } = listenAddresses(listenSpec(STATE_DIR));
  if (errors.length) throw new Error(errors.join("\n"));
  for (const p of problems) console.error(`not listening: ${p}`);
  mobile.listenOn(addresses, PORT);
  const websocket = {
    // Received frames only: the desktop page sends nothing, the phone small JSON. Bun closes a
    // socket that sends more instead of buffering it (also before it has authenticated).
    maxPayloadLength: MAX_FRAME,
    open(ws: Socket) {
      if (ws.data.kind === "mobile") return mobile.open(ws as ServerWebSocket<MobileSocketData>);
      const desktop = ws.data;
      ws.send(JSON.stringify({ event: "hello", data: { token: TOKEN } }));
      desktop.stop = feed(desktop.terminal, (event, data) => ws.send(JSON.stringify({ event, data })));
    },
    close(ws: Socket) {
      if (ws.data.kind === "mobile") return mobile.close(ws as ServerWebSocket<MobileSocketData>);
      ws.data.stop?.();
    },
    message(ws: Socket, message: string | Buffer) {
      if (ws.data.kind === "mobile") mobile.message(ws as ServerWebSocket<MobileSocketData>, message);
    },
  };
  const options = { port: PORT, ...LISTENER, websocket } as const;
  Bun.serve({
    ...options,
    hostname: "127.0.0.1",
    routes: {
      ...mobile.routes(),
      "/": index,
      "/t/:id": index,
      "/api/health": (req) => foreign(req) ?? Response.json({ ok: true, pid: process.pid }),
      "/api/terminals": async (req) => foreign(req) ?? Response.json(await terminals()),
      "/api/t/:id/send": {
        POST: async (req) => {
          const bad = unauthorized(req);
          if (bad) return bad;
          if (!validTerminal(req.params.id)) return new Response("bad terminal id", { status: 400 });
          const raw = await readJson(req);
          if (!raw) return new Response("request too big", { status: 413 });
          const text = (raw.value as { text?: unknown } | null)?.text;
          if (typeof text !== "string" || !text.trim()) return new Response("empty message", { status: 400 });
          if (text.length > MAX_MESSAGE) return new Response(`longer than ${MAX_MESSAGE} characters`, { status: 413 });
          const r = await sendMessage(req.params.id, text);
          return Response.json(r, { status: r.ok ? 200 : 409 });
        },
      },
      // The popup's page has the keyboard, so Herdr never sees its Esc: the page asks for the close.
      "/api/overlay/:id/close": {
        POST: async (req) => {
          const bad = unauthorized(req);
          if (bad) return bad;
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(req.params.id)) return new Response("bad overlay id", { status: 400 });
          const p = Bun.spawn(["herdr-app", "do", "overlay.close", "--id", req.params.id], { stdout: "ignore", stderr: "ignore" });
          return new Response(null, { status: (await p.exited) === 0 ? 204 : 502 });
        },
      },
      // A WebSocket, not server-sent events: Bun 1.3 held back the end of a multi-megabyte streamed
      // response to a browser until the next write, seconds later.
      "/api/t/:id/live": (req, server) => {
        const bad = foreign(req);
        if (bad) return bad;
        if (!validTerminal(req.params.id)) return new Response("bad terminal id", { status: 400 });
        if (server.upgrade(req, { data: { kind: "desktop", terminal: req.params.id } })) return undefined;
        return new Response("expected a WebSocket", { status: 426 });
      },
    },
  });
  // Only the phone's API on the extra addresses: the page and /api/ stay on this machine.
  const listening = [addresses[0]!];
  for (const hostname of addresses.slice(1)) {
    try {
      phoneOnly(mobile, hostname, PORT, websocket);
      listening.push(hostname);
    } catch (err) {
      console.error(`not listening on ${hostname}:`, err instanceof Error ? err.message : err);
    }
  }
  mobile.listenOn(listening, PORT);
  return listening;
}

async function terminals() {
  return (await listTerminals()).filter((t) => t.agent === "claude-code");
}

/**
 * One page's live feed for a terminal: `session` (a new transcript: start over), `ops` (blocks to
 * add; `reset` drops what the page has first), `meta` (title, agent status). Returns a stop function.
 */
function feed(terminal: string, send: (event: string, data: unknown) => void): () => void {
  let info: TerminalInfo | null = null;
  let session: Session | null = null;
  let tail: Tail | null = null;
  let tr = new Transcript();
  let fresh = true;
  let title = "";

  let input: Awaited<ReturnType<typeof gate>> = { ok: false, reason: "Checking the terminal…" };
  const meta = () =>
    send("meta", { title: tr.title, status: info?.status ?? null, where: info?.where ?? null, mtime: tail?.mtimeMs ?? 0, input });

  const tick = () => {
    const next = pickSession(terminal, info, session);
    if (next && next.path !== session?.path) {
      session = next;
      tail = new Tail(next.path);
      tr = new Transcript();
      fresh = true;
      send("session", { terminal, ...next });
    }
    if (!tail) return;
    const lines = tail.read();
    if (lines === null) {
      // Not written yet (a new session has no file until its first message) or rewritten: start over.
      if (!fresh) [tail, tr, fresh] = [new Tail(tail.path), new Transcript(), true];
      return;
    }
    if (!lines.length && !fresh) return;
    const r = tr.push(lines);
    if (fresh || r.reset || r.ops.length) send("ops", { reset: fresh || r.reset, ops: r.ops });
    fresh = false;
    if (tr.title !== title) {
      title = tr.title;
      meta();
    }
  };

  const status = async () => {
    [info, input] = await Promise.all([terminalInfo(terminal).then((i) => i ?? info), gate(terminal)]);
    meta();
  };

  const t1 = setInterval(() => {
    try {
      tick();
    } catch (err) {
      console.error(`tick ${terminal}:`, err);
    }
  }, TICK);
  const t2 = setInterval(status, STATUS_TICK);
  status().then(tick);
  return () => {
    clearInterval(t1);
    clearInterval(t2);
  };
}

import type { ServerWebSocket } from "bun";
import index from "../web/index.html";
import { Transcript } from "./parse.ts";
import { listTerminals, pickSession, terminalInfo, validTerminal, type Session, type TerminalInfo } from "./resolve.ts";
import { Tail } from "./tail.ts";

export const PORT = Number(process.env.HERDR_CLAUDE_VIEW_PORT ?? 7841);
const TICK = 400; // how often the transcript is checked for new lines
const STATUS_TICK = 3000; // how often Herdr is asked for the agent's status

type Socket = ServerWebSocket<{ terminal: string; stop?: () => void }>;

export function serve() {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: PORT,
    development: false,
    routes: {
      "/": index,
      "/t/:id": index,
      "/api/health": () => Response.json({ ok: true, pid: process.pid }),
      "/api/terminals": async () => Response.json(await terminals()),
      // The popup's page has the keyboard, so Herdr never sees its Esc: the page asks for the close.
      "/api/overlay/:id/close": {
        POST: async (req) => {
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(req.params.id)) return new Response("bad overlay id", { status: 400 });
          const p = Bun.spawn(["herdr-app", "do", "overlay.close", "--id", req.params.id], { stdout: "ignore", stderr: "ignore" });
          return new Response(null, { status: (await p.exited) === 0 ? 204 : 502 });
        },
      },
      // A WebSocket, not server-sent events: Bun 1.3 held back the end of a multi-megabyte streamed
      // response to a browser until the next write, seconds later.
      "/api/t/:id/live": (req, server) => {
        if (!validTerminal(req.params.id)) return new Response("bad terminal id", { status: 400 });
        if (server.upgrade(req, { data: { terminal: req.params.id } })) return undefined;
        return new Response("expected a WebSocket", { status: 426 });
      },
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws: Socket) {
        ws.data.stop = feed(ws.data.terminal, (event, data) => ws.send(JSON.stringify({ event, data })));
      },
      close(ws: Socket) {
        ws.data.stop?.();
      },
      message() {},
    },
  });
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

  const meta = () =>
    send("meta", { title: tr.title, status: info?.status ?? null, where: info?.where ?? null, mtime: tail?.mtimeMs ?? 0 });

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
    info = (await terminalInfo(terminal)) ?? info;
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

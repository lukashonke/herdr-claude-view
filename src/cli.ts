import { spawn } from "child_process";
import { mkdirSync, openSync, readdirSync } from "fs";
import { join } from "path";
import { STATE_DIR, validTerminal } from "./resolve.ts";

const PORT = Number(process.env.HERDR_CLAUDE_VIEW_PORT ?? 7841);
const BASE = `http://127.0.0.1:${PORT}`;
const USAGE = `usage: herdr-claude-view serve | start | open [terminal-id] | status

  serve               run the server in the foreground (${BASE})
  start               start the server in the background if it isn't running
  open [terminal-id]  start the server in the background if needed and show that terminal's
                      Claude session in a webview pane beside you (default: $HC_TERMINAL_ID)
  status              is the server running, and which terminals the hook has mapped`;

async function health(): Promise<{ pid: number } | null> {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(500) });
    return r.ok ? ((await r.json()) as { pid: number }) : null;
  } catch {
    return null;
  }
}

async function ensureServer() {
  if (await health()) return;
  mkdirSync(STATE_DIR, { recursive: true });
  const log = openSync(join(STATE_DIR, "server.log"), "a");
  // Detached in its own session, so it outlives the terminal that started it.
  // Not as this terminal: hc would treat the server's sends as coming from it.
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  delete env.HC_TERMINAL_SOCKET;
  spawn(process.execPath, [import.meta.path, "serve"], { detached: true, stdio: ["ignore", log, log], env }).unref();
  for (let i = 0; i < 50; i++) {
    await Bun.sleep(100);
    if (await health()) return;
  }
  throw new Error(`the server did not start; see ${join(STATE_DIR, "server.log")}`);
}

async function main(cmd = "", arg?: string) {
  switch (cmd) {
    case "serve": {
      const { serve } = await import("./server.ts");
      serve();
      console.log(`herdr-claude-view on ${BASE} (pid ${process.pid})`);
      return;
    }
    case "start":
      await ensureServer();
      return;
    case "open": {
      const terminal = arg ?? process.env.HC_TERMINAL_ID;
      if (!terminal || !validTerminal(terminal)) {
        console.error(terminal ? `bad terminal id: ${terminal}` : "no terminal id given and $HC_TERMINAL_ID is not set");
        process.exit(2);
      }
      await ensureServer();
      const url = `${BASE}/t/${terminal}`;
      const p = Bun.spawn(["webview", "open", url], { stdout: "inherit", stderr: "inherit" });
      process.exit(await p.exited);
    }
    case "status": {
      const h = await health();
      console.log(h ? `running on ${BASE} (pid ${h.pid})` : `not running (${BASE})`);
      let mapped: string[] = [];
      try {
        mapped = readdirSync(join(STATE_DIR, "terminals")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
      } catch {}
      console.log(`terminals mapped by the hook: ${mapped.length ? mapped.join(", ") : "none"}`);
      return;
    }
    default:
      console.error(USAGE);
      process.exit(cmd ? 2 : 0);
  }
}

await main(process.argv[2], process.argv[3]);

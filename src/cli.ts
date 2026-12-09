import { spawn } from "child_process";
import { mkdirSync, openSync, readdirSync } from "fs";
import { hostname } from "os";
import { join } from "path";
import { renderUnicodeCompact } from "uqr";
import { addressKind, canonicalIp, ensureToken, listenAddresses, phoneAddress } from "./auth.ts";
import { STATE_DIR, validTerminal } from "./resolve.ts";

const PORT = Number(process.env.HERDR_CLAUDE_VIEW_PORT ?? 7841);
const BASE = `http://127.0.0.1:${PORT}`;
const USAGE = `usage: herdr-claude-view serve | start | open [terminal-id] | status | pair [--rotate] [--url <base>]

  serve               run the server in the foreground (${BASE})
  start               start the server in the background if it isn't running
  open [terminal-id]  start the server in the background if needed and show that terminal's
                      Claude session in a webview pane beside you (default: $HC_TERMINAL_ID)
  status              is the server running, and which terminals the hook has mapped
  pair                print the link and QR code that pair the phone app with this machine
                      (--rotate: a new token, which unpairs every phone; --url: the address
                      the phone should use, default the first of $HERDR_CLAUDE_VIEW_LISTEN)`;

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
      let extra: string[];
      try {
        extra = serve().slice(1);
      } catch (err) {
        console.error(err instanceof Error ? err.message : err);
        process.exit(2);
      }
      console.log(`herdr-claude-view on ${BASE} (pid ${process.pid})${extra.length ? `; phone API also on ${extra.join(", ")}` : ""}`);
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
    case "pair":
      return pair(process.argv.slice(3));
    default:
      console.error(USAGE);
      process.exit(cmd ? 2 : 0);
  }
}

/** Prints the link the phone app scans: the server's address for the phone, the token, this machine's name. */
function pair(args: string[]) {
  const rotate = args.includes("--rotate");
  const i = args.indexOf("--url");
  const { addresses, problems, errors } = listenAddresses();
  if (errors.length) {
    for (const e of errors) console.error(e);
    process.exit(2);
  }
  for (const p of problems) console.error(`warning: ${p}`);
  const address = phoneAddress(addresses);
  const base = (i >= 0 ? args[i + 1] : undefined) ?? `http://${address.includes(":") ? `[${address}]` : address}:${PORT}`;
  const host = base.match(/^https?:\/\/(\[[^\]]+\]|[^/:]+)(:\d+)?$/)?.[1];
  if (!host) {
    console.error(`--url needs a base URL such as http://100.64.0.1:${PORT}`);
    process.exit(2);
  }
  const ip = canonicalIp(host.replace(/^\[(.*)\]$/, "$1"));
  if (ip && addressKind(ip) === "wildcard") {
    console.error(`--url ${base}: a phone can't reach ${host}; give the address it should use, such as http://100.64.0.1:${PORT}`);
    process.exit(2);
  }
  const token = ensureToken(STATE_DIR, rotate);
  const name = hostname().replace(/\.local$/, "");
  const link = `herdrchat://pair?url=${encodeURIComponent(base)}&token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`;
  // The blocks are the code's light modules. Paint them white on black, so the code reads the right
  // way round on a light terminal theme too (a camera may not read an inverted code).
  const qr = renderUnicodeCompact(link, { border: 2 });
  console.log(process.stdout.isTTY ? qr.split("\n").map((l) => `\x1b[97;40m${l}\x1b[0m`).join("\n") : qr);
  console.log(link);
  console.log();
  if (rotate) console.log("New token: phones paired before must pair again. A running server picks it up within 5 s.");
  if (addresses.length < 2 && i < 0)
    console.log(`The server listens on 127.0.0.1 only. For a phone on Tailscale, start it with HERDR_CLAUDE_VIEW_LISTEN=tailscale.`);
  console.log("Anyone with this link can type into your agents' terminals. Don't share it.");
}

await main(process.argv[2], process.argv[3]);

import { spawn } from "child_process";
import { mkdirSync, openSync, readdirSync } from "fs";
import { hostname } from "os";
import { join } from "path";
import { renderUnicodeCompact } from "uqr";
import { addressKind, canonicalIp, ensureToken, listenAddresses, listenSpec, phoneAddress, savedListen, saveListen } from "./auth.ts";
import { STATE_DIR, validTerminal } from "./resolve.ts";

const PORT = Number(process.env.HERDR_CLAUDE_VIEW_PORT ?? 7841);
const BASE = `http://127.0.0.1:${PORT}`;
const USAGE = `usage: herdr-claude-view serve | start | restart | open [terminal-id] | status
                         | listen [<addresses> | off] | pair [--rotate] [--url <base>]

  serve               run the server in the foreground (${BASE})
  start               start the server in the background if it isn't running
  restart             stop the running server and start it again in the background
  open [terminal-id]  start the server in the background if needed and show that terminal's
                      Claude session in a webview pane beside you (default: $HC_TERMINAL_ID)
  status              is the server running, and which terminals the hook has mapped
  listen [...]        show, save or (off) clear the extra addresses the phone app reaches the
                      server on: "tailscale" or comma-separated IPs. Applies after a restart
  pair                print the link and QR code that pair the phone app with this machine
                      (--rotate: a new token, which unpairs every phone; --url: the address
                      the phone should use, default the Tailscale one of the listen setting)`;

async function health(): Promise<{ pid: number } | null> {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(500) });
    return r.ok ? ((await r.json()) as { pid: number }) : null;
  } catch {
    return null;
  }
}

/** Whether a server answers at this base address (any HTTP status counts). */
async function answers(base: string): Promise<boolean> {
  try {
    await fetch(`${base}/m/health`, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch {
    return false;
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
    case "restart": {
      const old = await health();
      if (old) {
        process.kill(old.pid);
        for (let i = 0; i < 50 && (await health()); i++) await Bun.sleep(100);
      }
      await ensureServer();
      const extra = phoneAddresses().addresses.slice(1);
      console.log(`running on ${BASE} (pid ${(await health())?.pid})${extra.length ? `; phone API also on ${extra.join(", ")}` : ""}`);
      return;
    }
    case "listen":
      return listen(arg);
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

/** The addresses of the listen setting in force; stops on a setting the server would refuse. */
function phoneAddresses() {
  const found = listenAddresses(listenSpec(STATE_DIR));
  if (found.errors.length) {
    for (const e of found.errors) console.error(e);
    process.exit(2);
  }
  for (const p of found.problems) console.error(`warning: ${p}`);
  return found;
}

/** Shows the listen setting, or saves one that the server accepts. */
function listen(spec?: string) {
  if (spec === undefined) {
    console.log(`saved: ${savedListen(STATE_DIR) || "(none: 127.0.0.1 only)"}`);
    if (process.env.HERDR_CLAUDE_VIEW_LISTEN !== undefined)
      console.log(`in force here: $HERDR_CLAUDE_VIEW_LISTEN="${process.env.HERDR_CLAUDE_VIEW_LISTEN}"`);
    return;
  }
  const value = spec === "off" ? "" : spec;
  const { errors, problems } = listenAddresses(value);
  if (errors.length) {
    for (const e of errors) console.error(e);
    process.exit(2);
  }
  for (const p of problems) console.error(`warning: ${p}`);
  saveListen(STATE_DIR, value);
  console.log(`Saved: ${value || "127.0.0.1 only"}. Apply it with: herdr-claude-view restart`);
  if (process.env.HERDR_CLAUDE_VIEW_LISTEN !== undefined)
    console.error("warning: $HERDR_CLAUDE_VIEW_LISTEN is set in this shell and wins over the saved setting");
}

/** Prints the link the phone app scans: the server's address for the phone, the token, this machine's name. */
async function pair(args: string[]) {
  const rotate = args.includes("--rotate");
  const i = args.indexOf("--url");
  const address = phoneAddress(phoneAddresses().addresses);
  if (i < 0 && addressKind(canonicalIp(address) ?? address) === "loopback") {
    // A code that carries 127.0.0.1 pairs a phone with itself: refuse instead of printing one.
    console.error(`The server is set to listen on 127.0.0.1 only, which a phone can't reach.
For a phone on Tailscale:  herdr-claude-view listen tailscale && herdr-claude-view restart
(An emulator behind \`adb reverse\`: pair --url ${BASE})`);
    process.exit(2);
  }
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
  console.log("Anyone with this link can read your agents' chats and terminals, type into them, and start new terminals:");
  console.log("that is, run any command as you on this computer. Treat it like an SSH key; `pair --rotate` revokes it.");
  if (!(await answers(base)))
    console.error(`warning: nothing answers on ${base} from this machine. Start the server there: herdr-claude-view restart`);
}

await main(process.argv[2], process.argv[3]);

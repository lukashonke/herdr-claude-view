// The phone's access: one pairing token, and the addresses the server listens on.
//
// /m/ can type into terminals whose agents may run in auto mode, so it is closed to everything
// but the paired app: every request carries the token (32 random bytes, kept 0600 in the state
// folder), its Host must be an address the server listens on (a DNS-rebinding page's Host is its
// own domain name), and web pages are kept out by Origin: HTTP requests may carry none (browsers
// send one, the app's fetch doesn't), the WebSocket upgrade none or exactly http://<Host>
// (React Native's WebSocket always sends that one, on Android and iOS).

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from "fs";
import { isIP } from "net";
import { join } from "path";

export const tokenFile = (stateDir: string) => join(stateDir, "mobile-token");

let cache: { path: string; mtime: number; token: string | null } | null = null;

/** The current token, or null before the first `pair`. Re-read only when the file changes, so a
 *  `pair --rotate` from another process takes effect at once. */
export function readToken(stateDir: string): string | null {
  const path = tokenFile(stateDir);
  let mtime = -1;
  try {
    mtime = statSync(path).mtimeMs;
  } catch {}
  if (cache?.path === path && cache.mtime === mtime) return cache.token;
  let token: string | null = null;
  try {
    token = readFileSync(path, "utf8").trim() || null;
  } catch {}
  cache = { path, mtime, token };
  return token;
}

/** The token, made on first use. `rotate` replaces it: sockets opened with the old one are closed. */
export function ensureToken(stateDir: string, rotate = false): string {
  const old = rotate ? null : readToken(stateDir);
  if (old) return old;
  mkdirSync(stateDir, { recursive: true });
  const token = randomBytes(32).toString("base64url");
  const path = tokenFile(stateDir);
  cache = null;
  if (rotate) {
    // Replaced in one step: a reader sees the old token or the new one, never half of one.
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600); // the mode above is masked by umask
    renameSync(tmp, path);
    return token;
  }
  // The first token: created only if there is none, so two `pair` runs at once print the same one.
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    return waitForToken(stateDir);
  }
  try {
    writeSync(fd, `${token}\n`);
  } finally {
    closeSync(fd);
  }
  chmodSync(path, 0o600);
  return token;
}

/** The token another process has just created: it may not have written it yet. */
function waitForToken(stateDir: string): string {
  for (let i = 0; i < 200; i++) {
    cache = null;
    const t = readToken(stateDir);
    if (t) return t;
    Bun.sleepSync(10);
  }
  throw new Error(`${tokenFile(stateDir)} exists but holds no token; delete it and pair again`);
}

/** Constant time, also in the length: both sides are hashed first. */
export function sameToken(given: string, token: string): boolean {
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(given), h(token));
}

const fail = (status: number, reason: string) => Response.json({ ok: false, reason }, { status });

/** The Host header values the server answers /m/ on: each address it listens on with the port
 *  (IPv6 in brackets), and localhost. */
export function hostsFor(addresses: string[], port: number): Set<string> {
  return new Set([...addresses.map((a) => `${a.includes(":") ? `[${a}]` : a}:${port}`), `localhost:${port}`]);
}

/** Null when a /m/ request's Host and Origin are acceptable. `socket`: the WebSocket upgrade. */
export function refuseOrigin(req: Request, hosts: Set<string>, socket = false): Response | null {
  const host = req.headers.get("host") ?? "";
  if (!hosts.has(host)) return fail(421, "wrong host");
  const origin = req.headers.get("origin");
  if (origin !== null && !(socket && origin === `http://${host}`)) return fail(403, "requests from web pages are not accepted");
  return null;
}

/** Null when a /m/ HTTP request may go on, else the response that refuses it. */
export function refuseMobile(req: Request, token: string | null, hosts: Set<string>): Response | null {
  const bad = refuseOrigin(req, hosts);
  if (bad) return bad;
  if (!token) return fail(503, "not paired yet: run `herdr-claude-view pair` on the computer");
  const given = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!given || !sameToken(given, token)) return fail(401, "wrong or missing token");
  return null;
}

/** An IP address in its canonical form (IPv6 compressed, lowercase, no brackets); null for anything else. */
export function canonicalIp(a: string): string | null {
  const v = isIP(a);
  if (v === 4) return a;
  if (v !== 6) return null;
  try {
    return new URL(`http://[${a}]/`).hostname.slice(1, -1);
  } catch {
    return null; // a zone id (fe80::1%en0)
  }
}

export type AddressKind = "wildcard" | "loopback" | "tailscale" | "other";

/** What an address (canonical, from canonicalIp) reaches: every interface, this machine, the tailnet, or anything else. */
export function addressKind(ip: string): AddressKind {
  if (ip === "0.0.0.0" || ip === "::" || ip === "::ffff:0:0") return "wildcard";
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    if (a === 127) return "loopback";
    if (a === 100 && b >= 64 && b < 128) return "tailscale"; // 100.64.0.0/10, the carrier-grade NAT range Tailscale uses
    return "other";
  }
  if (ip === "::1") return "loopback";
  if (ip.startsWith("fd7a:115c:a1e0:")) return "tailscale"; // fd7a:115c:a1e0::/48, Tailscale's IPv6 range
  return "other";
}

export const listenFile = (stateDir: string) => join(stateDir, "listen");

/** The setting `herdr-claude-view listen` saved, "" when there is none. */
export function savedListen(stateDir: string): string {
  try {
    return readFileSync(listenFile(stateDir), "utf8").trim();
  } catch {
    return "";
  }
}

/** Saves the listen setting (empty: 127.0.0.1 only) for every later `serve` and `pair`. */
export function saveListen(stateDir: string, spec: string) {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(listenFile(stateDir), spec ? `${spec}\n` : "");
}

/** The listen setting in force: $HERDR_CLAUDE_VIEW_LISTEN when set (even empty), else the saved
 *  one. `serve` and `pair` both read it here, so the link always names an address the server has. */
export const listenSpec = (stateDir: string) => process.env.HERDR_CLAUDE_VIEW_LISTEN ?? savedListen(stateDir);

/**
 * Where to listen: always 127.0.0.1, plus the listen setting (comma-separated IP addresses;
 * `tailscale` is this machine's Tailscale IPv4). Only loopback and Tailscale addresses, unless
 * $HERDR_CLAUDE_VIEW_LISTEN_INSECURE=1 also allows others (a LAN: anyone on it can reach the port).
 * `errors`: settings that are wrong, and the server must not start with. `problems`: an address
 * that can't be found now (Tailscale not running), left out.
 */
export function listenAddresses(
  spec: string,
  insecure = process.env.HERDR_CLAUDE_VIEW_LISTEN_INSECURE === "1",
): { addresses: string[]; problems: string[]; errors: string[] } {
  const addresses = ["127.0.0.1"];
  const problems: string[] = [];
  const errors: string[] = [];
  for (const raw of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (raw === "tailscale") {
      const ip = tailscaleIp();
      if (!ip) problems.push("no Tailscale IPv4 address (is Tailscale running?)");
      else if (!addresses.includes(ip)) addresses.push(ip);
      continue;
    }
    const ip = canonicalIp(raw.replace(/^\[(.*)\]$/, "$1"));
    const kind = ip && addressKind(ip);
    if (!ip) errors.push(`listen address "${raw}" is not an IP address (use an address such as 100.101.102.103, or "tailscale")`);
    else if (kind === "wildcard")
      errors.push(`listen address "${raw}" listens on every network the machine is on; name the address to listen on (for Tailscale: "tailscale")`);
    else if (kind === "other" && !insecure)
      errors.push(`listen address ${raw} is neither loopback nor Tailscale; anyone on its network could reach the bridge. Set HERDR_CLAUDE_VIEW_LISTEN_INSECURE=1 to allow it anyway`);
    else if (!addresses.includes(ip)) addresses.push(ip);
  }
  return { addresses, problems, errors };
}

/** The address a phone should use: Tailscale first, then any other non-loopback one, else 127.0.0.1. */
export function phoneAddress(addresses: string[]): string {
  const kinds = addresses.map((a) => addressKind(canonicalIp(a) ?? a));
  return addresses[kinds.indexOf("tailscale")] ?? addresses[kinds.indexOf("other")] ?? addresses[0]!;
}

export function tailscaleIp(): string | null {
  for (const bin of ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    try {
      const p = Bun.spawnSync([bin, "ip", "-4"], { stderr: "ignore" });
      const ip = p.stdout.toString().trim().split("\n")[0];
      if (p.exitCode === 0 && ip && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip;
    } catch {}
  }
  return null;
}

// The phone's access: one pairing token, and the addresses the server listens on.
//
// /m/ can type into terminals whose agents may run in auto mode, so it is closed to everything
// but the paired app: every request carries the token (32 random bytes, kept 0600 in the state
// folder), its Host must be an address the server listens on (a DNS-rebinding page's Host is its
// own domain name), and web pages are kept out by Origin: HTTP requests may carry none (browsers
// send one, the app's fetch doesn't), the WebSocket upgrade none or exactly http://<Host>
// (React Native's WebSocket always sends that one, on Android and iOS).

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "fs";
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
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600); // the mode above is masked by umask
  renameSync(tmp, path);
  cache = null;
  return token;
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

/**
 * Where to listen: always 127.0.0.1, plus $HERDR_CLAUDE_VIEW_LISTEN (comma-separated addresses;
 * `tailscale` is this machine's Tailscale IPv4). Addresses that can't be found are reported and left out.
 */
export function listenAddresses(spec = process.env.HERDR_CLAUDE_VIEW_LISTEN ?? ""): { addresses: string[]; problems: string[] } {
  const addresses = ["127.0.0.1"];
  const problems: string[] = [];
  for (const raw of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    const a = raw === "tailscale" ? tailscaleIp() : raw;
    if (!a) problems.push("no Tailscale IPv4 address (is Tailscale running?)");
    else if (!addresses.includes(a)) addresses.push(a);
  }
  return { addresses, problems };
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

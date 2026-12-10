// Shared by the /m/ tests: a Mobile on a random port with an inbox of invented terminals, and a fake
// `hc` on PATH that answers from fixtures and records what it was asked. Nothing reaches a real herdr.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { summarize, type HerdrTerminal, type Inbox } from "../src/agents.ts";
import { ensureToken } from "../src/auth.ts";
import { MAX_FRAME, Mobile, type MobileOptions, type MobileSocketData } from "../src/mobile.ts";
import type { AgentSummary, ServerFrame } from "../src/protocol.ts";
import { phoneOnly } from "../src/server.ts";

export const tmp = () => mkdtempSync(join(tmpdir(), "hcv-"));

export const agent = (address: string, over: Partial<HerdrTerminal> = {}): HerdrTerminal => ({
  address,
  name: null,
  state: "live",
  cwd: "/Users/demo/shop",
  turn: 3,
  labels: { "herdr.seen": "2", where: "shop / checkout" },
  status: { app: "claude-code", state: "working" },
  ...over,
});

export function fakeInbox(terminals: HerdrTerminal[]): Inbox {
  return {
    subscribe: (fn: (a: AgentSummary[]) => void) => (fn(terminals.map((t) => summarize(t, null, null))), () => {}),
    find: async (id: string) => terminals.find((t) => t.address === id || t.name === id) ?? null,
    ready: async () => {},
    onChange: () => () => {},
    terminal: (id: string) => terminals.find((t) => t.address === id),
    isLoaded: true,
  } as unknown as Inbox;
}

export async function startMobile(terminals: HerdrTerminal[], o: Partial<MobileOptions> = {}) {
  const dir = tmp();
  const token = ensureToken(dir);
  const log: string[] = [];
  // No sidebar unless a test gives one: the real one would ask this machine's Herdr app.
  const mobile = new Mobile({ stateDir: dir, inbox: fakeInbox(terminals), sidebar: { subscribe: () => () => {} }, writeAllow: [], log: (l) => log.push(l), ...o });
  // The real phone listener (its body limit, its 404 for other paths), on a free port.
  const server = phoneOnly(mobile, "127.0.0.1", 0, {
    maxPayloadLength: MAX_FRAME,
    open: (ws) => mobile.open(ws as any),
    close: (ws) => mobile.close(ws as any),
    message: (ws, m) => mobile.message(ws as any, m),
  } satisfies Bun.WebSocketHandler<MobileSocketData>);
  const base = `127.0.0.1:${server.port}`;
  mobile.listenOn(["127.0.0.1"], server.port!);
  const auth = { authorization: `Bearer ${token}` };
  const post = async (path: string, body?: unknown) => {
    const r = await fetch(`http://${base}${path}`, { method: "POST", headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
    return [r.status, (await r.json()) as any] as const;
  };
  return { mobile, server, base, token, dir, log, auth, post, stop: () => void server.stop(true) };
}

/** A socket: sends `frames` once open, collects what comes back until it closes or `until` holds. */
export function socket(base: string, frames: (string | object)[], until: (got: ServerFrame[]) => boolean = () => false, wait = 3000) {
  return new Promise<{ frames: ServerFrame[]; code: number; ws: WebSocket }>((resolve) => {
    const ws = new WebSocket(`ws://${base}/m/ws`);
    const got: ServerFrame[] = [];
    const timer = setTimeout(() => resolve({ frames: got, code: -1, ws }), wait);
    ws.onopen = () => frames.forEach((f) => ws.send(typeof f === "string" ? f : JSON.stringify(f)));
    ws.onmessage = (e) => {
      got.push(JSON.parse(String(e.data)));
      if (until(got)) clearTimeout(timer), resolve({ frames: got, code: 0, ws });
    };
    ws.onclose = (e) => (clearTimeout(timer), resolve({ frames: got, code: e.code, ws }));
  });
}

/**
 * A fake `hc` first on PATH. A command prints the JSON in `<dir>/<cmd>.<terminal>.json`, else
 * `<dir>/<cmd>.json`, else `{}`; every call's argv is recorded (arguments may hold line breaks). Returns helpers and a restore.
 */
export function fakeHc() {
  const dir = tmp();
  mkdirSync(join(dir, "bin"));
  const bin = join(dir, "bin", "hc");
  writeFileSync(
    bin,
    `#!/bin/sh
for a in "$@"; do printf '%s\\037' "$a"; done >> ${JSON.stringify(join(dir, "calls"))}
printf '\\036' >> ${JSON.stringify(join(dir, "calls"))}
cmd="$1"; t=""
for a in "$@"; do if [ "$prev" = "--" ]; then t="$a"; fi; prev="$a"; done
if [ -f ${JSON.stringify(dir)}/"$cmd.sh" ]; then . ${JSON.stringify(dir)}/"$cmd.sh"; fi
if [ -f ${JSON.stringify(dir)}/"$cmd.$t.json" ]; then cat ${JSON.stringify(dir)}/"$cmd.$t.json"; exit 0; fi
if [ -f ${JSON.stringify(dir)}/"$cmd.json" ]; then cat ${JSON.stringify(dir)}/"$cmd.json"; exit 0; fi
echo '{}'
`,
  );
  chmodSync(bin, 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${join(dir, "bin")}:${path}`;
  return {
    set: (name: string, value: unknown) => writeFileSync(join(dir, `${name}.json`), JSON.stringify(value)),
    /** Shell run first for a command (`$FIX` is the fixture folder); it may answer and exit itself. */
    script: (cmd: string, body: string | null) =>
      body === null ? rmSync(join(dir, `${cmd}.sh`), { force: true }) : writeFileSync(join(dir, `${cmd}.sh`), `FIX=${JSON.stringify(dir)}\n${body}\n`),
    calls: (): string[][] => {
      try {
        return readFileSync(join(dir, "calls"), "utf8").split("\x1e").filter(Boolean).map((l) => l.split("\x1f").slice(0, -1));
      } catch {
        return [];
      }
    },
    clear: () => writeFileSync(join(dir, "calls"), ""),
    restore: () => void (process.env.PATH = path),
  };
}

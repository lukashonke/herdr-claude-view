// A scripted phone for the 0.4.0 writes, against a dev bridge. Each command does one round trip
// and exits 0 only when everything it checks holds. It types into terminals: point it only at
// terminals you started for testing.
//
//   bun scripts/mobile-roundtrip.ts picture --to <terminal address, t7> --file <picture> [--text "What is in it?"]
//       upload, load the thumbnail back, send, and wait for Claude's reply to it
//   bun scripts/mobile-roundtrip.ts terminal --space <space id> [--name <herdr name>] [--run <line>] [--type <line>]
//       start a shell in that space, see it in `agents`, then type a line and re-run it with keys
//   bun scripts/mobile-roundtrip.ts app
//       the offered build, then download it and check its size and hashes
//
// --url http://127.0.0.1:7842 (default: $HERDR_CLAUDE_VIEW_PORT, else 7842). The token comes from
// $HERDR_CLAUDE_VIEW_TOKEN, else the state folder's mobile-token ($HERDR_CLAUDE_VIEW_STATE).

import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { AgentSummary, AppBuild, Attachment, Block, NewTerminal, Screen, ServerFrame } from "../src/protocol.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const url = arg("url") ?? `http://127.0.0.1:${process.env.HERDR_CLAUDE_VIEW_PORT ?? 7842}`;
const state = process.env.HERDR_CLAUDE_VIEW_STATE ?? join(homedir(), ".local/state/herdr-claude-view");
const token = process.env.HERDR_CLAUDE_VIEW_TOKEN || readFileSync(join(state, "mobile-token"), "utf8").trim();
const auth = { authorization: `Bearer ${token}` };

let failed = false;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed = true;
};
const short = (s: string, n = 200) => s.replace(/\s+/g, " ").slice(0, n);
const hex = (algo: "sha256" | "md5", b: Uint8Array) => new Bun.CryptoHasher(algo).update(b).digest("hex");

async function call<T>(method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<[number, T]> {
  const r = await fetch(`${url}${path}`, { method, headers: auth, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await r.text();
  let v: unknown = text;
  try {
    v = JSON.parse(text);
  } catch {}
  return [r.status, v as T];
}

/** A socket that keeps every frame and lets the caller wait for one. */
async function phone() {
  const frames: ServerFrame[] = [];
  const waiters = new Set<() => void>();
  const ws = new WebSocket(`${url.replace(/^http/, "ws")}/m/ws`);
  ws.onmessage = (e) => {
    frames.push(JSON.parse(String(e.data)));
    for (const w of waiters) w();
  };
  await new Promise<void>((resolve, reject) => ((ws.onopen = () => resolve()), (ws.onerror = () => reject(new Error("socket error")))));
  ws.send(JSON.stringify({ type: "auth", token, client: { name: "mobile-roundtrip", version: "0" } }));
  /** The first frame (from `from` on) that `pick` accepts; null after `ms`. */
  const next = <T>(pick: (f: ServerFrame) => T | null | undefined, ms: number, from = 0) =>
    new Promise<T | null>((resolve) => {
      let i = from;
      const look = () => {
        for (; i < frames.length; i++) {
          const v = pick(frames[i]!);
          if (v) return done(v);
        }
      };
      const done = (v: T | null) => (waiters.delete(look), clearTimeout(timer), resolve(v));
      const timer = setTimeout(() => done(null), ms);
      waiters.add(look);
      look();
    });
  return { ws, frames, next };
}

async function picture() {
  const to = arg("to");
  const file = arg("file");
  if (!to || !file) throw new Error("picture needs --to <terminal> --file <picture>");
  const text = arg("text") ?? "In one sentence: what is in this picture?";
  const bytes = new Uint8Array(readFileSync(file));
  const [status, att] = await call<Attachment>("POST", `/m/t/${to}/attach`, undefined, bytes);
  check(status === 200 && /^[0-9a-f]{32}$/.test(att.id), `attach: ${status} ${JSON.stringify(att)}`);
  if (status !== 200) return;
  const thumb = await fetch(`${url}/m/attachments/${att.id}`, { headers: auth });
  const back = new Uint8Array(await thumb.arrayBuffer());
  check(thumb.ok && hex("sha256", back) === hex("sha256", bytes), `thumbnail: ${thumb.status} ${thumb.headers.get("content-type")}, ${back.length} bytes, same bytes`);

  const p = await phone();
  p.ws.send(JSON.stringify({ type: "watch", terminal: to, turns: 1 }));
  const first = await p.next((f) => f.type === "ops" && f.terminal === to && f.reset, 15_000);
  check(!!first, "watching the terminal");
  const from = p.frames.length;
  const [s, gate] = await call<unknown>("POST", `/m/t/${to}/send`, { text, attachments: [att.id] });
  check(s === 200, `send with the picture: ${s} ${JSON.stringify(gate)}`);
  const users = (f: ServerFrame) => (f.type === "ops" && f.terminal === to ? f.ops.flatMap((o) => (o.op === "block" && o.block.kind === "user" ? [o.block] : [])) : []);
  const mine = await p.next((f) => users(f).find((b) => b.kind === "user" && b.attachments?.includes(att.id)), 60_000, from);
  check(!!mine, `the user block carries the attachment: ${JSON.stringify(mine)}`);
  const at = p.frames.length;
  const reply = await p.next(
    (f) => (f.type === "ops" && f.terminal === to ? (f.ops.find((o) => o.op === "block" && o.block.kind === "text") as { block: Block & { text: string } } | undefined)?.block.text : null),
    120_000,
    at - 1,
  );
  check(!!reply, `Claude answered: ${short(reply ?? "(nothing within 2 minutes)")}`);
  p.ws.close();
}

async function terminal() {
  const space = arg("space");
  if (!space) throw new Error("terminal needs --space <space id>");
  const p = await phone();
  check(!!(await p.next((f) => f.type === "agents", 10_000)), "agents frame");
  const body = { space, ...(arg("name") ? { name: arg("name") } : {}), ...(arg("run") ? { run: arg("run") } : {}) };
  const t0 = Date.now();
  const [status, made] = await call<NewTerminal>("POST", "/m/terminals", body);
  check(status === 200 && typeof made.terminal === "string", `started: ${status} ${JSON.stringify(made)} in ${Date.now() - t0} ms`);
  if (status !== 200) return;
  const t = made.terminal;
  const row = await p.next((f) => (f.type === "agents" ? f.agents.find((a: AgentSummary) => a.terminal === t) : null), 10_000);
  check(!!row && row.spaceId === space && row.program === "shell" && !row.chat, `in agents after ${Date.now() - t0} ms: ${JSON.stringify(row && { program: row.program, chat: row.chat, state: row.state, spaceId: row.spaceId, title: row.title })}`);
  const screen = async () => (await call<Screen>("GET", `/m/t/${t}/screen`))[1].text;
  const settle = async (want: (s: string) => boolean) => {
    for (let i = 0; i < 40; i++) {
      const s = await screen();
      if (want(s)) return s;
      await Bun.sleep(250);
    }
    return screen();
  };
  if (body.run) {
    const s = await settle((x) => x.includes(body.run!));
    check(s.includes(body.run), `the run line was typed: …${short(s.slice(-200))}`);
  }
  const marker = `hcv-typed-${Math.random().toString(36).slice(2, 8)}`;
  const line = arg("type") ?? `echo ${marker}`;
  const [s1] = await call("POST", `/m/t/${t}/send`, { text: line });
  const count = (s: string) => s.split(marker).length - 1;
  const after = await settle((x) => count(x) >= 2);
  check(s1 === 200 && count(after) >= 2, `send typed a line and it ran (${count(after)} mentions of the marker)`);
  const [s2] = await call("POST", `/m/t/${t}/keys`, { keys: ["up", "enter"] });
  const again = await settle((x) => count(x) >= 4);
  check(s2 === 200 && count(again) >= 4, `keys up+enter ran it again (${count(again)} mentions)`);
  console.log(`\nThe terminal stays: ${t}. Remove it with: hc kill ${t} && hc rm ${t}`);
  p.ws.close();
}

async function app() {
  const [status, build] = await call<AppBuild>("GET", "/m/app");
  check(status === 200, `GET /m/app: ${status} ${JSON.stringify(build)}`);
  if (status !== 200) return;
  const r = await fetch(`${url}/m/app/apk`, { headers: auth });
  const bytes = new Uint8Array(await r.arrayBuffer());
  check(r.ok && r.headers.get("content-type") === "application/vnd.android.package-archive", `GET /m/app/apk: ${r.status} ${r.headers.get("content-type")}`);
  check(Number(r.headers.get("content-length")) === build.bytes && bytes.length === build.bytes, `size: Content-Length ${r.headers.get("content-length")}, got ${bytes.length}, sidecar ${build.bytes}`);
  check(hex("sha256", bytes) === build.sha256, `sha256 matches (${build.sha256.slice(0, 16)}…)`);
  check(hex("md5", bytes) === build.md5, `md5 matches (${build.md5})`);
}

const commands: Record<string, () => Promise<void>> = { picture, terminal, app };
const command = commands[process.argv[2] ?? ""];
if (!command) {
  console.error("usage: bun scripts/mobile-roundtrip.ts picture|terminal|app [options] (see the top of this file)");
  process.exit(2);
}
await command().catch((e) => check(false, String(e)));
console.log(failed ? "\nFAILED" : "\nall ok");
process.exit(failed ? 1 : 0);

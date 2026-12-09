// A scripted phone: connects to a bridge's /m/ws, authenticates, prints the inbox, watches one
// terminal and pages its history back to the start. Read-only.
//
//   bun scripts/mobile-smoke.ts [--url http://127.0.0.1:7842] [--watch <terminal>] [--turns 3] [--origin [<origin>]]
//
// The token comes from $HERDR_CLAUDE_VIEW_TOKEN, else the state folder's mobile-token
// ($HERDR_CLAUDE_VIEW_STATE): never from the command line, which other processes can read.
//
// --origin sends an Origin header on the WebSocket upgrade, as React Native's WebSocket always
// does: alone, the one it would send (http://<host>:<port> of the URL); with a value, that value.

import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { AgentSummary, Op, OpsPage, ServerFrame } from "../src/protocol.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const url = arg("url") ?? `http://127.0.0.1:${process.env.HERDR_CLAUDE_VIEW_PORT ?? 7842}`;
const state = process.env.HERDR_CLAUDE_VIEW_STATE ?? join(homedir(), ".local/state/herdr-claude-view");
if (process.argv.includes("--token")) {
  console.error("--token is gone: other processes can read a command line. Set HERDR_CLAUDE_VIEW_TOKEN or HERDR_CLAUDE_VIEW_STATE.");
  process.exit(2);
}
const token = process.env.HERDR_CLAUDE_VIEW_TOKEN || readFileSync(join(state, "mobile-token"), "utf8").trim();
const turns = Number(arg("turns") ?? 3);
const auth = { authorization: `Bearer ${token}` };
const originAt = process.argv.indexOf("--origin");
const next = process.argv[originAt + 1];
const origin = originAt < 0 ? undefined : next && !next.startsWith("--") ? next : new URL(url).origin;

const short = (s: string | null | undefined, n = 70) => (s ?? "").replace(/\s+/g, " ").slice(0, n);
const age = (ms: number) => (ms ? `${Math.round((Date.now() - ms) / 60000)}m` : "?");
const opLine = (o: Op) =>
  o.op === "result" ? `  result ${o.isError ? "(error) " : ""}${short(o.text, 50)}` : `  ${o.block.kind} ${short("text" in o.block ? o.block.text : "name" in o.block ? o.block.name : "", 60)}`;

function printAgents(agents: AgentSummary[]) {
  console.log(`\n== agents (${agents.length})`);
  for (const a of agents)
    console.log(
      `${a.unread ? "•" : " "}${a.pinned ? "📌" : " "} ${a.terminal.padEnd(5)} ${a.state.padEnd(7)} ${(a.kind ?? "").padEnd(10)} ${age(a.since).padStart(5)} ${a.chat ? "chat" : "    "} ${short(a.title, 40).padEnd(40)} | ${short(a.space, 20)} / ${short(a.tab, 20)}${a.parent ? ` ← ${a.parent}` : ""}\n${" ".repeat(40)}${short(a.msg ?? a.preview, 100)}`,
    );
}

// Bun's WebSocket takes headers as an extension; React Native's sets Origin on its own.
const ws = new WebSocket(`${url.replace(/^http/, "ws")}/m/ws`, (origin ? { headers: { origin } } : undefined) as any);
if (origin) console.log(`Origin: ${origin}`);
let watched: string | undefined = arg("watch");
let gotAgents = false;
let done = false;

ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token, client: { name: "mobile-smoke", version: "0" } }));
ws.onclose = (e) => {
  console.log(`\nsocket closed: ${e.code} ${e.reason}`);
  if (!done) process.exit(1);
};
ws.onmessage = async (e) => {
  const f = JSON.parse(String(e.data)) as ServerFrame;
  switch (f.type) {
    case "hello":
      return console.log(`hello: protocol ${f.protocol}, machine ${f.machine}, server ${f.server}`);
    case "denied":
      return console.log(`denied: ${f.reason}`);
    case "agents": {
      if (gotAgents) return console.log(`(agents update: ${f.agents.length})`);
      gotAgents = true;
      printAgents(f.agents);
      watched ??= f.agents.find((a) => a.chat)?.terminal;
      if (!watched) return finish("no chat-capable agent to watch");
      console.log(`\n== watching ${watched} (last ${turns} turns)`);
      return ws.send(JSON.stringify({ type: "watch", terminal: watched, turns }));
    }
    case "session":
      return console.log(`session ${f.sessionId} cwd=${f.cwd}${f.guess ? " (guessed)" : ""}`);
    case "meta":
      return console.log(`meta: title="${short(f.meta.title)}" state=${f.meta.state} input=${JSON.stringify(f.meta.input)} prompt=${JSON.stringify(f.meta.prompt)}`);
    case "unavailable":
      return finish(`unavailable: ${f.reason}`);
    case "ops": {
      console.log(`ops reset=${f.reset} count=${f.ops.length} earlier=${f.earlier}`);
      for (const o of f.ops.slice(0, 12)) console.log(opLine(o));
      if (f.ops.length > 12) console.log(`  … ${f.ops.length - 12} more`);
      if (f.reset) await pageBack(f.earlier ?? null);
      return;
    }
  }
};

async function pageBack(cursor: string | null) {
  let pages = 0;
  let ops = 0;
  while (cursor && pages < 1000) {
    const r = await fetch(`${url}/m/t/${watched}/history?before=${encodeURIComponent(cursor)}&turns=${turns}`, { headers: auth });
    if (!r.ok) return finish(`history: ${r.status} ${await r.text()}`);
    const p = (await r.json()) as OpsPage;
    if (pages === 0) {
      console.log(`history page 1: ${p.ops.length} ops, earlier=${p.earlier}`);
      for (const o of p.ops.slice(0, 6)) console.log(opLine(o));
    }
    pages++;
    ops += p.ops.length;
    cursor = p.earlier;
  }
  const bad = await fetch(`${url}/m/t/${watched}/history?before=999999.1`, { headers: auth });
  console.log(`paged back to the start: ${pages} pages, ${ops} ops; a stale cursor gives ${bad.status} ${await bad.text()}`);
  const screen = await fetch(`${url}/m/t/${watched}/screen`, { headers: auth });
  const s = (await screen.json()) as { text: string; cols: number; rows: number };
  console.log(`screen: ${s.cols}x${s.rows}, ${s.text.split("\n").length} lines`);
  setTimeout(() => finish("ok"), 1500); // let a meta frame or two arrive
}

function finish(why: string) {
  console.log(`\n${why}`);
  done = true;
  ws.close();
  setTimeout(() => process.exit(why === "ok" ? 0 : 1), 100);
}

import { describe, expect, it } from "vitest";

import { BridgeConnection, newTerminalResult } from "./bridge";
import type { ConnectionSink } from "./connection";

const sink: ConnectionSink = { status: () => {}, agents: () => {}, sidebar: () => {}, session: () => {}, ops: () => {}, meta: () => {}, unavailable: () => {} };

type Call = { url: string; method?: string; body?: unknown };

function bridge(answer: (call: Call) => Promise<Response>) {
  const calls: Call[] = [];
  const conn = new BridgeConnection({
    url: "http://100.1.2.3:7842/",
    token: "tok",
    client: { name: "test", version: "0" },
    sink,
    deps: {
      fetch: (url, init) => {
        const call = { url: String(url), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined };
        calls.push(call);
        return answer(call);
      },
      openSocket: () => ({}) as never,
      now: () => 0,
      random: () => 0,
      setTimeout: () => 0,
      clearTimeout: () => {},
    },
  });
  return { conn, calls };
}

const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("starting a terminal on the bridge", () => {
  it("posts the space, and the Run line and name only when given", async () => {
    const { conn, calls } = bridge(() => json(200, { terminal: "t21" }));
    expect(await conn.newTerminal("sp-1")).toEqual({ ok: true, terminal: "t21" });
    expect(await conn.newTerminal("sp-1", { run: "claude", name: "dev" })).toEqual({ ok: true, terminal: "t21" });
    expect(calls).toEqual([
      { url: "http://100.1.2.3:7842/m/terminals", method: "POST", body: { space: "sp-1" } },
      { url: "http://100.1.2.3:7842/m/terminals", method: "POST", body: { space: "sp-1", run: "claude", name: "dev" } },
    ]);
  });

  it("passes the bridge's reason for a refusal on", async () => {
    const { conn } = bridge(() => json(404, { ok: false, reason: "No such open space" }));
    expect(await conn.newTerminal("sp-x")).toEqual({ ok: false, reason: "No such open space" });
  });

  it("says the bridge is too old when it has no such route", async () => {
    const { conn } = bridge(() => Promise.resolve(new Response("Not Found", { status: 404 })));
    expect(await conn.newTerminal("sp-1")).toEqual({ ok: false, reason: expect.stringMatching(/too old/) });
  });

  it("says why when the bridge can't be reached", async () => {
    const { conn } = bridge(() => Promise.reject(new Error("socket closed")));
    expect(await conn.newTerminal("sp-1")).toEqual({ ok: false, reason: "Cannot reach the bridge (socket closed)" });
  });

  it("reads the answer strictly", () => {
    expect(newTerminalResult({ terminal: "t3" })).toEqual({ ok: true, terminal: "t3" });
    expect(newTerminalResult({ ok: false, reason: "" })).toEqual({ ok: false, reason: "Herdr didn't start the terminal." });
    expect(newTerminalResult({ terminal: "" }).ok).toBe(false);
    expect(newTerminalResult(null).ok).toBe(false);
  });
});

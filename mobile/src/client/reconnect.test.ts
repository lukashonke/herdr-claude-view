import { describe, expect, it } from "vitest";

import { BridgeConnection, closeReason, HELLO_TIMEOUT_MS, PING_INTERVAL_MS, PONG_TIMEOUT_MS, socketUrl, type SocketLike } from "./bridge";
import type { ConnectionSink, ConnectionStatus } from "./connection";
import type { ClientFrame, ServerFrame } from "./protocol";
import { BACKOFF_MAX_MS, backoffDelay, step, type LinkState } from "./reconnect";

const env = { now: 1000, random: 0.5 };

describe("backoffDelay", () => {
  it("grows exponentially with jitter between half and all of the step, capped", () => {
    expect(backoffDelay(1, 0)).toBe(250);
    expect(backoffDelay(1, 1)).toBe(500);
    expect(backoffDelay(2, 0)).toBe(500);
    expect(backoffDelay(4, 0.5)).toBe(3000);
    expect(backoffDelay(30, 1)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelay(30, 0)).toBe(BACKOFF_MAX_MS / 2);
  });
});

describe("step", () => {
  it("start -> connecting -> online", () => {
    let r = step({ phase: "stopped" }, { type: "start" }, env);
    expect(r.state).toEqual({ phase: "connecting", attempt: 0 });
    expect(r.effects).toEqual([{ type: "open" }]);
    r = step(r.state, { type: "hello", machine: "mac", server: "1", features: [] }, env);
    expect(r.state).toMatchObject({ phase: "online", machine: "mac", since: 1000 });
  });

  it("failed tries back off further each time; a timer opens again", () => {
    let s: LinkState = { phase: "connecting", attempt: 0 };
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      const lost = step(s, { type: "lost", reason: "refused" }, env);
      expect(lost.state.phase).toBe("waiting");
      const sched = lost.effects.find((e) => e.type === "schedule");
      delays.push(sched?.type === "schedule" ? sched.ms : -1);
      const t = step(lost.state, { type: "timer" }, env);
      expect(t.effects).toEqual([{ type: "open" }]);
      s = t.state;
    }
    expect(delays).toEqual([375, 750, 1500, 3000]);
  });

  it("losing a good link retries fast, from attempt 1", () => {
    const r = step({ phase: "online", machine: "m", server: "s", features: [], since: 0 }, { type: "lost", reason: "x" }, env);
    expect(r.state).toMatchObject({ phase: "waiting", attempt: 1, retryAt: 1000 + 375 });
    expect(r.effects).toEqual([{ type: "close" }, { type: "schedule", ms: 375 }]);
  });

  it("wake while waiting skips the timer; wake while online probes", () => {
    const w = step({ phase: "waiting", attempt: 5, retryAt: 9e9, reason: "x" }, { type: "wake" }, env);
    expect(w.state).toEqual({ phase: "connecting", attempt: 5 });
    expect(w.effects).toEqual([{ type: "cancelTimer" }, { type: "open" }]);
    const o = step({ phase: "online", machine: "m", server: "s", features: [], since: 0 }, { type: "wake" }, env);
    expect(o.effects).toEqual([{ type: "probe" }]);
  });

  it("wake while connecting does not open a second socket", () => {
    const r = step({ phase: "connecting", attempt: 2 }, { type: "wake" }, env);
    expect(r.effects).toEqual([]);
  });

  it("denied is final until stop", () => {
    let r = step({ phase: "connecting", attempt: 0 }, { type: "denied", reason: "bad token" }, env);
    expect(r.state).toEqual({ phase: "denied", reason: "bad token" });
    for (const ev of [{ type: "wake" }, { type: "timer" }, { type: "lost", reason: "x" }, { type: "start" }] as const) {
      expect(step(r.state, ev, env).state).toBe(r.state);
    }
    r = step(r.state, { type: "stop" }, env);
    expect(r.state).toEqual({ phase: "stopped" });
  });

  it("stop cancels the timer and closes", () => {
    const r = step({ phase: "waiting", attempt: 1, retryAt: 0, reason: "" }, { type: "stop" }, env);
    expect(r.effects).toEqual([{ type: "cancelTimer" }, { type: "close" }]);
  });
});

// ------------------------------------------------------------------ BridgeConnection with fakes

class FakeSocket implements SocketLike {
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onerror: SocketLike["onerror"] = null;
  onclose: SocketLike["onclose"] = null;
  sent: ClientFrame[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  // test helpers
  open() {
    this.onopen?.({});
  }
  frame(f: ServerFrame) {
    this.onmessage?.({ data: JSON.stringify(f) });
  }
  drop(reason = "", code = 1006) {
    this.onclose?.({ code, reason });
  }
}

function harness(fetchImpl: typeof fetch = () => Promise.reject(new Error("no http in this test"))) {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const sockets: FakeSocket[] = [];
  const statuses: ConnectionStatus[] = [];
  const agents: unknown[] = [];
  const sink: ConnectionSink = {
    status: (s) => statuses.push(s),
    agents: (a) => agents.push(a),
    sidebar: () => {},
    session: () => {},
    ops: () => {},
    meta: () => {},
    unavailable: () => {},
  };
  const conn = new BridgeConnection({
    url: "http://100.1.2.3:7841/",
    token: "tok",
    client: { name: "test", version: "0" },
    sink,
    deps: {
      openSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      fetch: fetchImpl,
      now: () => now,
      random: () => 0,
      setTimeout: (fn, ms) => {
        const id = ++seq;
        timers.set(id, { at: now + ms, fn });
        return id;
      },
      clearTimeout: (id) => void timers.delete(id as number),
    },
  });
  /** Advance the fake clock, firing due timers in order. */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = end;
  };
  const last = () => sockets[sockets.length - 1]!;
  const hello = (s = last()) => {
    s.open();
    s.frame({ type: "hello", protocol: 1, machine: "mac", server: "0.1" });
  };
  return { conn, sockets, statuses, agents, advance, last, hello };
}

describe("BridgeConnection", () => {
  it("builds the socket URL from the pairing URL", () => {
    expect(socketUrl("http://100.1.2.3:7841/")).toBe("ws://100.1.2.3:7841/m/ws");
    expect(socketUrl("https://box.tail.ts.net")).toBe("wss://box.tail.ts.net/m/ws");
  });
  it("keeps a bracketed IPv6 host as it is", () => {
    expect(socketUrl("http://[::1]:7842/")).toBe("ws://[::1]:7842/m/ws");
  });


  it("authenticates with the first frame and goes online on hello", () => {
    const h = harness();
    h.conn.start();
    expect(h.last().url).toBe("ws://100.1.2.3:7841/m/ws");
    h.last().open();
    expect(h.last().sent[0]).toEqual({ type: "auth", token: "tok", client: { name: "test", version: "0" } });
    h.last().frame({ type: "hello", protocol: 1, machine: "mac", server: "0.1" });
    expect(h.statuses.map((s) => s.kind)).toEqual(["connecting", "online"]);
    h.last().frame({ type: "agents", agents: [] });
    expect(h.agents).toHaveLength(1);
  });

  it("reports what the bridge can do, and nothing for a bridge before 0.4.0", () => {
    const h = harness();
    h.conn.start();
    h.last().open();
    h.last().frame({ type: "hello", protocol: 1, machine: "mac", server: "0.4", features: ["pictures", "terminals"] });
    expect(h.statuses.at(-1)).toMatchObject({ kind: "online", features: ["pictures", "terminals"] });
    h.last().drop("network");
    h.advance(60_000);
    h.hello();
    expect(h.statuses.at(-1)).toMatchObject({ kind: "online", features: [] });
  });

  it("re-sends every watch after a reconnect, and unwatch only when the last holder releases", () => {
    const h = harness();
    const a = h.conn.watch("t1", 5);
    h.conn.start();
    h.hello();
    expect(h.last().sent.filter((f) => f.type === "watch")).toEqual([{ type: "watch", terminal: "t1", turns: 5 }]);

    const b = h.conn.watch("t1");
    h.conn.watch("t2");
    expect(h.last().sent.filter((f) => f.type === "watch")).toHaveLength(2); // t1 not sent twice

    h.last().drop("network");
    expect(h.conn.state.phase).toBe("waiting");
    h.advance(500);
    expect(h.sockets).toHaveLength(2);
    h.hello();
    expect(h.last().sent.filter((f) => f.type === "watch").map((f) => (f.type === "watch" ? f.terminal : ""))).toEqual(["t1", "t2"]);

    a();
    a(); // releasing twice is harmless
    expect(h.last().sent.some((f) => f.type === "unwatch")).toBe(false);
    b();
    expect(h.last().sent.filter((f) => f.type === "unwatch")).toEqual([{ type: "unwatch", terminal: "t1" }]);
  });

  it("gives up on a try without hello and backs off", () => {
    const h = harness();
    h.conn.start();
    h.last().open();
    h.advance(HELLO_TIMEOUT_MS);
    expect(h.conn.state).toMatchObject({ phase: "waiting", attempt: 1, reason: "The bridge did not answer" });
    expect(h.last().closed).toBe(true);
  });

  it("pings while online and drops a link that stops answering", () => {
    const h = harness();
    h.conn.start();
    h.hello();
    h.advance(PING_INTERVAL_MS);
    expect(h.last().sent.at(-1)).toEqual({ type: "ping" });
    h.last().frame({ type: "pong" });
    h.advance(PING_INTERVAL_MS);
    expect(h.conn.state.phase).toBe("online");
    h.advance(PONG_TIMEOUT_MS); // second ping went unanswered
    expect(h.conn.state).toMatchObject({ phase: "waiting", reason: "The bridge stopped answering" });
  });

  it("reconnectNow skips the backoff wait", () => {
    const h = harness();
    h.conn.start();
    h.last().drop();
    h.last().drop(); // a late duplicate close from the same socket changes nothing
    expect(h.conn.state.phase).toBe("waiting");
    h.conn.reconnectNow();
    expect(h.sockets).toHaveLength(2);
    expect(h.conn.state.phase).toBe("connecting");
  });

  it("stays down after a denied frame and close 4001, as the bridge sends them", () => {
    const h = harness();
    h.conn.start();
    h.last().open();
    h.last().frame({ type: "denied", reason: "token rotated" });
    expect(h.statuses.at(-1)?.kind).not.toBe("denied");
    h.last().drop("denied", 4001);
    expect(h.statuses.at(-1)).toEqual({ kind: "denied", reason: "token rotated" });
    h.advance(60_000);
    h.conn.reconnectNow();
    expect(h.sockets).toHaveLength(1);
  });

  it("treats close code 4001 as denied even without a denied frame", () => {
    const h = harness();
    h.conn.start();
    h.last().open();
    h.last().drop("", 4001);
    expect(h.statuses.at(-1)?.kind).toBe("denied");
    h.advance(60_000);
    expect(h.sockets).toHaveLength(1);
  });

  it("retries after 4002 (auth timeout) and 4003 (too many connections) with a growing backoff, though a denied frame comes first", () => {
    const h = harness();
    h.conn.start();
    h.last().open();
    h.last().frame({ type: "denied", reason: "no auth frame in time" });
    h.last().drop("auth timeout", 4002);
    expect(h.conn.state).toMatchObject({ phase: "waiting", attempt: 1, reason: "The bridge didn't get this phone's key in time" });
    h.advance(backoffDelay(1, 0));
    expect(h.sockets).toHaveLength(2);
    h.last().open();
    h.last().frame({ type: "denied", reason: "at most 4 connections at once" });
    h.last().drop("busy", 4003);
    expect(h.conn.state).toMatchObject({ phase: "waiting", attempt: 2, reason: "The bridge has too many connections open" });
    h.advance(backoffDelay(2, 0) - 1);
    expect(h.sockets).toHaveLength(2);
    h.advance(1);
    expect(h.sockets).toHaveLength(3);
    h.hello();
    expect(h.statuses.at(-1)?.kind).toBe("online");
  });

  it("sends over a draft only when asked, and clears the draft through its own endpoint", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const h = harness(async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ ok: true, working: false }), { status: 200 });
    });
    await h.conn.send("t1", "hi");
    await h.conn.send("t1", "hi", { overDraft: true });
    await h.conn.send("t1", "", { attachments: ["a1", "a2"] });
    await h.conn.clearDraft("t1");
    expect(calls).toEqual([
      { url: "http://100.1.2.3:7841/m/t/t1/send", body: { text: "hi" } },
      { url: "http://100.1.2.3:7841/m/t/t1/send", body: { text: "hi", overDraft: true } },
      { url: "http://100.1.2.3:7841/m/t/t1/send", body: { text: "", attachments: ["a1", "a2"] } },
      { url: "http://100.1.2.3:7841/m/t/t1/clear-draft", body: {} },
    ]);
  });

  it("watches again when history answers 409, so the bridge sends a fresh reset batch", async () => {
    const h = harness(async () => new Response(JSON.stringify({ ok: false, reason: "The session changed" }), { status: 409 }));
    h.conn.start();
    h.hello();
    h.conn.watch("t1", 3);
    h.last().sent.length = 0;
    await expect(h.conn.history("t1", "cur")).rejects.toMatchObject({ status: 409 });
    expect(h.last().sent).toEqual([{ type: "watch", terminal: "t1", turns: 3 }]);
  });

  it("words a failed socket plainly, and shows only reasons the bridge sent", () => {
    // React Native: code 1006 and the network library's text.
    expect(closeReason({ code: 1006, reason: "unexpected end of stream on http://127.0.0.1:7843/..." }, true)).toBe("Lost the connection to the bridge");
    expect(closeReason({ code: 1006, reason: "Failed to connect to /100.76.1.2:7841" }, false)).toBe("Can't reach the bridge");
    expect(closeReason({ code: 1001, reason: "server shutting down" }, true)).toBe("The bridge closed the connection: server shutting down");
    expect(closeReason({}, true)).toBe("Lost the connection to the bridge");
    const h = harness();
    h.conn.start();
    h.last().drop("unexpected end of stream", 1006);
    expect(h.conn.state).toMatchObject({ phase: "waiting", reason: "Can't reach the bridge" });
  });

  it("stop closes the socket and no timer reopens it", () => {
    const h = harness();
    h.conn.start();
    h.hello();
    h.conn.stop();
    expect(h.last().closed).toBe(true);
    h.advance(120_000);
    expect(h.sockets).toHaveLength(1);
    expect(h.statuses.at(-1)).toEqual({ kind: "idle" });
  });
});

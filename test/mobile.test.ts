import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Inbox, isUnread, peek, plain, summarize, whereOf, type HerdrTerminal } from "../src/agents.ts";
import { canonicalIp, ensureToken, hostsFor, listenAddresses, listenSpec, phoneAddress, readToken, refuseMobile, refuseOrigin, savedListen, saveListen, sameToken } from "../src/auth.ts";
import { plainGate, plainSendResult } from "../src/input.ts";
import { Mobile, parseAllow, type MobileSocketData } from "../src/mobile.ts";
import type { Op } from "../src/parse.ts";
import type { AgentSummary, ServerFrame } from "../src/protocol.ts";
import { claudeDirs, configDirOf, liveSession, newestTranscript, projectSlug } from "../src/resolve.ts";
import { foreign, PORT } from "../src/server.ts";
import { pageOps } from "../src/session.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "hcv-"));
const req = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  new Request(`http://127.0.0.1:${PORT}${path}`, { ...init, headers });

describe("auth", () => {
  test("the token is made once, 0600, and replaced on rotate", () => {
    const dir = tmp();
    expect(readToken(dir)).toBeNull();
    const a = ensureToken(dir);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(statSync(join(dir, "mobile-token")).mode & 0o777).toBe(0o600);
    expect(ensureToken(dir)).toBe(a);
    const b = ensureToken(dir, true);
    expect(b).not.toBe(a);
    expect(readToken(dir)).toBe(b);
  });

  const hosts = hostsFor(["127.0.0.1", "100.64.0.7", "::1"], PORT);
  const m = (h: Record<string, string>) => req("/m/health", { host: `127.0.0.1:${PORT}`, ...h });

  test("the hosts /m/ answers to: every listen address with the port, and localhost", () => {
    expect([...hosts]).toEqual([`127.0.0.1:${PORT}`, `100.64.0.7:${PORT}`, `[::1]:${PORT}`, `localhost:${PORT}`]);
  });

  test("/m/ HTTP needs the token, one of our Hosts, and no Origin at all", () => {
    const token = "secret-token";
    const ok = { authorization: `Bearer ${token}` };
    expect(refuseMobile(m({}), token, hosts)?.status).toBe(401);
    expect(refuseMobile(m({ authorization: "Bearer wrong" }), token, hosts)?.status).toBe(401);
    expect(refuseMobile(m({ authorization: `Bearer ${token}x` }), token, hosts)?.status).toBe(401);
    expect(refuseMobile(m({ ...ok, origin: "http://evil.example" }), token, hosts)?.status).toBe(403);
    // Even the app's own WebSocket Origin is refused on HTTP: its fetch never sends one.
    expect(refuseMobile(m({ ...ok, origin: `http://127.0.0.1:${PORT}` }), token, hosts)?.status).toBe(403);
    expect(refuseMobile(m(ok), null, hosts)?.status).toBe(503);
    expect(refuseMobile(m(ok), token, hosts)).toBeNull();
    expect(refuseMobile(m({ ...ok, host: `100.64.0.7:${PORT}` }), token, hosts)).toBeNull();
    // DNS rebinding: a page on evil.example resolved to our address still sends its own Host.
    expect(refuseMobile(m({ ...ok, host: `evil.example:${PORT}` }), token, hosts)?.status).toBe(421);
    expect(refuseMobile(m({ ...ok, host: `10.0.2.2:${PORT}` }), token, hosts)?.status).toBe(421);
    expect(refuseMobile(m({ ...ok, host: "127.0.0.1:9999" }), token, hosts)?.status).toBe(421);
    expect(sameToken("a", "a")).toBe(true);
    expect(sameToken("a", "ab")).toBe(false);
  });

  test("the WebSocket upgrade also accepts the Origin React Native sends: http://<Host>", () => {
    const ws = (h: Record<string, string>) => refuseOrigin(m(h), hosts, true)?.status ?? 200;
    expect(ws({})).toBe(200);
    expect(ws({ origin: `http://127.0.0.1:${PORT}` })).toBe(200);
    expect(ws({ host: `100.64.0.7:${PORT}`, origin: `http://100.64.0.7:${PORT}` })).toBe(200);
    expect(ws({ host: `100.64.0.7:${PORT}`, origin: `http://127.0.0.1:${PORT}` })).toBe(403); // not its own Host
    expect(ws({ origin: `https://127.0.0.1:${PORT}` })).toBe(403);
    expect(ws({ origin: "null" })).toBe(403);
    expect(ws({ host: `evil.example:${PORT}`, origin: `http://evil.example:${PORT}` })).toBe(421);
  });

  test("/api/ keeps its Host and Origin checks", () => {
    expect(foreign(req("/api/health", { host: `127.0.0.1:${PORT}` }))).toBeNull();
    expect(foreign(req("/api/health", { host: `100.64.0.7:${PORT}` }))?.status).toBe(421);
    expect(foreign(req("/api/health", { host: `127.0.0.1:${PORT}`, origin: "http://evil.example" }))?.status).toBe(403);
  });

  test("listening: 127.0.0.1 always, extra addresses added once", () => {
    expect(listenAddresses("", false).addresses).toEqual(["127.0.0.1"]);
    expect(listenAddresses(" ::1, 127.0.0.1,::1 ", false).addresses).toEqual(["127.0.0.1", "::1"]);
  });

  test("listening: loopback and Tailscale only, never every interface", () => {
    const ok = listenAddresses("100.64.0.7,100.127.255.1,fd7a:115c:a1e0::53,[FD7A:115C:A1E0:0::1],127.0.0.2", false);
    expect(ok).toEqual({ addresses: ["127.0.0.1", "100.64.0.7", "100.127.255.1", "fd7a:115c:a1e0::53", "fd7a:115c:a1e0::1", "127.0.0.2"], problems: [], errors: [] });
    for (const wildcard of ["0.0.0.0", "::", "0:0:0:0:0:0:0:0", "[::]", "::ffff:0.0.0.0"]) {
      for (const insecure of [false, true]) {
        const r = listenAddresses(wildcard, insecure);
        expect(r.addresses).toEqual(["127.0.0.1"]);
        expect(r.errors[0]).toContain("listens on every network");
      }
    }
    for (const garbage of ["my-mac.local", "localhost", "100.64.0.7:80", "fe80::1%en0", "1.2.3"])
      expect(listenAddresses(garbage, true).errors[0]).toContain("is not an IP address");
    // A LAN address (or one just outside Tailscale's ranges) only when asked for.
    for (const lan of ["192.168.1.20", "100.128.0.1", "100.63.255.255", "fd7a:115c:a1e1::1"]) {
      expect(listenAddresses(lan, false).errors[0]).toContain("HERDR_CLAUDE_VIEW_LISTEN_INSECURE=1");
      expect(listenAddresses(lan, true)).toEqual({ addresses: ["127.0.0.1", canonicalIp(lan)!], problems: [], errors: [] });
    }
  });

  test("listening: the saved setting is used unless the environment names one", () => {
    const dir = mkdtempSync(join(tmpdir(), "hcv-listen-"));
    const env = process.env.HERDR_CLAUDE_VIEW_LISTEN;
    try {
      delete process.env.HERDR_CLAUDE_VIEW_LISTEN;
      expect(savedListen(dir)).toBe("");
      expect(listenSpec(dir)).toBe("");
      saveListen(dir, "100.64.0.7");
      expect(savedListen(dir)).toBe("100.64.0.7");
      expect(listenAddresses(listenSpec(dir), false).addresses).toEqual(["127.0.0.1", "100.64.0.7"]);
      // Set in the environment, even to nothing, it wins: a dev bridge stays on 127.0.0.1.
      process.env.HERDR_CLAUDE_VIEW_LISTEN = "";
      expect(listenSpec(dir)).toBe("");
      process.env.HERDR_CLAUDE_VIEW_LISTEN = "::1";
      expect(listenSpec(dir)).toBe("::1");
      delete process.env.HERDR_CLAUDE_VIEW_LISTEN;
      saveListen(dir, "");
      expect(listenSpec(dir)).toBe("");
    } finally {
      if (env === undefined) delete process.env.HERDR_CLAUDE_VIEW_LISTEN;
      else process.env.HERDR_CLAUDE_VIEW_LISTEN = env;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("pair links the Tailscale address first", () => {
    expect(phoneAddress(["127.0.0.1"])).toBe("127.0.0.1");
    expect(phoneAddress(["127.0.0.1", "::1", "192.168.1.20", "100.64.0.7"])).toBe("100.64.0.7");
    expect(phoneAddress(["127.0.0.1", "::1", "192.168.1.20"])).toBe("192.168.1.20");
  });

  test("two pair runs at once agree on the first token", async () => {
    const dir = tmp();
    const script = join(dir, "pair.ts");
    writeFileSync(script, `import { ensureToken } from ${JSON.stringify(join(import.meta.dir, "../src/auth.ts"))};\nconsole.log(ensureToken(process.argv[2]));`);
    const runs = Array.from({ length: 8 }, () => Bun.spawn([process.execPath, script, join(dir, "state")], { stdout: "pipe" }));
    const tokens = await Promise.all(runs.map((p) => new Response(p.stdout).text()));
    expect(new Set(tokens.map((t) => t.trim())).size).toBe(1);
    expect(readToken(join(dir, "state"))).toBe(tokens[0]!.trim());
  });
});

describe("the /m/ server", () => {
  const dir = tmp();
  const token = ensureToken(dir);
  const live = (address: string, name: string | null = null): HerdrTerminal => ({
    address,
    name,
    state: "live",
    cwd: "/Users/demo/shop",
    turn: 3,
    labels: { "herdr.seen": "2", where: "shop / checkout" },
    status: { app: "claude-code", state: "working" },
  });
  // No hc here: an inbox with two agents. Their names don't exist in any real herdr, so even a
  // write that got through would only fail.
  const shell = (address: string, status: HerdrTerminal["status"] = null): HerdrTerminal => ({ ...live(address), status });
  const terminals = [
    live("hcv-test-nowhere-1"),
    live("hcv-test-nowhere-2", "hcv-test-nowhere-named"),
    shell("hcv-test-nowhere-shell"),
    shell("hcv-test-nowhere-shell-ok"),
    shell("hcv-test-nowhere-codex", { app: "codex", state: "blocked", kind: "permission" }),
  ];
  const inbox = {
    subscribe: (fn: (a: AgentSummary[]) => void) => (fn(terminals.map((t) => summarize(t, null, null))), () => {}),
    find: async (id: string) => terminals.find((t) => t.address === id || t.name === id) ?? null,
    ready: async () => {},
    onChange: () => () => {},
    terminal: (id: string) => terminals.find((t) => t.address === id),
    isLoaded: true,
  } as unknown as Inbox;
  const log: string[] = [];
  const mobile = new Mobile({ stateDir: dir, inbox, sidebar: { subscribe: () => () => {} }, writeAllow: ["hcv-test-nowhere-named", "hcv-test-nowhere-shell-ok", "hcv-test-nowhere-codex"], log: (l) => log.push(l) });
  let server: ReturnType<typeof Bun.serve>;
  let base = "";
  beforeAll(() => {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      routes: mobile.routes(),
      websocket: {
        open: (ws) => mobile.open(ws as any),
        close: (ws) => mobile.close(ws as any),
        message: (ws, m) => mobile.message(ws as any, m),
      },
    } as Bun.ServeOptions & { routes: object; websocket: Bun.WebSocketHandler<MobileSocketData> });
    base = `127.0.0.1:${server.port}`;
    mobile.listenOn(["127.0.0.1"], server.port!);
  });
  afterAll(() => {
    server.stop(true);
  });

  const auth = { authorization: `Bearer ${token}` };

  test("health needs the token", async () => {
    expect((await fetch(`http://${base}/m/health`)).status).toBe(401);
    expect((await fetch(`http://${base}/m/health`, { headers: { ...auth, host: "evil.example" } })).status).toBe(421);
    expect((await fetch(`http://${base}/m/health`, { headers: { ...auth, origin: "https://evil.example" } })).status).toBe(403);
    const r = await fetch(`http://${base}/m/health`, { headers: auth });
    expect(await r.json()).toMatchObject({ ok: true, protocol: 1 });
  });

  const socket = (first: unknown, headers?: Record<string, string>) =>
    new Promise<{ frames: ServerFrame[]; code: number }>((resolve) => {
      const ws = new WebSocket(`ws://${base}/m/ws`, { headers } as any);
      const frames: ServerFrame[] = [];
      ws.onopen = () => ws.send(JSON.stringify(first));
      ws.onmessage = (e) => {
        frames.push(JSON.parse(String(e.data)));
        if (frames.some((f) => f.type === "agents")) ws.close();
      };
      ws.onclose = (e) => resolve({ frames, code: e.code });
    });

  test("the socket wants the token in its first frame", async () => {
    const bad = await socket({ type: "auth", token: "nope", client: { name: "t", version: "0" } });
    expect(bad.frames).toEqual([{ type: "denied", reason: "wrong token" }]);
    expect(bad.code).toBe(4001);
    expect((await socket({ type: "watch", terminal: "t1" })).frames[0]?.type).toBe("denied");
    const ok = await socket({ type: "auth", token, client: { name: "t", version: "0" } });
    expect(ok.frames.map((f) => f.type)).toEqual(["hello", "agents"]);
    expect(ok.frames[0]).toMatchObject({ type: "hello", protocol: 1, features: ["pictures", "terminals", "app", "spaces", "manage"] });
    const health = await fetch(`http://${base}/m/health`, { headers: auth });
    expect(await health.json()).toMatchObject({ ok: true, protocol: 1, features: ["pictures", "terminals", "app", "spaces", "manage"] });
    const rn = await socket({ type: "auth", token, client: { name: "t", version: "0" } }, { origin: `http://${base}` });
    expect(rn.frames.map((f) => f.type)).toEqual(["hello", "agents"]);
    const upgrade = (origin: string) =>
      fetch(`http://${base}/m/ws`, {
        headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", origin },
      }).then((r) => r.status);
    expect(await upgrade("http://evil.example")).toBe(403);
  });

  test("writes outside the allowlist are refused before anything runs, and logged", async () => {
    log.length = 0;
    for (const action of ["send", "interrupt", "keys", "answer", "seen"]) {
      const r = await fetch(`http://${base}/m/t/hcv-test-nowhere-1/${action}`, { method: "POST", headers: auth, body: JSON.stringify({ text: "SECRET-MESSAGE", keys: ["enter"], option: "1.x" }) });
      expect(r.status).toBe(403);
    }
    expect(log).toHaveLength(5);
    expect(log[0]).toMatch(/^\d{4}-.+Z write hcv-test-nowhere-1 send: refused: writes to this terminal are not allowed here$/);
    expect(log.join("\n")).not.toContain("SECRET"); // never the text
    // Allowed by name: past the allowlist, into the action's own checks.
    const keys = await fetch(`http://${base}/m/t/hcv-test-nowhere-2/keys`, { method: "POST", headers: auth, body: JSON.stringify({ keys: ["rm -rf /"] }) });
    expect(keys.status).toBe(400);
    expect((await fetch(`http://${base}/m/t/hcv-test-nowhere-3/keys`, { method: "POST", headers: auth })).status).toBe(404);
    expect((await fetch(`http://${base}/m/t/bad id!/keys`, { method: "POST", headers: auth })).status).toBe(400);
  });

  test("send also reaches terminals without Claude: allowlist first, then herdr's guards", async () => {
    const send = (id: string) =>
      fetch(`http://${base}/m/t/${id}/send`, { method: "POST", headers: auth, body: JSON.stringify({ text: "echo hello" }) }).then(async (r) => [r.status, (await r.json()) as { ok: boolean; reason?: string }] as const);
    expect(await send("hcv-test-nowhere-shell")).toEqual([403, { ok: false, reason: "writes to this terminal are not allowed here" }]);
    // Blocked by its own report: refused before anything is typed.
    expect(await send("hcv-test-nowhere-codex")).toEqual([409, { ok: false, reason: "The program is waiting for an answer in the terminal" }]);
    // Allowed and not blocked: handed to hc, which can't find this made-up terminal.
    const [status, body] = await send("hcv-test-nowhere-shell-ok");
    expect([status, body.ok]).toEqual([409, false]);
    // Other agent-only writes still refuse a shell.
    expect((await fetch(`http://${base}/m/t/hcv-test-nowhere-shell-ok/interrupt`, { method: "POST", headers: auth })).status).toBe(404);
  });

  test("the allowlist setting", () => {
    expect(parseAllow("")).toEqual([]);
    expect(parseAllow(" t7, hcv-test ,")).toEqual(["t7", "hcv-test"]);
  });
});

describe("sending to programs other than Claude Code", () => {
  test("the gate before typing: live and not blocked", () => {
    expect(plainGate(null)).toEqual({ ok: false, reason: "Can't reach this terminal" });
    expect(plainGate({ state: "finished" })).toEqual({ ok: false, reason: "This terminal has ended" });
    expect(plainGate({ state: "live", status: null })).toEqual({ ok: true, working: false });
    expect(plainGate({ state: "live", status: { state: "working" } })).toEqual({ ok: true, working: true });
    expect(plainGate({ state: "live", status: { state: "blocked" } }).ok).toBe(false);
  });

  test("what hc send answered", () => {
    const ok = { ok: true as const, working: false };
    const err = (kind: string, code = 1) => ({ code, out: "", err: JSON.stringify({ error: { kind, message: `hc: ${kind}` } }) });
    expect(plainSendResult({ code: 0, out: "{}", err: "" }, ok)).toBe(ok);
    expect(plainSendResult({ code: 9, out: "", err: "" }, ok)).toEqual({ ok: false, reason: "The program is waiting for an answer in the terminal" });
    expect(plainSendResult(err("blocked"), ok)).toEqual({ ok: false, reason: "The program is waiting for an answer in the terminal" });
    expect(plainSendResult(err("not_found"), ok)).toEqual({ ok: false, reason: "This terminal has ended" });
    expect(plainSendResult(err("unavailable"), ok)).toEqual({ ok: false, reason: "hc: unavailable" });
    // A timeout may come after the paste: unconfirmed, so the app doesn't send it again.
    expect(plainSendResult({ code: null, out: "", err: "" }, ok)).toEqual({ ok: false, reason: expect.stringContaining("may be there already"), unconfirmed: true });
    expect(plainSendResult({ code: 143, out: "", err: "" }, ok)).toMatchObject({ ok: false, unconfirmed: true });
  });
});

describe("paging", () => {
  const user = (n: number): Op => ({ op: "block", block: { kind: "user", id: `u${n}`, text: `prompt ${n}`, images: 0 } });
  const text = (n: number): Op => ({ op: "block", block: { kind: "text", id: `a${n}`, text: `answer ${n}` } });
  const result = (n: number): Op => ({ op: "result", id: `r${n}`, text: "ok", isError: false });
  // A preamble (no prompt), then four turns.
  const ops: Op[] = [text(0), user(1), text(1), user(2), result(2), text(2), { op: "block", block: { kind: "command", id: "c3", name: "/model", args: "opus" } }, user(4), text(4)];

  test("pages are whole turns, newest first, back to the start", () => {
    const first = pageOps(ops, ops.length, 2);
    expect(first.ops.map((o) => (o.op === "block" ? o.block.id : o.id))).toEqual(["c3", "u4", "a4"]);
    const second = pageOps(ops, first.start, 2);
    expect(second.ops.map((o) => (o.op === "block" ? o.block.id : o.id))).toEqual(["u1", "a1", "u2", "r2", "a2"]);
    const last = pageOps(ops, second.start, 2);
    expect(last).toEqual({ ops: [text(0)], start: 0 });
    expect(pageOps(ops, ops.length, 100).ops).toEqual(ops);
    expect(pageOps([], 0, 5)).toEqual({ ops: [], start: 0 });
  });
});

describe("Claude config folders", () => {
  const home = tmp();
  for (const d of [".claude", ".claude-personal", ".claude-work/projects"]) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(home, ".claude-notes"), "a file, not a folder");
  writeFileSync(join(home, ".claude.json"), "{}");
  const custom = join(tmp(), "elsewhere");
  mkdirSync(custom);

  test("every ~/.claude* folder, and $CLAUDE_CONFIG_DIR", () => {
    expect(claudeDirs(home, "")).toEqual([".claude", ".claude-personal", ".claude-work"].map((d) => join(home, d)));
    expect(claudeDirs(home, custom)).toContain(custom);
  });

  test("a running session is found in whichever folder has its pid file", () => {
    const pid = 4_000_001; // above any real pid, so its environment can't be read: every folder is searched
    const cwd = "/Users/demo/shop";
    mkdirSync(join(home, ".claude-personal/sessions"), { recursive: true });
    writeFileSync(join(home, ".claude-personal/sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: "s-1", cwd, startedAt: 5 }));
    expect(liveSession(pid, claudeDirs(home, ""))).toEqual({
      path: join(home, ".claude-personal/projects", projectSlug(cwd), "s-1.jsonl"),
      sessionId: "s-1",
      cwd,
      guess: false,
      at: 5,
    });
    expect(liveSession(pid + 1, claudeDirs(home, ""))).toBeNull();
  });

  test("a session id that isn't a plain id is never joined into a path", () => {
    const pid = 4_000_002;
    mkdirSync(join(home, ".claude-work/sessions"), { recursive: true });
    for (const sessionId of ["../../../etc/passwd", "a/b", "", "x".repeat(65)]) {
      writeFileSync(join(home, ".claude-work/sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: "/x" }));
      expect(liveSession(pid, claudeDirs(home, ""))).toBeNull();
    }
  });

  test("the config folder comes from the environment, not the command line", () => {
    const argv = "claude --append-system-prompt CLAUDE_CONFIG_DIR=/tmp/evil";
    expect(configDirOf(argv, `${argv} PATH=/bin CLAUDE_CONFIG_DIR=/Users/demo/.claude-work TERM=xterm`, "/Users/demo")).toBe("/Users/demo/.claude-work");
    expect(configDirOf(argv, `${argv} PATH=/bin TERM=xterm`, "/Users/demo")).toBe("/Users/demo/.claude");
    expect(configDirOf("claude", "claude HOME=/Users/demo CLAUDE_CONFIG_DIR=/Users/demo/My Claude", "/Users/demo")).toBe("/Users/demo/My Claude");
    // No environment (another user's process), or a command line that changed meanwhile.
    expect(configDirOf(argv, argv, "/Users/demo")).toBeNull();
    expect(configDirOf("claude", "node x CLAUDE_CONFIG_DIR=/tmp/evil", "/Users/demo")).toBeNull();
  });

  test("the guess takes the newest transcript across folders", () => {
    const cwd = "/Users/demo/api";
    const old = join(home, ".claude/projects", projectSlug(cwd));
    const recent = join(home, ".claude-work/projects", projectSlug(cwd));
    mkdirSync(old, { recursive: true });
    mkdirSync(recent, { recursive: true });
    writeFileSync(join(old, "old.jsonl"), "");
    writeFileSync(join(recent, "new.jsonl"), "");
    utimesSync(join(old, "old.jsonl"), new Date(1000), new Date(1000));
    expect(newestTranscript(cwd, claudeDirs(home, ""))).toMatchObject({ sessionId: "new", guess: true, path: join(recent, "new.jsonl") });
  });
});

describe("inbox", () => {
  const t = (over: Partial<HerdrTerminal>): HerdrTerminal => ({ address: "t7", state: "live", cwd: "/Users/demo/shop", turn: 4, labels: {}, status: { app: "claude-code", state: "done" }, ...over });

  test("unread: a turn ended after the one the person saw; never while working", () => {
    expect(isUnread(t({ labels: { "herdr.seen": "4" } }))).toBe(false);
    expect(isUnread(t({ labels: { "herdr.seen": "3" } }))).toBe(true);
    expect(isUnread(t({ labels: {} }))).toBe(true);
    expect(isUnread(t({ labels: { "herdr.seen": "3" }, status: { app: "claude-code", state: "working" } }))).toBe(false);
    expect(isUnread(t({ labels: { "herdr.seen": "3" }, status: { app: "claude-code", state: "blocked", kind: "permission" } }))).toBe(true);
  });

  test("a summary from herdr's facts and the transcript", () => {
    const s = summarize(
      t({ labels: { where: "shop / checkout fix", "herdr.pinned": "1", "herdr.seen": "4", "herdr.space": "s-shop", "herdr.tab": "tb-checkout" }, parent: "t2", status_ms: 99, created_ms: 1_700_000_000_123, status: { app: "claude-code", state: "blocked", kind: "permission", msg: "approve Bash" } }),
      { path: "/x.jsonl", sessionId: "s", cwd: "/Users/demo/shop", guess: false },
      { title: "Checkout discount", preview: "Done." },
    );
    expect(s).toEqual({
      terminal: "t7",
      program: "claude-code",
      chat: true,
      title: "Checkout discount",
      space: "shop",
      spaceId: "s-shop",
      tab: "checkout fix",
      tabId: "tb-checkout",
      cwd: "/Users/demo/shop",
      state: "blocked",
      kind: "permission",
      msg: "approve Bash",
      since: 99,
      parent: "t2",
      started: 1_700_000_000_123,
      unread: false,
      pinned: true,
      preview: "Done.",
    });
    const bare = summarize(t({ status: { app: "codex", state: "thinking" } }), null, null);
    expect([bare.title, bare.state, bare.chat, bare.space, bare.started]).toEqual(["shop", "unknown", true, null, 0]) // a new agent: an empty chat;
    expect(whereOf(t({ labels: { where: "a / b / c" } }))).toEqual({ space: "a", tab: "b / c" });
  });

  test("events update the followed terminals", () => {
    const inbox = new Inbox();
    inbox.line({ seq: 1, channel: null, terminals: [t({}), t({ address: "t8", state: "finished" })] });
    expect(inbox.terminal("t8")).toBeUndefined();
    inbox.line({ method: "event", params: { type: "status", terminal: "t7", seq: 2, data: { status: { app: "claude-code", state: "working" }, status_ms: 5 } } });
    inbox.line({ method: "event", params: { type: "turn", terminal: "t7", seq: 3, data: { state: "done", turn: 9 } } });
    inbox.line({ method: "event", params: { type: "labels", terminal: "t7", seq: 4, data: { labels: { "herdr.seen": "9" } } } });
    expect(inbox.terminal("t7")).toMatchObject({ state: "live", turn: 9, status_ms: 5, status: { state: "working" }, labels: { "herdr.seen": "9" } });
    inbox.line({ method: "heartbeat", params: { seq: 4 } });
    inbox.line({ method: "event", params: { type: "finished", terminal: "t7", seq: 5, data: {} } });
    expect(inbox.terminal("t7")).toBeUndefined();
  });

  test("peek: title and last reply, read again only from where it stopped", () => {
    const path = join(tmp(), "s.jsonl");
    const line = (o: object) => `${JSON.stringify(o)}\n`;
    writeFileSync(
      path,
      line({ type: "ai-title", aiTitle: "Checkout bug" }) +
        line({ type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "## Found it\nThe **discount** was `0`." }] } }) +
        line({ type: "assistant", uuid: "a2", isSidechain: true, message: { content: [{ type: "text", text: "a subagent's words" }] } }),
    );
    expect(peek(path)).toMatchObject({ title: "Checkout bug", preview: "Found it The discount was 0." });
    appendFileSync(path, line({ type: "custom-title", customTitle: "Discount fix" }) + '{"type":"assistant","uuid":"a3","message":{"content":[{"type":"te');
    expect(peek(path)).toMatchObject({ title: "Discount fix", preview: "Found it The discount was 0." });
    appendFileSync(path, 'xt","text":"Fixed."}]}}\n');
    expect(peek(path)?.preview).toBe("Fixed.");
    expect(peek(join(tmp(), "missing.jsonl"))).toBeNull();
  });

  test("plain previews are one line of at most 160 characters", () => {
    expect(plain("| a | b |\n|---|---|\n[link](http://x) and *em*")).toBe("a b ---  --- link and *em*".replace(/\s+/g, " "));
    const long = plain("word ".repeat(100));
    expect(long.length).toBe(160);
    expect(long.endsWith("…")).toBe(true);
  });
});

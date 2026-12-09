import { beforeEach, describe, expect, it } from "vitest";

import { RequestError } from "@/client/connection";
import type { Block, Op } from "@/client/protocol";
import { applyOps, emptySession, prependPage, withInfo, withMeta, withWatchStart } from "./session";
import { getSession, holdSession, KEEP_UNHELD_SESSIONS, loadEarlier, resetLiveData, sessionsStore, storeSink } from "./stores";

const user = (id: string, text = id): Block => ({ kind: "user", id, text, images: 0 });
const text = (id: string, t = id): Block => ({ kind: "text", id, text: t });
const tool = (id: string): Block => ({ kind: "tool", id, name: "Bash", input: { command: "ls" } });
const b = (block: Block): Op => ({ op: "block", block });
const r = (id: string, t = "ok", isError = false): Op => ({ op: "result", id, text: t, isError });
const ids = (s: { blocks: readonly Block[] }) => s.blocks.map((x) => x.id);

describe("applyOps", () => {
  it("appends blocks in order and records results by tool id", () => {
    const s = applyOps(emptySession, { reset: true, ops: [b(user("u1")), b(tool("t1")), r("t1", "files"), b(text("a1"))], earlier: "c1" });
    expect(ids(s)).toEqual(["u1", "t1", "a1"]);
    expect(s.results.t1).toEqual({ text: "files", isError: false });
    expect(s.earlier).toBe("c1");
    expect(s.loaded).toBe(true);
    expect(s.pos.get("a1")).toBe(2);
  });

  it("replaces a block that arrives again with the same id instead of duplicating it", () => {
    let s = applyOps(emptySession, { reset: true, ops: [b(text("a1", "draft"))] });
    s = applyOps(s, { reset: false, ops: [b(text("a1", "final")), b(text("a2"))] });
    expect(ids(s)).toEqual(["a1", "a2"]);
    expect(s.blocks[0]).toMatchObject({ text: "final" });
  });

  it("drops everything on reset, including results, and takes the new cursor", () => {
    let s = applyOps(emptySession, { reset: true, ops: [b(tool("t1")), r("t1")], earlier: "old" });
    s = applyOps(s, { reset: true, ops: [b(user("u9"))], earlier: null });
    expect(ids(s)).toEqual(["u9"]);
    expect(s.results).toEqual({});
    expect(s.earlier).toBeNull();
  });

  it("keeps the cursor on a live (non-reset) frame", () => {
    let s = applyOps(emptySession, { reset: true, ops: [b(user("u1"))], earlier: "c1" });
    s = applyOps(s, { reset: false, ops: [b(text("a1"))] });
    expect(s.earlier).toBe("c1");
  });

  it("marks failed tool results", () => {
    const s = applyOps(emptySession, { reset: true, ops: [b(tool("t1")), r("t1", "exit 1", true)] });
    expect(s.results.t1?.isError).toBe(true);
  });

  it("does not mutate the previous state", () => {
    const s1 = applyOps(emptySession, { reset: true, ops: [b(user("u1"))] });
    const s2 = applyOps(s1, { reset: false, ops: [b(text("a1"))] });
    expect(ids(s1)).toEqual(["u1"]);
    expect(ids(s2)).toEqual(["u1", "a1"]);
    expect(s2.version).toBeGreaterThan(s1.version);
  });
});

describe("prependPage", () => {
  it("puts older blocks first, skips ones already held, and moves the cursor", () => {
    const s = applyOps(emptySession, { reset: true, ops: [b(user("u2")), b(text("a2"))], earlier: "c1" });
    const p = prependPage(s, { ops: [b(user("u1")), b(tool("t1")), r("t1", "x"), b(user("u2"))], earlier: null });
    expect(ids(p)).toEqual(["u1", "t1", "u2", "a2"]);
    expect(p.pos.get("a2")).toBe(3);
    expect(p.results.t1?.text).toBe("x");
    expect(p.earlier).toBeNull();
  });
});

describe("withInfo / withMeta", () => {
  it("a new session clears the blocks but keeps the latest meta", () => {
    const meta = { title: "T", state: "working" as const, input: { ok: true as const, working: true }, prompt: null };
    let s = applyOps(emptySession, { reset: true, ops: [b(user("u1"))] });
    s = withMeta(s, meta);
    s = withInfo(s, { sessionId: "s2", cwd: "/x", guess: false });
    expect(s.blocks).toEqual([]);
    expect(s.loaded).toBe(false);
    expect(s.meta).toBe(meta);
    expect(s.info?.sessionId).toBe("s2");
  });
});

describe("watching again", () => {
  const info = { sessionId: "s1", cwd: "/x", guess: false };
  // The chat holds u1..u4 (u1, u2 paged in earlier; the cursor reaches before u1).
  const held = () => {
    let s = withInfo(emptySession, info);
    s = applyOps(s, { reset: true, ops: [b(user("u3")), b(user("u4"))], earlier: "7.20" });
    return prependPage(s, { ops: [b(user("u1")), b(user("u2"))], earlier: "7.10" });
  };

  it("the same session's info keeps what the chat holds", () => {
    const s = withInfo(held(), info);
    expect(ids(s)).toEqual(["u1", "u2", "u3", "u4"]);
    expect(s.loaded).toBe(true);
  });

  it("a reset batch that overlaps keeps the older blocks and the further cursor", () => {
    const s = applyOps(withInfo(held(), info), { reset: true, ops: [b(user("u3")), b(user("u4")), b(text("a5"))], earlier: "7.20" });
    expect(ids(s)).toEqual(["u1", "u2", "u3", "u4", "a5"]);
    expect(s.earlier).toBe("7.10");
  });

  it("takes the batch's cursor when the bridge's session generation changed", () => {
    const s = applyOps(held(), { reset: true, ops: [b(user("u4")), b(text("a5"))], earlier: "9.30" });
    expect(ids(s)).toEqual(["u1", "u2", "u3", "u4", "a5"]);
    expect(s.earlier).toBe("9.30");
  });

  it("replaces everything when the batch doesn't overlap (a gap, or another session)", () => {
    const s = applyOps(held(), { reset: true, ops: [b(user("u9"))], earlier: "7.40" });
    expect(ids(s)).toEqual(["u9"]);
    expect(s.earlier).toBe("7.40");
  });

  it("a meta from before the watch is not fresh until the next one arrives", () => {
    const meta = { title: "T", state: "blocked" as const, input: { ok: false as const, reason: "dialog" }, prompt: null };
    let s = withMeta(held(), meta);
    expect(s.metaFresh).toBe(true);
    s = withWatchStart(s);
    expect(s.metaFresh).toBe(false);
    expect(s.meta).toBe(meta);
    expect(withMeta(s, { ...meta, state: "done" }).metaFresh).toBe(true);
  });
});

describe("session memory", () => {
  beforeEach(() => resetLiveData());

  it("keeps a held session, and only the last few that no screen holds", () => {
    const terms = Array.from({ length: KEEP_UNHELD_SESSIONS + 2 }, (_, i) => `t${i}`);
    const releases = terms.map((t) => {
      storeSink.ops(t, { reset: true, ops: [b(user(`${t}u`))], earlier: null });
      return holdSession(t);
    });
    const keepHeld = holdSession("t0"); // a second screen holds t0
    releases.forEach((r) => r());
    const left = Object.keys(sessionsStore.getState().byTerminal).sort();
    // t0 is still held; of the rest, the last KEEP_UNHELD_SESSIONS let go stay.
    expect(left).toEqual(["t0", ...terms.slice(-KEEP_UNHELD_SESSIONS)].sort());
    keepHeld();
  });
});

describe("sessions store + sink", () => {
  beforeEach(() => resetLiveData());

  it("routes frames to the right terminal", () => {
    storeSink.ops("t1", { reset: true, ops: [b(user("u1"))], earlier: "c" });
    storeSink.ops("t2", { reset: true, ops: [b(user("v1"))], earlier: null });
    storeSink.unavailable("t3", "no transcript");
    expect(ids(getSession("t1"))).toEqual(["u1"]);
    expect(ids(getSession("t2"))).toEqual(["v1"]);
    expect(getSession("t3").unavailable).toBe("no transcript");
  });

  it("loadEarlier pages backwards once at a time and stops at the start", async () => {
    storeSink.ops("t1", { reset: true, ops: [b(user("u3"))], earlier: "c2" });
    const calls: string[] = [];
    const pages: Record<string, { ops: Op[]; earlier: string | null }> = {
      c2: { ops: [b(user("u2"))], earlier: "c1" },
      c1: { ops: [b(user("u1"))], earlier: null },
    };
    const fetchPage = async (before: string) => {
      calls.push(before);
      return pages[before]!;
    };
    const first = loadEarlier("t1", fetchPage);
    await loadEarlier("t1", fetchPage); // ignored: a page is already loading
    await first;
    await loadEarlier("t1", fetchPage);
    await loadEarlier("t1", fetchPage); // ignored: start reached
    expect(calls).toEqual(["c2", "c1"]);
    expect(ids(getSession("t1"))).toEqual(["u1", "u2", "u3"]);
  });

  it("loadEarlier discards a page that lands after a reset", async () => {
    storeSink.ops("t1", { reset: true, ops: [b(user("u3"))], earlier: "c2" });
    let release!: () => void;
    const p = loadEarlier("t1", () => new Promise((res) => (release = () => res({ ops: [b(user("old"))], earlier: null }))));
    storeSink.ops("t1", { reset: true, ops: [b(user("new"))], earlier: "n1" });
    release();
    await p;
    expect(ids(getSession("t1"))).toEqual(["new"]);
    expect(getSession("t1").history.loading).toBe(false);
  });

  it("loadEarlier keeps the error for the UI", async () => {
    storeSink.ops("t1", { reset: true, ops: [], earlier: "c" });
    await loadEarlier("t1", async () => {
      throw new Error("offline");
    });
    expect(getSession("t1").history).toEqual({ loading: false, error: "offline", busy: false });
    expect(sessionsStore.getState().byTerminal.t1?.earlier).toBe("c");
  });

  it("loadEarlier shows no error when the session changed under the cursor (409)", async () => {
    storeSink.ops("t1", { reset: true, ops: [], earlier: "c" });
    await loadEarlier("t1", async () => {
      throw new RequestError("The session changed", 409);
    });
    expect(getSession("t1").history).toEqual({ loading: false, error: null, busy: false });
  });

  it("loadEarlier marks a 503 (the bridge's session limit) as busy, keeps the cursor, and retries cleanly", async () => {
    storeSink.ops("t1", { reset: true, ops: [], earlier: "c" });
    await loadEarlier("t1", async () => {
      throw new RequestError("Too many sessions are open on this computer; try again soon", 503);
    });
    expect(getSession("t1").history).toEqual({ loading: false, error: null, busy: true });
    expect(getSession("t1").earlier).toBe("c");
    await loadEarlier("t1", async () => ({ ops: [b(user("old"))], earlier: null }));
    expect(getSession("t1").history).toEqual({ loading: false, error: null, busy: false });
    expect(getSession("t1").earlier).toBeNull();
  });
});

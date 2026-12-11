import { describe, expect, it } from "vitest";

import { answered, ARRIVE_MS, canStart, check, IDLE, readRun, runLine, started } from "./newTerminal";

describe("a new terminal", () => {
  it("goes from Start to the bridge's id to arriving in the list", () => {
    let l = started(1000);
    expect(l.phase).toBe("starting");
    l = answered(l, { ok: true, id: "t9" });
    expect(l).toEqual({ phase: "waiting", id: "t9", at: 1000, slow: false });
    expect(check(l, () => false, 2000)).toBe(l);
    expect(check(l, (id) => id === "t9", 2000)).toEqual({ phase: "arrived", id: "t9" });
  });

  it("says why when the bridge refuses", () => {
    expect(answered(started(0), { ok: false, reason: "No such space" })).toEqual({ phase: "failed", reason: "No such space" });
    expect(answered(started(0), { ok: false, reason: "" })).toMatchObject({ phase: "failed" });
  });

  it("keeps waiting for a started terminal past the timeout, only saying it is slow, and opens it when it comes", () => {
    const waiting = answered(started(0), { ok: true, id: "t9" });
    expect(check(waiting, () => false, ARRIVE_MS - 1)).toBe(waiting);
    const slow = check(waiting, () => false, ARRIVE_MS + 1);
    expect(slow).toEqual({ phase: "waiting", id: "t9", at: 0, slow: true });
    expect(check(slow, () => false, 10 * ARRIVE_MS)).toBe(slow);
    expect(check(slow, (id) => id === "t9", 10 * ARRIVE_MS)).toEqual({ phase: "arrived", id: "t9" });
  });

  it("never offers Start again once the bridge has started the terminal", () => {
    expect(canStart(IDLE)).toBe(true);
    const asked = started(0);
    expect(canStart(asked)).toBe(false);
    const waiting = answered(asked, { ok: true, id: "t9" });
    expect(canStart(waiting)).toBe(false);
    expect(canStart(check(waiting, () => false, 10 * ARRIVE_MS))).toBe(false);
    expect(canStart(answered(asked, { ok: false, reason: "Not connected" }))).toBe(true);
  });

  it("takes a slow answer after the timeout, and waits on from Start", () => {
    const slow = check(started(0), () => false, ARRIVE_MS + 1);
    expect(slow).toEqual({ phase: "starting", at: 0, slow: true });
    expect(answered(slow, { ok: true, id: "t9" })).toEqual({ phase: "waiting", id: "t9", at: 0, slow: true });
    expect(answered(slow, { ok: false, reason: "No such space" })).toEqual({ phase: "failed", reason: "No such space" });
  });

  it("ignores an answer to a launch that isn't asking", () => {
    const failed = answered(started(0), { ok: false, reason: "x" });
    expect(answered(failed, { ok: true, id: "t9" })).toBe(failed);
  });

  it("sends the Run line trimmed, or none", () => {
    expect(runLine("  claude  ")).toBe("claude");
    expect(runLine("   ")).toBeUndefined();
    expect(runLine("x".repeat(1200))).toHaveLength(1000);
    expect(runLine("cd web\nnpm run dev\r\n")).toBe("cd web npm run dev");
    expect(readRun(42)).toBe("");
    expect(readRun("claude")).toBe("claude");
  });

  it("starts idle", () => {
    expect(IDLE.phase).toBe("idle");
  });
});

import { describe, expect, it } from "vitest";

import { answered, ARRIVE_MS, check, IDLE, readRun, runLine, started } from "./newTerminal";

describe("a new terminal", () => {
  it("goes from Start to the bridge's id to arriving in the list", () => {
    let l = started(1000);
    expect(l.phase).toBe("starting");
    l = answered(l, { ok: true, id: "t9" });
    expect(l).toEqual({ phase: "waiting", id: "t9", at: 1000 });
    expect(check(l, () => false, 2000)).toBe(l);
    expect(check(l, (id) => id === "t9", 2000)).toEqual({ phase: "arrived", id: "t9" });
  });

  it("says why when the bridge refuses", () => {
    expect(answered(started(0), { ok: false, reason: "No such space" })).toEqual({ phase: "failed", reason: "No such space" });
    expect(answered(started(0), { ok: false, reason: "" })).toMatchObject({ phase: "failed" });
  });

  it("gives up when the terminal doesn't show up in time, and ignores a late answer", () => {
    const waiting = answered(started(0), { ok: true, id: "t9" });
    expect(check(waiting, () => false, ARRIVE_MS - 1)).toBe(waiting);
    expect(check(waiting, () => false, ARRIVE_MS + 1)).toMatchObject({ phase: "failed" });
    const slow = started(0);
    const gaveUp = check(slow, () => false, ARRIVE_MS + 1);
    expect(gaveUp.phase).toBe("failed");
    expect(answered(gaveUp, { ok: true, id: "t9" })).toBe(gaveUp);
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

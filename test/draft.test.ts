// Text in Claude's input box: the gate's `draft`, sending over it, and clearing it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { clearStep, gateOf, runClear, type ClearIO } from "../src/input.ts";
import { agent, fakeHc, startMobile } from "./helpers.ts";

const rule = "─".repeat(120);
const screen = (box: string[]) => ["⏺ Done.", "", rule, ...box, rule, "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\n");
const claude = (state: string) => ({ state: "live", status: { app: "claude-code", state } });

describe("the gate's draft", () => {
  test("set to the box's text only when it is the one obstacle", () => {
    expect(gateOf(claude("done"), screen(["❯ commit it"]))).toEqual({ ok: false, reason: expect.stringContaining("input box"), draft: "commit it" });
    expect(gateOf(claude("working"), screen(["❯ first line", "  second line"]))).toMatchObject({ draft: "first line\nsecond line" });
    expect((gateOf(claude("idle"), screen([`❯ ${"y".repeat(800)}`])) as { draft: string }).draft).toHaveLength(500);
    // Anything else in the way: no draft, so the app can't offer to send over it.
    expect(gateOf(claude("blocked"), screen(["❯ commit it"]))).not.toHaveProperty("draft");
    expect(gateOf({ state: "live", status: { app: "codex", state: "idle" } }, screen(["❯ commit it"]))).not.toHaveProperty("draft");
    expect(gateOf(claude("done"), [rule, " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n"))).not.toHaveProperty("draft");
    expect(gateOf(claude("done"), screen(["❯ "]))).toEqual({ ok: true, working: false });
    expect(gateOf(claude("done"), screen(['❯ Try "fix lint errors"']))).toEqual({ ok: true, working: false });
  });

  test("overDraft opens it past the box's text, and nothing else", () => {
    expect(gateOf(claude("working"), screen(["❯ commit it"]), true)).toEqual({ ok: true, working: true });
    expect(gateOf(claude("blocked"), screen(["❯ commit it"]), true)).toMatchObject({ ok: false });
    expect(gateOf(claude("done"), "no box on this screen", true)).toMatchObject({ ok: false });
  });
});

describe("clear-draft's decisions", () => {
  test("a grey suggestion: the x replaces it, backspace brings it back, nothing else", () => {
    expect(clearStep("probed", "x")).toEqual({ press: ["backspace"], then: "restored" });
    expect(clearStep("restored", "commit it")).toEqual({ done: { ok: true } });
    expect(clearStep("restored", "")).toEqual({ done: { ok: true } });
  });

  test("typed text: esc esc, then the x test proves the box is empty", () => {
    expect(clearStep("probed", "half typedx")).toEqual({ press: ["esc", "esc"], then: "cleared" });
    expect(clearStep("cleared", "commit it")).toEqual({ press: ["x"], then: "verified" });
    expect(clearStep("verified", "x")).toEqual({ press: ["backspace"], then: "restored" });
    // esc esc did nothing (vim mode, say): the test x is taken out again and it fails.
    expect(clearStep("verified", "half typedxx")).toEqual({ press: ["backspace", "backspace"], then: "undone" });
    expect(clearStep("undone", "half typedx")).toMatchObject({ done: { ok: false } });
  });

  test("a menu instead of the box: one esc, then a failure that says so", () => {
    for (const phase of ["probed", "cleared", "verified", "restored"] as const) expect(clearStep(phase, null)).toEqual({ press: ["esc"], then: "recovered" });
    expect(clearStep("recovered", "commit it")).toEqual({ done: { ok: false, reason: expect.stringContaining("menu") } });
    expect(clearStep("recovered", null)).toEqual({ done: { ok: false, reason: expect.stringContaining("isn't on the screen") } });
  });
});

/** Claude Code's input box as observed with hc keys (src/input.ts): typed text, a suggestion
 *  shown while it is empty, esc esc clearing text or opening Rewind on an empty box. */
function fakeClaude(o: { typed: string; suggestion?: string; escClears?: boolean; working?: boolean }) {
  let typed = o.typed;
  let menu = false;
  let lastEsc = false;
  const pressed: string[][] = [];
  const io: ClearIO = {
    async press(keys) {
      pressed.push(keys);
      for (const k of keys) {
        const doubleEsc = k === "esc" && lastEsc;
        lastEsc = k === "esc" && !doubleEsc;
        if (menu) {
          if (k === "esc") menu = false;
        } else if (k === "backspace") typed = typed.slice(0, -1);
        else if (k.length === 1) typed += k;
        else if (doubleEsc) {
          if (!typed) menu = true; // Rewind
          else if (o.escClears !== false) typed = "";
        }
      }
      return true;
    },
    box: async () => (menu ? null : typed || o.suggestion || ""),
    idle: async () => !o.working,
  };
  return { io, pressed, text: () => typed, menu: () => menu };
}

describe("clearing, against a model of Claude's box", () => {
  test("a suggestion is left alone: two keys, and no Rewind menu", async () => {
    const c = fakeClaude({ typed: "", suggestion: "commit it" });
    expect(await runClear(c.io, "commit it", 0)).toEqual({ ok: true });
    expect(c.pressed).toEqual([["x"], ["backspace"]]);
    expect(c.menu()).toBe(false);
  });

  test("typed text, several lines, is cleared and checked", async () => {
    const c = fakeClaude({ typed: "abc\ndef", suggestion: "commit it" });
    expect(await runClear(c.io, "abc\ndef", 0)).toEqual({ ok: true });
    expect(c.pressed).toEqual([["x"], ["esc", "esc"], ["x"], ["backspace"]]);
    expect(c.text()).toBe("");
  });

  test("text that esc esc doesn't clear is reported, and the test x taken out", async () => {
    const c = fakeClaude({ typed: "abc", escClears: false });
    expect(await runClear(c.io, "abc", 0)).toMatchObject({ ok: false, reason: expect.stringContaining("couldn't be cleared") });
    expect(c.text()).toBe("abc"); // the person's text, as it was
  });

  test("Claude started working: no esc is pressed", async () => {
    const c = fakeClaude({ typed: "abc", working: true });
    expect(await runClear(c.io, "abc", 0)).toEqual({ ok: false, reason: "Claude started working; nothing was cleared" });
    expect(c.pressed).toEqual([["x"], ["backspace"]]);
    expect(c.text()).toBe("abc");
  });
});

describe("over HTTP", () => {
  const T = "hcv-test-nowhere-draft";
  const hc = fakeHc();
  let m: Awaited<ReturnType<typeof startMobile>>;
  beforeAll(async () => {
    m = await startMobile([agent(T, { status: { app: "claude-code", state: "done" } })], { writeAllow: [T] });
  });
  afterAll(() => {
    m.stop();
    hc.restore();
  });
  const on = (state: string, box: string) => {
    hc.set(`get.${T}`, { address: T, ...claude(state) });
    hc.set(`read.${T}`, { text: screen([`❯ ${box}`]) });
    hc.clear();
  };
  const sends = () => hc.calls().filter((c) => c[0] === "send");

  test("send: refused with the draft, sent with overDraft", async () => {
    on("done", "commit it");
    const [status, body] = await m.post(`/m/t/${T}/send`, { text: "run the tests" });
    expect([status, body.draft]).toEqual([409, "commit it"]);
    expect(sends()).toEqual([]);
    expect(await m.post(`/m/t/${T}/send`, { text: "run the tests", overDraft: true })).toEqual([200, { ok: true, working: false }]);
    expect(sends()).toEqual([["send", "--json", "--", T, "run the tests"]]);
    // overDraft is a boolean: anything else is today's behavior.
    expect((await m.post(`/m/t/${T}/send`, { text: "x", overDraft: "yes" }))[0]).toBe(409);
  });

  test("clear-draft: refused without a draft, or while Claude works", async () => {
    on("done", "");
    expect(await m.post(`/m/t/${T}/clear-draft`)).toEqual([409, { ok: false, reason: "Claude's input box is empty" }]);
    on("working", "half typed");
    expect((await m.post(`/m/t/${T}/clear-draft`))[1].reason).toContain("Esc would interrupt it");
    on("blocked", "half typed");
    expect((await m.post(`/m/t/${T}/clear-draft`))[0]).toBe(409);
    expect(hc.calls().filter((c) => c[0] === "keys")).toEqual([]);
  });
});

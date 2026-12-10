import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentsStore, getSession, resetLiveData, sidebarStore, storeSink } from "@/state/stores";
import { DemoConnection } from "./demo";
import { CLAUDE_STARTS_MS, SHELL_ARRIVES_MS, startsClaude } from "./shells";

describe("a terminal started from the phone, in the demo", () => {
  let demo: DemoConnection;
  beforeEach(async () => {
    vi.useFakeTimers();
    resetLiveData();
    demo = new DemoConnection(storeSink, { liveUpdates: false, latencyMs: 1 });
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
  });
  afterEach(() => {
    demo.stop();
    vi.useRealTimers();
  });

  const space = (name: string) => sidebarStore.getState().sidebar!.spaces.find((s) => s.name === name)!;
  const row = (t: string) => agentsStore.getState().byTerminal[t];
  /** The demo answers after its latency: let the clock run until it has. */
  const done = async <T,>(p: Promise<T>): Promise<T> => {
    await vi.advanceTimersByTimeAsync(5);
    return p;
  };

  it("answers with its id at once and lists it as a shell a moment later, in the space's folder", async () => {
    const shop = space("shop");
    const r = await done(demo.newTerminal(shop.id));
    expect(r.ok).toBe(true);
    const id = r.ok ? r.terminal : "";
    expect(row(id)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(SHELL_ARRIVES_MS);
    expect(row(id)).toMatchObject({ program: "shell", chat: false, state: "idle", spaceId: shop.id, cwd: "/Users/demo/shop", title: "shop" });
    const screen = await done(demo.screen(id));
    expect(screen.text).toContain("~/shop % ");
  });

  it("types the Run line, and Claude Code becomes a chat with the first message", async () => {
    const r = await done(demo.newTerminal(space("billing").id, { run: "claude" }));
    const id = r.ok ? r.terminal : "";
    await vi.advanceTimersByTimeAsync(SHELL_ARRIVES_MS);
    expect((await done(demo.screen(id))).text).toContain("% claude");
    await vi.advanceTimersByTimeAsync(CLAUDE_STARTS_MS);
    expect(row(id)).toMatchObject({ program: "claude-code", chat: false });
    const release = demo.watch(id);
    expect((await done(demo.send(id, "Add a test"))).ok).toBe(true);
    expect(row(id)?.chat).toBe(true);
    expect(getSession(id).blocks.some((b) => b.kind === "user" && b.text === "Add a test")).toBe(true);
    release();
  });

  it("refuses a space that isn't open, and a name already running", async () => {
    expect(await done(demo.newTerminal("sp-onboarding"))).toEqual({ ok: false, reason: expect.stringMatching(/isn't open/) });
    const id = space("docs").id;
    expect((await done(demo.newTerminal(id, { name: "dev" }))).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(SHELL_ARRIVES_MS);
    expect(await done(demo.newTerminal(id, { name: "dev" }))).toEqual({ ok: false, reason: expect.stringMatching(/already running/) });
  });

  it("gives two terminals two ids", async () => {
    const id = space("docs").id;
    const [a, b] = await done(Promise.all([demo.newTerminal(id), demo.newTerminal(id)]));
    await vi.advanceTimersByTimeAsync(SHELL_ARRIVES_MS);
    expect(a.ok && b.ok && a.terminal !== b.terminal).toBe(true);
  });

  it("knows a Run line that starts Claude Code", () => {
    expect(startsClaude("claude")).toBe(true);
    expect(startsClaude("  claude --resume")).toBe(true);
    expect(startsClaude("claudette")).toBe(false);
    expect(startsClaude("npm test")).toBe(false);
    expect(startsClaude(undefined)).toBe(false);
  });
});

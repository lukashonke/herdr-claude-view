import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentsStore, connectionStore, getSession, loadEarlier, resetLiveData, sidebarStore, storeSink } from "@/state/stores";
import { demoHoldsFile, DemoConnection } from "./demo";

describe("DemoConnection", () => {
  let demo: DemoConnection;
  beforeEach(() => {
    vi.useFakeTimers();
    resetLiveData();
    demo = new DemoConnection(storeSink, { liveUpdates: false, latencyMs: 1 });
  });
  afterEach(() => {
    demo.stop();
    vi.useRealTimers();
  });

  it("covers every agent state, nesting, unread and pinned rows", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    expect(connectionStore.getState().status.kind).toBe("online");
    const list = agentsStore.getState().list;
    expect(list.length).toBeGreaterThanOrEqual(8);
    expect(new Set(list.map((a) => a.state))).toEqual(new Set(["idle", "working", "done", "blocked", "error", "unknown"]));
    expect(list.some((a) => a.parent)).toBe(true);
    expect(list.some((a) => a.unread)).toBe(true);
    expect(list.some((a) => a.pinned)).toBe(true);
    expect(list.some((a) => !a.chat)).toBe(true);
  });

  it("sends a desktop sidebar with both workspaces, every color and priority, and hibernated spaces", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    const sidebar = sidebarStore.getState().sidebar!;
    expect(sidebar.workspaces).toBe(true);
    expect(new Set(sidebar.spaces.map((s) => s.workspace))).toEqual(new Set(["default", "personal"]));
    expect(new Set(sidebar.spaces.map((s) => s.priority))).toEqual(new Set([-2, -1, 0, 1]));
    expect(new Set(sidebar.spaces.map((s) => s.color)).size).toBe(6);
    expect(sidebar.spaces.some((s) => s.git && s.git.ahead > 0 && s.git.behind > 0)).toBe(true);
    expect(sidebar.hibernated.length).toBeGreaterThanOrEqual(3);
    // Every demo agent in a space points at a space the sidebar has.
    const ids = new Set(sidebar.spaces.map((s) => s.id));
    for (const a of agentsStore.getState().list) if (a.space) expect(ids.has(a.spaceId ?? "")).toBe(true);

    demo.simulate("switch-workspace");
    expect(sidebarStore.getState().sidebar?.current).toBe("personal");
    demo.simulate("no-sidebar");
    expect(sidebarStore.getState().sidebar).toBeNull();
  });

  it("sends the latest turns with a cursor, and pages back to the start", async () => {
    demo.start();
    demo.watch("t3");
    await vi.advanceTimersByTimeAsync(600);
    const first = getSession("t3");
    expect(first.loaded).toBe(true);
    expect(first.earlier).not.toBeNull();
    const before = first.blocks.length;
    for (let i = 0; i < 5 && getSession("t3").earlier; i++) {
      const p = loadEarlier("t3", (c) => demo.history("t3", c));
      await vi.advanceTimersByTimeAsync(10);
      await p;
    }
    expect(getSession("t3").earlier).toBeNull();
    expect(getSession("t3").blocks.length).toBeGreaterThan(before);
    expect(getSession("t3").blocks.some((b) => b.kind === "command")).toBe(true);
  });

  it("the blocked agent has a prompt with 3 options and refuses messages; answering unblocks it", async () => {
    demo.start();
    demo.watch("t1");
    await vi.advanceTimersByTimeAsync(600);
    const meta = getSession("t1").meta!;
    expect(meta.state).toBe("blocked");
    expect(meta.prompt?.options).toHaveLength(3);
    expect(meta.input.ok).toBe(false);

    const sent = demo.send("t1", "hi");
    await vi.advanceTimersByTimeAsync(5);
    expect((await sent).ok).toBe(false);

    const res = demo.answer("t1", { option: "yes" });
    await vi.advanceTimersByTimeAsync(5);
    expect(await res).toEqual({ ok: true });
    // Like the bridge, the dialog closes a moment after the answer was accepted.
    expect(getSession("t1").meta?.prompt).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1600);
    expect(getSession("t1").meta?.prompt).toBeNull();
    await vi.advanceTimersByTimeAsync(4000);
    expect(agentsStore.getState().byTerminal.t1?.state).toBe("done");
    const tool = getSession("t1").blocks.filter((b) => b.kind === "tool").at(-1)!;
    expect(getSession("t1").results[tool.id]?.isError).toBe(false);
  });

  it("a dialog with two questions is answered a step at a time, then reviewed and sent", async () => {
    demo.start();
    demo.watch("t11");
    await vi.advanceTimersByTimeAsync(600);
    const now = () => getSession("t11").meta!.prompt!;
    const answer = async (a: Parameters<typeof demo.answer>[1]) => {
      const res = demo.answer("t11", a);
      await vi.advanceTimersByTimeAsync(5);
      expect(await res).toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(600);
    };
    expect(now().steps?.map((s) => [s.label, s.done])).toEqual([["Cache", false], ["Rollout", false], ["Submit", false]]);
    expect(now().options.slice(0, 3).every((o) => (o.description ?? "").length > 0)).toBe(true);
    expect(now().options.at(-1)).toMatchObject({ input: true });
    await answer({ option: now().options[1]!.id });
    // Multiple choice: ticks, a typed answer, then Next.
    expect(now()).toMatchObject({ title: "Where should it go live first?", confirm: "Next" });
    await answer({ option: now().options[0]!.id });
    await answer({ option: now().options[3]!.id, text: "One canary pod" });
    expect(now().options.map((o) => o.checked)).toEqual([true, false, false, true]);
    expect(now().options[3]!.value).toBe("One canary pod");
    await answer({ move: "next" });
    expect(now()).toMatchObject({ title: "Review your answers", detail: "Cache:  Redis\nRollout:  Staging, One canary pod" });
    // Back to change an answer, and on again.
    await answer({ move: "back" });
    expect(now().title).toBe("Where should it go live first?");
    await answer({ move: "next" });
    await answer({ option: now().options[0]!.id });
    await vi.advanceTimersByTimeAsync(4500);
    expect(agentsStore.getState().byTerminal.t11?.state).toBe("done");
  });

  it("a stale option id is refused", async () => {
    demo.start();
    demo.watch("t11");
    await vi.advanceTimersByTimeAsync(600);
    const res = demo.answer("t11", { option: "1.gone" });
    await vi.advanceTimersByTimeAsync(5);
    expect((await res).ok).toBe(false);
  });

  it("spaces and tabs are renamed and closed", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(600);
    const space = sidebarStore.getState().sidebar!.spaces[0]!;
    const inside = () => Object.values(agentsStore.getState().byTerminal).filter((a) => a.spaceId === space.id);
    const first = inside()[0]!;
    let res = demo.manageTab(first.terminal, { op: "rename", name: "Renamed tab" });
    await vi.advanceTimersByTimeAsync(600);
    expect(await res).toEqual({ ok: true });
    expect(agentsStore.getState().byTerminal[first.terminal]?.tab).toBe("Renamed tab");
    res = demo.manageSpace(space.id, { op: "rename", name: "Renamed" });
    await vi.advanceTimersByTimeAsync(600);
    expect(sidebarStore.getState().sidebar!.spaces[0]!.name).toBe("Renamed");
    res = demo.manageTab(first.terminal, { op: "close" });
    await vi.advanceTimersByTimeAsync(600);
    expect(agentsStore.getState().byTerminal[first.terminal]).toBeUndefined();
    res = demo.manageSpace(space.id, { op: "close" });
    await vi.advanceTimersByTimeAsync(600);
    expect(await res).toEqual({ ok: true });
    expect(sidebarStore.getState().sidebar!.spaces.some((s) => s.id === space.id)).toBe(false);
    expect(inside()).toEqual([]);
    res = demo.manageSpace(space.id, { op: "close" });
    await vi.advanceTimersByTimeAsync(600);
    expect((await res).ok).toBe(false);
  });

  it("the other blocked agent has no readable prompt", async () => {
    demo.start();
    demo.watch("t5");
    await vi.advanceTimersByTimeAsync(600);
    expect(getSession("t5").meta).toMatchObject({ state: "blocked", prompt: null });
  });

  it("agents without a chat view report unavailable", async () => {
    demo.start();
    demo.watch("t6");
    await vi.advanceTimersByTimeAsync(600);
    expect(getSession("t6").unavailable).toMatch(/screen/);
  });

  it("the working agent's session keeps growing", async () => {
    demo.stop();
    demo = new DemoConnection(storeSink, { latencyMs: 1 });
    demo.start();
    demo.watch("t2");
    await vi.advanceTimersByTimeAsync(600);
    const n = getSession("t2").blocks.length;
    await vi.advanceTimersByTimeAsync(3 * 2600);
    expect(getSession("t2").blocks.length).toBeGreaterThan(n);
  });

  it("a sent message shows up and the agent works, then finishes", async () => {
    demo.start();
    demo.watch("t7");
    await vi.advanceTimersByTimeAsync(600);
    const sent = demo.send("t7", "Also index headings");
    await vi.advanceTimersByTimeAsync(5);
    expect(await sent).toEqual({ ok: true, working: false });
    expect(getSession("t7").blocks.at(-1)).toMatchObject({ kind: "user", text: "Also index headings" });
    expect(agentsStore.getState().byTerminal.t7?.state).toBe("working");
    await vi.advanceTimersByTimeAsync(3000);
    expect(agentsStore.getState().byTerminal.t7?.state).toBe("done");
  });
  it("stages offline, denied, empty and crowded inboxes for screenshots", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    demo.simulate("offline");
    expect(connectionStore.getState().status.kind).toBe("offline");
    demo.reconnectNow();
    expect(connectionStore.getState().status.kind).toBe("connecting");
    await vi.advanceTimersByTimeAsync(800);
    expect(connectionStore.getState().status.kind).toBe("online");
    demo.simulate("crowd");
    expect(agentsStore.getState().list.length).toBeGreaterThan(200);
    demo.simulate("empty");
    expect(agentsStore.getState().list).toEqual([]);
    demo.simulate("denied");
    expect(connectionStore.getState().status.kind).toBe("denied");
  });

  it("has a blocked helper, a sign-in wait and a screen-only agent", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    const list = agentsStore.getState().list;
    expect(list.some((a) => a.parent && a.state === "blocked")).toBe(true);
    expect(list.some((a) => a.kind === "auth")).toBe(true);
    expect(list.filter((a) => a.parent === "t2").length).toBe(3);
  });

  it("pages a long session back three times and holds 300+ blocks", async () => {
    demo.start();
    demo.watch("t22");
    await vi.advanceTimersByTimeAsync(600);
    let pages = 1;
    while (getSession("t22").earlier && pages < 10) {
      const p = loadEarlier("t22", (c) => demo.history("t22", c));
      await vi.advanceTimersByTimeAsync(10);
      await p;
      pages++;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(getSession("t22").blocks.length).toBeGreaterThan(300);
  });

  it("a plan approval answers like the bridge and starts the work", async () => {
    demo.start();
    demo.watch("t20");
    await vi.advanceTimersByTimeAsync(600);
    const prompt = getSession("t20").meta!.prompt!;
    expect(prompt.title).toBe("Would you like to proceed?");
    const res = demo.answer("t20", { option: prompt.options[0]!.id });
    await vi.advanceTimersByTimeAsync(5);
    expect(await res).toEqual({ ok: true });
    const again = demo.answer("t20", { option: prompt.options[0]!.id });
    await vi.advanceTimersByTimeAsync(5);
    expect((await again).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(1600);
    expect(getSession("t20").meta).toMatchObject({ state: "working", prompt: null });
  });

  it("text in Claude's input box closes the gate, with the text, until it is cleared", async () => {
    demo.start();
    demo.watch("t21");
    await vi.advanceTimersByTimeAsync(600);
    const gate = getSession("t21").meta!.input;
    expect(gate).toMatchObject({ ok: false, draft: "Also make it accept semicolons as the separator, and add tests for both." });
    expect(gate.ok === false && gate.reason).toMatch(/input box/);
    const k = demo.clearDraft("t21");
    await vi.advanceTimersByTimeAsync(5);
    expect(await k).toEqual({ ok: true });
    expect(getSession("t21").meta!.input).toEqual({ ok: true, working: false });

    demo.watch("t9");
    await vi.advanceTimersByTimeAsync(600);
    const r = demo.interrupt("t9");
    await vi.advanceTimersByTimeAsync(5);
    expect(await r).toEqual({ ok: true });
    expect(getSession("t9").meta!.input.ok).toBe(false);
  });

  it("sends over the text in Claude's input box only when asked to, and submits both together", async () => {
    demo.start();
    demo.watch("t21");
    await vi.advanceTimersByTimeAsync(600);
    const refused = demo.send("t21", " Thanks.");
    await vi.advanceTimersByTimeAsync(5);
    expect(await refused).toMatchObject({ ok: false, draft: "Also make it accept semicolons as the separator, and add tests for both." });
    const sent = demo.send("t21", " Thanks.", { overDraft: true });
    await vi.advanceTimersByTimeAsync(5);
    expect(await sent).toEqual({ ok: true, working: false });
    const users = getSession("t21").blocks.filter((b) => b.kind === "user");
    expect(users.at(-1)).toMatchObject({ text: "Also make it accept semicolons as the separator, and add tests for both. Thanks." });
  });

  it("a grey suggestion survives clearing, and a send over it replaces it", async () => {
    demo.start();
    demo.watch("t8");
    await vi.advanceTimersByTimeAsync(600);
    expect(getSession("t8").meta!.input).toMatchObject({ ok: false, draft: "Commit the benchmark results" });
    const k = demo.clearDraft("t8");
    await vi.advanceTimersByTimeAsync(5);
    expect(await k).toEqual({ ok: true });
    expect(getSession("t8").meta!.input).toMatchObject({ ok: false, draft: "Commit the benchmark results" });
    const sent = demo.send("t8", "Also try 100 MB files", { overDraft: true });
    await vi.advanceTimersByTimeAsync(5);
    expect(await sent).toEqual({ ok: true, working: false });
    const users = getSession("t8").blocks.filter((b) => b.kind === "user");
    expect(users.at(-1)).toMatchObject({ text: "Also try 100 MB files" });
  });

  it("sends to programs other than Claude Code by herdr's rules: typed onto the screen, refused while blocked", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    const sent = demo.send("t6", "run the auth tests");
    await vi.advanceTimersByTimeAsync(5);
    expect(await sent).toEqual({ ok: true, working: false });
    const screen = demo.screen("t6");
    await vi.advanceTimersByTimeAsync(5);
    expect((await screen).text).toContain("› run the auth tests");

    const refused = demo.send("t12", "hello");
    await vi.advanceTimersByTimeAsync(5);
    expect(await refused).toEqual({ ok: false, reason: "The program is waiting for an answer in the terminal" });
  });

  it("uploads pictures with progress, fails every third once, and sends them with or without text", async () => {
    demo.start();
    demo.watch("t7");
    await vi.advanceTimersByTimeAsync(600);
    const file = (n: number) => ({ uri: `file:///demo/${n}.png`, type: "image/png", bytes: 120_000 });
    const progress: number[] = [];
    const first = demo.attach("t7", file(1), (f) => progress.push(f));
    await vi.advanceTimersByTimeAsync(1300);
    const a = await first;
    expect(a).toMatchObject({ ok: true, picture: { type: "image/png", bytes: 120_000 } });
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort());

    const second = demo.attach("t7", file(2));
    const third = demo.attach("t7", file(3));
    await vi.advanceTimersByTimeAsync(1300);
    expect((await second).ok).toBe(true);
    expect(await third).toEqual({ ok: false, reason: "The connection dropped during the upload" });
    const retry = demo.attach("t7", file(3));
    await vi.advanceTimersByTimeAsync(1300);
    const r = await retry;
    expect(r.ok).toBe(true);

    const ids = [a, r].map((x) => (x.ok ? x.picture.id : ""));
    expect(demo.pictureSource(ids[0]!)).toEqual({ uri: "file:///demo/1.png" });
    // It shows sent pictures from the phone's file, so the app's cleanup must leave that file.
    expect(demoHoldsFile(demo, "file:///demo/1.png")).toBe(true);
    expect(demoHoldsFile(demo, "file:///demo/9.png")).toBe(false);
    expect(demoHoldsFile(null, "file:///demo/1.png")).toBe(false);
    const sent = demo.send("t7", "", { attachments: ids });
    await vi.advanceTimersByTimeAsync(5);
    expect(await sent).toEqual({ ok: true, working: false });
    expect(getSession("t7").blocks.at(-1)).toMatchObject({ kind: "user", text: "", images: 2, attachments: ids });
  });

  it("leaves every second picture send in the input box (Enter sends it) and leaves every fourth unconfirmed", async () => {
    demo.start();
    demo.watch("t7");
    await vi.advanceTimersByTimeAsync(600);
    const up = (n: number) => demo.attach("t7", { uri: `file:///demo/${n}.png`, type: "image/png", bytes: 10 });
    const ups = [up(1), up(2)];
    await vi.advanceTimersByTimeAsync(1300);
    const ids = (await Promise.all(ups)).map((x) => (x.ok ? x.picture.id : ""));
    const first = demo.send("t7", "one", { attachments: [ids[0]!] });
    await vi.advanceTimersByTimeAsync(5);
    expect((await first).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);

    const second = demo.send("t7", "two", { attachments: [ids[1]!] });
    await vi.advanceTimersByTimeAsync(5);
    expect(await second).toMatchObject({ ok: false, unsent: true });
    expect(getSession("t7").meta?.input).toMatchObject({ ok: false, draft: "[Image #1] two" });
    const before = getSession("t7").blocks.length;

    const enter = demo.keys("t7", ["enter"]);
    await vi.advanceTimersByTimeAsync(5);
    expect(await enter).toEqual({ ok: true });
    expect(getSession("t7").blocks.slice(before)[0]).toMatchObject({ kind: "user", text: "two", attachments: [ids[1]] });
    await vi.advanceTimersByTimeAsync(3000);

    // The third goes; the fourth goes too, but unconfirmed.
    const third = demo.send("t7", "three", { attachments: [ids[0]!] });
    await vi.advanceTimersByTimeAsync(5);
    expect((await third).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    const fourth = demo.send("t7", "four", { attachments: [ids[0]!] });
    await vi.advanceTimersByTimeAsync(5);
    expect(await fourth).toMatchObject({ ok: false, unconfirmed: true });
    expect(getSession("t7").blocks.filter((b) => b.kind === "user").at(-1)).toMatchObject({ text: "four" });
  });

  it("ends an upload with a reason when the connection stops under it", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    const up = demo.attach("t7", { uri: "file:///a.png", type: "image/png", bytes: 10 });
    await vi.advanceTimersByTimeAsync(300);
    demo.stop();
    await vi.advanceTimersByTimeAsync(1300);
    expect(await up).toEqual({ ok: false, reason: "The connection to the computer was closed" });
  });

  it("refuses pictures the bridge would refuse", async () => {
    demo.start();
    await vi.advanceTimersByTimeAsync(400);
    const big = demo.attach("t7", { uri: "file:///big.jpg", type: "image/jpeg", bytes: 11 * 1024 * 1024 });
    const pdf = demo.attach("t7", { uri: "file:///a.pdf", type: "application/pdf", bytes: 10 });
    const shell = demo.attach("t6", { uri: "file:///a.png", type: "image/png", bytes: 10 });
    const unknown = demo.send("t7", "look", { attachments: ["nope"] }).catch((e: unknown) => e);
    const empty = demo.send("t7", "  ");
    await vi.advanceTimersByTimeAsync(5);
    expect(await big).toEqual({ ok: false, reason: "The picture is bigger than 10 MB" });
    expect((await pdf).ok).toBe(false);
    expect(await shell).toEqual({ ok: false, reason: "Pictures can only go to Claude Code" });
    expect(await unknown).toMatchObject({ status: 404 });
    expect((await empty).ok).toBe(false);
  });

  it("has a desktop-pasted picture and phone pictures in the transcripts, loadable through the app's map", async () => {
    const withMap = new DemoConnection(storeSink, { liveUpdates: false, latencyMs: 1, pictures: { "demo-csv": { uri: "asset:/csv.png" } } });
    withMap.start();
    withMap.watch("t21");
    await vi.advanceTimersByTimeAsync(600);
    const user = getSession("t21").blocks.find((b) => b.kind === "user" && b.images > 0);
    expect(user).toMatchObject({ images: 2, attachments: ["demo-csv"] });
    expect(withMap.pictureSource("demo-csv")).toEqual({ uri: "asset:/csv.png" });
    expect(withMap.pictureSource("demo-gone")).toBeNull();
    withMap.stop();
  });
});

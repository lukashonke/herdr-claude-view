import { describe, expect, it } from "vitest";

import type { AgentSummary } from "../client/protocol";
import { agentsStore, connectionStore, resetLiveData, setAgents, storeSink } from "./stores";

const agent = (terminal: string, patch: Partial<AgentSummary> = {}): AgentSummary => ({
  terminal,
  program: "claude-code",
  chat: true,
  title: `Agent ${terminal}`,
  space: "demo",
  spaceId: null,
  tab: "main",
  cwd: "/tmp/demo",
  state: "idle",
  kind: null,
  msg: null,
  since: 0,
  parent: null,
  unread: false,
  pinned: false,
  preview: null,
  ...patch,
});

describe("setAgents", () => {
  it("keeps the object of an agent whose fields did not change, so its screens skip a render", () => {
    setAgents([agent("t1"), agent("t2")]);
    const before = agentsStore.getState().byTerminal;
    setAgents([agent("t1"), agent("t2", { state: "working", msg: "Running tests" })]);
    const after = agentsStore.getState();
    expect(after.byTerminal.t1).toBe(before.t1);
    expect(after.byTerminal.t2).not.toBe(before.t2);
    expect(after.byTerminal.t2?.state).toBe("working");
    expect(after.list[0]).toBe(before.t1);
  });

  it("follows the frame's order and drops agents that are gone", () => {
    setAgents([agent("t1"), agent("t2")]);
    setAgents([agent("t2")]);
    const st = agentsStore.getState();
    expect(st.list.map((a) => a.terminal)).toEqual(["t2"]);
    expect(st.byTerminal.t1).toBeUndefined();
  });
});

describe("the bridge's features", () => {
  it("are kept while the bridge reconnects and cleared with the connection", () => {
    resetLiveData();
    storeSink.status({ kind: "online", machine: "mac", server: "s", features: ["terminals"], since: 1 });
    expect(connectionStore.getState().features).toEqual(["terminals"]);
    storeSink.status({ kind: "offline", reason: "lost", attempt: 1, retryAt: 2 });
    storeSink.status({ kind: "connecting", attempt: 1 });
    expect(connectionStore.getState().features).toEqual(["terminals"]);
    storeSink.status({ kind: "online", machine: "mac", server: "s", features: [], since: 3 });
    expect(connectionStore.getState().features).toEqual([]);
    storeSink.status({ kind: "online", machine: "mac", server: "s", features: ["pictures"], since: 4 });
    resetLiveData();
    expect(connectionStore.getState().features).toEqual([]);
  });
});

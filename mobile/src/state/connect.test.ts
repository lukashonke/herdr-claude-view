import { beforeEach, describe, expect, it, vi } from "vitest";

// What each built connection did: "start <url>" / "stop <url>".
const log: string[] = [];
vi.mock("expo-application", () => ({ nativeApplicationVersion: "test" }));
vi.mock("expo-network", () => ({ addNetworkStateListener: () => ({ remove() {} }) }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
vi.mock("@/lib/pictureIo", () => ({ uploadFile: () => Promise.reject(new Error("no uploads in this test")) }));
vi.mock("@/features/chat/demoPictures", () => ({ demoPictures: () => ({}) }));
vi.mock("@/client/bridge", () => ({
  BridgeConnection: class {
    constructor(private readonly o: { url: string }) {}
    start() {
      log.push(`start ${this.o.url}`);
    }
    stop() {
      log.push(`stop ${this.o.url}`);
    }
  },
}));
vi.mock("@/client/demo/demo", () => ({
  DemoConnection: class {
    start() {
      log.push("start demo");
    }
    stop() {
      log.push("stop demo");
    }
  },
}));
// Tokens come back when the test says so, to race two switches.
const tokens = new Map<string, (t: string | null) => void>();
vi.mock("./machines", async () => {
  const { create } = await import("zustand");
  return {
    useMachines: create(() => ({
      loaded: true,
      machines: [
        { id: "a", name: "A", url: "http://a:1", addedAt: 0 },
        { id: "b", name: "B", url: "http://b:1", addedAt: 0 },
      ],
      active: null,
    })),
    getToken: (id: string) => new Promise((resolve) => tokens.set(id, resolve)),
  };
});

const { connectTo, getConnection } = await import("./connect");
const { connectionStore } = await import("./stores");

beforeEach(async () => {
  await connectTo(null);
  log.length = 0;
  tokens.clear();
});

describe("connectTo", () => {
  it("a switch made while the first machine's token is read wins: the first never starts", async () => {
    const first = connectTo({ kind: "machine", id: "a" });
    const second = connectTo({ kind: "machine", id: "b" });
    tokens.get("b")!("tok-b");
    await second;
    tokens.get("a")!("tok-a"); // the slow read finishes last
    await first;
    expect(log).toEqual(["start http://b:1"]);
    expect(getConnection()).not.toBeNull();
  });

  it("switching stops the live connection before the next one starts", async () => {
    const a = connectTo({ kind: "machine", id: "a" });
    tokens.get("a")!("tok-a");
    await a;
    await connectTo({ kind: "demo" });
    expect(log).toEqual(["start http://a:1", "stop http://a:1", "start demo"]);
  });

  it("a machine whose token is gone asks to pair again instead of connecting", async () => {
    const a = connectTo({ kind: "machine", id: "a" });
    tokens.get("a")!(null);
    await a;
    expect(log).toEqual([]);
    expect(connectionStore.getState().status).toMatchObject({ kind: "denied" });
  });
});

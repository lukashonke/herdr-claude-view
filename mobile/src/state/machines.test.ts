import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void store.set(k, v),
  deleteItemAsync: async (k: string) => void store.delete(k),
}));

const { getToken, loadMachines, removeMachine, saveMachine, setActive, useMachines } = await import("./machines");

beforeEach(async () => {
  store.clear();
  await loadMachines();
});

describe("machines", () => {
  it("saves a machine with its token, and finds it again after a restart", async () => {
    const m = await saveMachine({ name: "studio", url: "http://100.76.1.2:7841", token: "tok-1" });
    await setActive({ kind: "machine", id: m.id });
    useMachines.setState({ loaded: false, machines: [], active: null });
    await loadMachines();
    expect(useMachines.getState()).toMatchObject({ loaded: true, machines: [{ id: m.id, name: "studio" }], active: { kind: "machine", id: m.id } });
    expect(await getToken(m.id)).toBe("tok-1");
  });

  it("pairing the same address again updates that machine: same id, new name and token, pairedAt moves", async () => {
    vi.useFakeTimers({ now: 1000 });
    const a = await saveMachine({ name: "studio", url: "http://100.76.1.2:7841", token: "tok-1" });
    vi.setSystemTime(2000);
    const b = await saveMachine({ name: "studio (new)", url: "http://100.76.1.2:7841", token: "tok-2" });
    vi.useRealTimers();
    expect(b.id).toBe(a.id);
    expect(b).toMatchObject({ name: "studio (new)", addedAt: 1000, pairedAt: 2000 });
    expect(useMachines.getState().machines).toHaveLength(1);
    expect(await getToken(a.id)).toBe("tok-2");
  });

  it("another address is another machine", async () => {
    await saveMachine({ name: "studio", url: "http://100.76.1.2:7841", token: "tok-1" });
    await saveMachine({ name: "studio", url: "http://100.76.1.3:7841", token: "tok-2" });
    expect(useMachines.getState().machines).toHaveLength(2);
  });

  it("removing the active machine forgets its token and leaves nothing active", async () => {
    const m = await saveMachine({ name: "studio", url: "http://100.76.1.2:7841", token: "tok-1" });
    await setActive({ kind: "machine", id: m.id });
    await removeMachine(m.id);
    expect(useMachines.getState()).toMatchObject({ machines: [], active: null });
    expect(await getToken(m.id)).toBeNull();
  });
});

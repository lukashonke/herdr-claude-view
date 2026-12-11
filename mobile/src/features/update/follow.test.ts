import { describe, expect, it } from "vitest";

import type { Active, Machine } from "@/state/machines";
import { UpdaterFollower, type UpdateTarget } from "./follow";

interface FakeUpdater {
  target: UpdateTarget;
  key: string;
  stopped: boolean;
  stop(): void;
}

function harness() {
  const tokens = new Map<string, string>();
  const created: FakeUpdater[] = [];
  const resets: Active[] = [];
  const follower = new UpdaterFollower<FakeUpdater>({
    token: async (id) => tokens.get(id) ?? null,
    create: (target, key) => {
      const u: FakeUpdater = {
        target,
        key,
        stopped: false,
        stop() {
          u.stopped = true;
        },
      };
      created.push(u);
      return u;
    },
    reset: (active) => void resets.push(active),
  });
  return { follower, tokens, created, resets };
}

const mac = (pairedAt: number): Machine => ({ id: "m1", name: "mac", url: "http://100.1.2.3:7841/", addedAt: 1, pairedAt });
const onMac: Active = { kind: "machine", id: "m1" };

describe("UpdaterFollower", () => {
  it("uses the new token after the same computer is paired again", async () => {
    const h = harness();
    h.tokens.set("m1", "old-token");
    await h.follower.follow(onMac, [mac(1)]);
    expect(h.created[0]!.target).toEqual({ kind: "machine", url: "http://100.1.2.3:7841", token: "old-token" });

    // `pair --rotate`, then pairing again: same id, new token, later pairedAt.
    h.tokens.set("m1", "new-token");
    await h.follower.follow(onMac, [mac(2)]);
    expect(h.created).toHaveLength(2);
    expect(h.created[0]!.stopped).toBe(true);
    expect(h.follower.current).toBe(h.created[1]);
    expect(h.created[1]!.target).toEqual({ kind: "machine", url: "http://100.1.2.3:7841", token: "new-token" });
    expect(h.follower.isCurrent(h.created[0]!.key)).toBe(false);
    expect(h.follower.isCurrent(h.created[1]!.key)).toBe(true);
  });

  it("keeps the updater when nothing about the active computer changed", async () => {
    const h = harness();
    h.tokens.set("m1", "t");
    await h.follower.follow(onMac, [mac(1)]);
    // Another computer was added or removed: same active computer, same pairing.
    await h.follower.follow(onMac, [mac(1), { id: "m2", name: "other", url: "http://x", addedAt: 2 }]);
    await h.follower.follow({ ...onMac }, [mac(1)]);
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.stopped).toBe(false);
  });

  it("follows the demo and nothing", async () => {
    const h = harness();
    await h.follower.follow({ kind: "demo" }, []);
    expect(h.created[0]!.target).toEqual({ kind: "demo" });
    await h.follower.follow(null, []);
    expect(h.created[0]!.stopped).toBe(true);
    expect(h.follower.current).toBeNull();
    expect(h.resets).toEqual([{ kind: "demo" }, null]);
  });

  it("drops a build that a quicker switch overtook while the token was read", async () => {
    const h = harness();
    h.tokens.set("m1", "t");
    const slow = h.follower.follow(onMac, [mac(1)]);
    await h.follower.follow({ kind: "demo" }, [mac(1)]);
    await slow;
    expect(h.created.map((u) => u.target.kind)).toEqual(["demo"]);
  });

  it("builds nothing for a computer without a stored token", async () => {
    const h = harness();
    await h.follower.follow(onMac, [mac(1)]);
    expect(h.created).toHaveLength(0);
  });
});

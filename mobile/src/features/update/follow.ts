// Which updater the app holds: one per computer *and* pairing, keyed exactly like the live
// connection. Pairing the same computer again (after `pair --rotate`) keeps its id but stores a
// new token, so the updater has to be rebuilt with it, or every check would send the old token.
// No React Native imports, so vitest runs it in Node.

import { connectionKey } from "@/state/connectionKey";
import type { Active, Machine } from "@/state/machines";

/** What an updater talks to: the demo, or a bridge at `url` with `token`. */
export type UpdateTarget = { kind: "demo" } | { kind: "machine"; url: string; token: string };

export interface Stoppable {
  stop(): void;
}

export interface FollowDeps<T extends Stoppable> {
  token(machineId: string): Promise<string | null>;
  /** Build the updater for `target`; `key` identifies it (for per-key memory such as the last check). */
  create(target: UpdateTarget, key: string): T;
  /** The previous updater is gone; show nothing until the new one has a state. */
  reset(active: Active): void;
}

export class UpdaterFollower<T extends Stoppable> {
  current: T | null = null;
  private key = "";

  constructor(private readonly deps: FollowDeps<T>) {}

  /** True while `key` is still the updater being followed (late callbacks from an old one are dropped). */
  isCurrent(key: string): boolean {
    return key !== "" && key === this.key;
  }

  /** Rebuild the updater when the active computer, or its pairing, changed; otherwise keep it. */
  async follow(active: Active, machines: readonly Machine[]): Promise<void> {
    const key = connectionKey(active, machines);
    if (key === this.key) return;
    this.current?.stop();
    this.current = null;
    this.key = key;
    this.deps.reset(active);
    if (!active) return;

    let target: UpdateTarget;
    if (active.kind === "demo") {
      target = { kind: "demo" };
    } else {
      const machine = machines.find((m) => m.id === active.id);
      const token = machine ? await this.deps.token(machine.id) : null;
      // Another follow() ran while the token was read: that one wins.
      if (this.key !== key || !machine || !token) return;
      target = { kind: "machine", url: machine.url.replace(/\/+$/, ""), token };
    }
    this.current = this.deps.create(target, key);
  }
}

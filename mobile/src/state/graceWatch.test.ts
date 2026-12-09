import { describe, expect, it } from "vitest";

import { GraceWatch } from "./graceWatch";

function setup() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let seq = 0;
  const log: string[] = [];
  const gw = new GraceWatch(
    () => {
      log.push("watch");
      return () => log.push("unwatch");
    },
    10_000,
    {
      setTimeout: (fn, ms) => (timers.set(++seq, { at: now + ms, fn }), seq),
      clearTimeout: (id) => void timers.delete(id as number),
    },
  );
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers]) if (t.at <= now) (timers.delete(id), t.fn());
  };
  return { gw, log, advance };
}

describe("GraceWatch", () => {
  it("watches while visible and lets go 10 s after the chat is covered", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(true);
    gw.setVisible(true);
    expect(log).toEqual(["watch"]);
    gw.setVisible(false);
    advance(9_999);
    expect(gw.watching).toBe(true);
    advance(1);
    expect(log).toEqual(["watch", "unwatch"]);
    expect(gw.watching).toBe(false);
  });

  it("keeps the watch when the chat comes back within the grace period", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(true);
    gw.setVisible(false);
    advance(5_000);
    gw.setVisible(true);
    advance(60_000);
    expect(log).toEqual(["watch"]);
  });

  it("watches again when a covered chat is shown after its watch went", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(true);
    gw.setVisible(false);
    advance(10_000);
    gw.setVisible(true);
    expect(log).toEqual(["watch", "unwatch", "watch"]);
  });

  it("covered twice in a row still lets go once, 10 s after the first", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(true);
    gw.setVisible(false);
    advance(4_000);
    gw.setVisible(false);
    advance(6_000);
    expect(log).toEqual(["watch", "unwatch"]);
  });

  it("lets go at once when disposed, and does nothing after", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(true);
    gw.setVisible(false);
    gw.dispose();
    advance(20_000);
    gw.setVisible(true);
    expect(log).toEqual(["watch", "unwatch"]);
  });

  it("never watches a chat that is never visible", () => {
    const { gw, log, advance } = setup();
    gw.setVisible(false);
    advance(20_000);
    gw.dispose();
    expect(log).toEqual([]);
  });
});

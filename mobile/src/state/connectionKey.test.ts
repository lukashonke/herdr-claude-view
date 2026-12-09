import { describe, expect, it } from "vitest";

import { connectionKey } from "./connectionKey";
import type { Machine } from "./machines";

const mac: Machine = { id: "m1", name: "mac", url: "http://127.0.0.1:7843", addedAt: 1, pairedAt: 1 };

describe("connectionKey", () => {
  it("is empty with nothing paired and fixed for the demo", () => {
    expect(connectionKey(null, [mac])).toBe("");
    expect(connectionKey({ kind: "demo" }, [mac])).toBe("demo");
  });
  it("changes when the active machine is paired again with a new token", () => {
    const before = connectionKey({ kind: "machine", id: "m1" }, [mac]);
    const after = connectionKey({ kind: "machine", id: "m1" }, [{ ...mac, pairedAt: 2 }]);
    expect(after).not.toBe(before);
  });
  it("keeps machines stored before pairedAt existed working", () => {
    const { pairedAt: _, ...old } = mac;
    expect(connectionKey({ kind: "machine", id: "m1" }, [old])).toBe("m1@0");
  });
});

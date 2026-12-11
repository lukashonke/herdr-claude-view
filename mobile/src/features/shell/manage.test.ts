import { describe, expect, it } from "vitest";

import { closeWarning, manageName } from "./manage";

describe("manageName", () => {
  it("is one trimmed line of at most 60 characters", () => {
    expect(manageName("  Checkout\nflow ")).toBe("Checkout flow");
    expect(manageName("   ")).toBe("");
    expect(manageName("x".repeat(80))).toHaveLength(60);
  });
});

describe("closeWarning", () => {
  it("says what ends", () => {
    expect(closeWarning("tab", 1, 0)).toBe("Its terminal ends on the computer, as when you close it there. This can't be undone.");
    expect(closeWarning("tab", 1, 1)).toContain("The agent in it is working and stops.");
    expect(closeWarning("space", 3, 0)).toContain("Its 3 terminals end on the computer");
    expect(closeWarning("space", 3, 2)).toContain("2 agents in it are working and stop.");
    expect(closeWarning("space", 3, 1)).toContain("One agent in it is working and stops.");
    expect(closeWarning("space", 0, 0)).toContain("no terminals from this list");
  });
});

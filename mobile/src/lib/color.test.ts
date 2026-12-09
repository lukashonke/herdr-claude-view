import { describe, expect, it } from "vitest";

import { withAlpha } from "./color";

describe("withAlpha", () => {
  it("turns hex colors into rgba at the given opacity", () => {
    expect(withAlpha("#FBFBFC", 0.5)).toBe("rgba(251, 251, 252, 0.5)");
    expect(withAlpha("#0af", 1)).toBe("rgba(0, 170, 255, 1)");
  });
  it("replaces the opacity of rgb and rgba colors", () => {
    expect(withAlpha("rgba(10, 10, 14, 0.32)", 0)).toBe("rgba(10, 10, 14, 0)");
    expect(withAlpha("rgb(1, 2, 3)", 0.25)).toBe("rgba(1, 2, 3, 0.25)");
  });
  it("clamps the opacity and leaves unknown formats alone", () => {
    expect(withAlpha("#000000", 2)).toBe("rgba(0, 0, 0, 1)");
    expect(withAlpha("transparent", 0.5)).toBe("transparent");
  });
});

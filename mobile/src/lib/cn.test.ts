import { describe, expect, it } from "vitest";

import { cn } from "./cn";

describe("cn", () => {
  it("keeps a custom text size next to a text color", () => {
    expect(cn("text-body", "font-ui", "text-fg")).toBe("text-body font-ui text-fg");
  });
  it("lets a later size or color win", () => {
    expect(cn("text-body text-fg", "text-caption text-fg-muted")).toBe("text-caption text-fg-muted");
  });
});

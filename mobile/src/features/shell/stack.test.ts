import { describe, expect, it } from "vitest";

import { AGENT_ROUTE, pagesAbove } from "./stack";

const page = (terminal: string) => ({ name: AGENT_ROUTE, params: { terminal } });
const list = { name: "index" };

describe("pagesAbove", () => {
  it("finds the agent's page lower in the stack and counts the screens above it", () => {
    expect(pagesAbove([list, page("b"), page("a")], 2, "b")).toBe(1);
    expect(pagesAbove([list, page("b"), { name: "t/[terminal]/screen", params: { terminal: "x" } }, page("a")], 3, "b")).toBe(2);
  });

  it("is null when no lower page shows the agent", () => {
    expect(pagesAbove([list, page("a")], 1, "b")).toBeNull();
    expect(pagesAbove([list, { name: "t/[terminal]/screen", params: { terminal: "b" } }, page("a")], 2, "b")).toBeNull();
  });

  it("ignores the focused page and preloaded routes after it", () => {
    expect(pagesAbove([list, page("a")], 1, "a")).toBeNull();
    expect(pagesAbove([list, page("a"), page("b")], 1, "b")).toBeNull();
  });

  it("picks the nearest of two", () => {
    expect(pagesAbove([list, page("b"), page("c"), page("b"), page("a")], 4, "b")).toBe(1);
  });
});

import { describe, expect, it } from "vitest";

import { LIST_PANE_WIDTH } from "@/theme/tokens";
import { clampListWidth, collapseProgress, dragListWidth, listWidthRange, readListWidth, releaseListWidth, stepListWidth } from "./listWidth";

// The fold's unfolded window and a narrow wide one (700 dp, the wide layout's threshold).
const UNFOLDED = 984;
const NARROW = 700;

describe("list pane width", () => {
  it("leaves the chat at least 360 dp", () => {
    expect(listWidthRange(UNFOLDED)).toEqual({ min: 280, max: 624 });
    expect(listWidthRange(NARROW)).toEqual({ min: 280, max: 340 });
    // Too narrow for both: the list keeps its minimum.
    expect(listWidthRange(500)).toEqual({ min: 280, max: 280 });
  });

  it("defaults to the old fixed width and clamps a saved one to the window", () => {
    expect(clampListWidth(null, UNFOLDED)).toBe(LIST_PANE_WIDTH);
    expect(clampListWidth(600, UNFOLDED)).toBe(600);
    expect(clampListWidth(600, NARROW)).toBe(340);
    expect(clampListWidth(100, UNFOLDED)).toBe(280);
    expect(clampListWidth(Number.NaN, UNFOLDED)).toBe(LIST_PANE_WIDTH);
    expect(clampListWidth(412.6, UNFOLDED)).toBe(413);
  });

  it("follows the finger in range and resists past the minimum", () => {
    expect(dragListWidth(500, UNFOLDED)).toBe(500);
    expect(dragListWidth(900, UNFOLDED)).toBe(624);
    expect(dragListWidth(280, UNFOLDED)).toBe(280);
    const stretched = dragListWidth(200, UNFOLDED);
    expect(stretched).toBeLessThan(280);
    expect(stretched).toBeGreaterThan(200);
    expect(dragListWidth(-500, UNFOLDED)).toBeGreaterThan(0);
  });

  it("measures the way toward collapsing", () => {
    expect(collapseProgress(300)).toBe(0);
    expect(collapseProgress(240)).toBe(0.5);
    expect(collapseProgress(100)).toBe(1);
  });

  it("collapses only when let go well below the minimum", () => {
    expect(releaseListWidth(199, UNFOLDED)).toEqual({ collapse: true });
    expect(releaseListWidth(230, UNFOLDED)).toEqual({ collapse: false, width: 280 });
    expect(releaseListWidth(450, UNFOLDED)).toEqual({ collapse: false, width: 450 });
    expect(releaseListWidth(800, NARROW)).toEqual({ collapse: false, width: 340 });
  });

  it("steps for accessibility within the range", () => {
    expect(stepListWidth(380, 1, UNFOLDED)).toBe(420);
    expect(stepListWidth(300, -1, UNFOLDED)).toBe(280);
    expect(stepListWidth(620, 1, UNFOLDED)).toBe(624);
  });

  it("reads a saved width, or falls back to the default", () => {
    expect(readListWidth(420)).toBe(420);
    expect(readListWidth("420")).toBeNull();
    expect(readListWidth(50)).toBeNull();
    expect(readListWidth(Number.POSITIVE_INFINITY)).toBeNull();
    expect(readListWidth(undefined)).toBeNull();
  });
});

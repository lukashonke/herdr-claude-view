import { describe, expect, it } from "vitest";

import { relativeTime, spokenTime } from "./time";

const NOW = new Date(2026, 11, 9, 12, 0, 0).getTime();
const MIN = 60_000;

describe("spokenTime", () => {
  it("reads as a sentence for each range, never \"now ago\" or \"Dec 1 ago\"", () => {
    expect(spokenTime(NOW - 10_000, NOW)).toBe("just now");
    expect(spokenTime(NOW - MIN, NOW)).toBe("1 minute ago");
    expect(spokenTime(NOW - 4 * MIN, NOW)).toBe("4 minutes ago");
    expect(spokenTime(NOW - 3 * 60 * MIN, NOW)).toBe("3 hours ago");
    expect(spokenTime(NOW - 2 * 24 * 60 * MIN, NOW)).toBe("2 days ago");
    const old = new Date(2026, 11, 1, 12).getTime();
    expect(spokenTime(old, NOW)).toBe(`on ${relativeTime(old, NOW)}`);
    expect(spokenTime(0, NOW)).toBe("");
  });
});

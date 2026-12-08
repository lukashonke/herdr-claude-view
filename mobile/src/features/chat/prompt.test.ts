import { describe, expect, it } from "vitest";

import { detailParts, PLAN_TITLE } from "./prompt";

describe("detailParts", () => {
  it("splits a permission's command from its description at the first blank line", () => {
    expect(detailParts({ kind: "permission", title: "Run this command?", detail: "npm test -- src/checkout\n\nRun the checkout unit tests" })).toEqual({
      code: "npm test -- src/checkout",
      note: "Run the checkout unit tests",
    });
  });

  it("keeps later blank lines inside the description", () => {
    const parts = detailParts({ kind: "permission", title: "Run this command?", detail: "a &&\n  b\n\nFirst.\n\nSecond." });
    expect(parts).toEqual({ code: "a &&\n  b", note: "First.\n\nSecond." });
  });

  it("treats a permission without a blank line as all code", () => {
    expect(detailParts({ kind: "permission", title: "Edit this file?", detail: "src/checkout/totals.ts" })).toEqual({ code: "src/checkout/totals.ts", note: null });
  });

  it("shows plans and questions as prose", () => {
    expect(detailParts({ kind: "permission", title: PLAN_TITLE, detail: "Plan\n\n1. Do it" })).toEqual({ code: null, note: "Plan\n\n1. Do it" });
    expect(detailParts({ kind: "question", title: "Which cache?", detail: "Context\n\nMore" })).toEqual({ code: null, note: "Context\n\nMore" });
  });

  it("returns nothing for an empty detail", () => {
    expect(detailParts({ kind: "permission", title: "Run?", detail: "  \n" })).toEqual({ code: null, note: null });
  });
});

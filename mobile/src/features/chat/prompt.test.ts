import { describe, expect, it } from "vitest";

import { detailParts, isStepwise, PLAN_TITLE, REVIEW_TITLE, stepActions } from "./prompt";

const permission = (detail: string) => detailParts({ kind: "permission", title: "Do you want to proceed?", detail });

describe("detailParts", () => {
  it("reads a Bash dialog as heading, description, then the command", () => {
    expect(permission("Bash command\nRun the unit tests\n\nnpm test -- --watch=false")).toEqual({
      label: "Bash command",
      note: "Run the unit tests",
      code: "npm test -- --watch=false",
    });
  });

  it("keeps the body's indentation and its own blank lines", () => {
    expect(permission("Create file\nnotes.md\n\n 1 hello there\n 2\n 3 bye")).toEqual({
      label: "Create file",
      note: "notes.md",
      code: " 1 hello there\n 2\n 3 bye",
    });
  });

  it("shows a dialog without a body as prose", () => {
    expect(permission("Read file\n/Users/demo/shop/cart.ts")).toEqual({ label: "Read file", note: "/Users/demo/shop/cart.ts", code: null });
    expect(permission("Fetch https://example.com")).toEqual({ label: null, note: "Fetch https://example.com", code: null });
  });

  it("shows plans and questions as prose", () => {
    expect(detailParts({ kind: "permission", title: PLAN_TITLE, detail: "1. Do it\n\n2. Test it" })).toEqual({ label: null, note: "1. Do it\n\n2. Test it", code: null });
    expect(detailParts({ kind: "question", title: "Which cache?", detail: "Context\n\nMore" })).toEqual({ label: null, note: "Context\n\nMore", code: null });
  });

  it("returns nothing for an empty detail", () => {
    expect(permission("  \n")).toEqual({ label: null, note: null, code: null });
  });
});

describe("stepActions", () => {
  it("a dialog of one step has no row", () => {
    expect(stepActions({ title: "Which color?" })).toEqual({ back: false, next: null });
  });
  it("one multiple-choice question only goes on", () => {
    expect(stepActions({ title: "Which toppings?", confirm: "Submit" })).toEqual({ back: false, next: "Submit" });
    expect(isStepwise({ confirm: "Submit" })).toBe(true);
  });
  it("several questions: back, and skip or Next; the review only goes back", () => {
    const steps = [{ label: "Fruit", done: false }, { label: "Submit", done: false }];
    expect(stepActions({ title: "Which fruit?", steps })).toEqual({ back: true, next: "Skip" });
    expect(stepActions({ title: "Which sizes?", steps, confirm: "Next" })).toEqual({ back: true, next: "Next" });
    expect(stepActions({ title: REVIEW_TITLE, steps })).toEqual({ back: true, next: null });
  });
});

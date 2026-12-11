import { describe, expect, it } from "vitest";

import type { Gate } from "@/client/protocol";
import { deliver, gateDraft, quoteDraft, sendStep, unsentInBox } from "./draft";

describe("sendStep", () => {
  it("sends plainly when the input box is empty", () => {
    expect(sendStep(null, null)).toBe("send");
    expect(sendStep(null, "old text")).toBe("send");
  });

  it("clears and sends only over the text the notice showed", () => {
    expect(sendStep("typed", "typed")).toBe("send-over-draft");
  });

  it("shows text that arrived after the last render instead of clearing it unseen", () => {
    expect(sendStep("typed", null)).toBe("show-draft");
    expect(sendStep("typed more", "typed")).toBe("show-draft");
  });
});

describe("deliver", () => {
  const fake = (clear: { ok: true } | { ok: false; reason: string }) => {
    const calls: string[] = [];
    return {
      calls,
      conn: {
        clearDraft: async () => (calls.push("clear"), clear),
        send: async (_t: string, text: string, opts?: { overDraft?: boolean; attachments?: string[] }): Promise<Gate> => (
          calls.push(`send ${text}${opts?.overDraft ? " over" : ""}${opts?.attachments ? ` +${opts.attachments.join(",")}` : ""}`), { ok: true, working: false }
        ),
      },
    };
  };

  it("clears first, then sends over what is left", async () => {
    const f = fake({ ok: true });
    expect(await deliver(f.conn, "t1", "hi", true)).toEqual({ ok: true, working: false });
    expect(f.calls).toEqual(["clear", "send hi over"]);
  });

  it("doesn't send when clearing fails, and says why", async () => {
    const f = fake({ ok: false, reason: "Esc would interrupt it" });
    expect(await deliver(f.conn, "t1", "hi", true)).toEqual({ ok: false, reason: "Esc would interrupt it" });
    expect(f.calls).toEqual(["clear"]);
  });

  it("carries the pictures, over the input box's text or not", async () => {
    const f = fake({ ok: true });
    await deliver(f.conn, "t1", "", false, ["a1", "a2"]);
    await deliver(f.conn, "t1", "look", true, ["a3"]);
    expect(f.calls).toEqual(["send  +a1,a2", "clear", "send look over +a3"]);
  });

  it("never clears when the person saw no text in the box", async () => {
    const f = fake({ ok: true });
    await deliver(f.conn, "t1", "hi", false);
    expect(f.calls).toEqual(["send hi"]);
  });
});

describe("gateDraft / quoteDraft", () => {
  it("reads the draft only from a gate it closes", () => {
    expect(gateDraft({ ok: false, reason: "x", draft: "abc" })).toBe("abc");
    expect(gateDraft({ ok: false, reason: "x" })).toBeNull();
    expect(gateDraft({ ok: true, working: false })).toBeNull();
    expect(gateDraft(null)).toBeNull();
  });

  it("flattens whitespace and cuts long text", () => {
    expect(quoteDraft("a\n\n  b")).toBe("a b");
    expect(quoteDraft("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("unsentInBox", () => {
  it("is only the bridge's unsent answer", () => {
    expect(unsentInBox({ ok: false, reason: "in the box", unsent: true } as Gate)).toBe(true);
    expect(unsentInBox({ ok: false, reason: "Claude is asking for permission" })).toBe(false);
    expect(unsentInBox({ ok: false, reason: "typed text", draft: "half a sentence" })).toBe(false);
    expect(unsentInBox({ ok: true, working: false })).toBe(false);
  });
});

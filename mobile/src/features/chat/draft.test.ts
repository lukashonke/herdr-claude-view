import { describe, expect, it } from "vitest";

import type { Gate } from "@/client/protocol";
import { RequestError } from "@/client/connection";
import { BOX_CHANGED_REASON, clearedUnsent, CLEARED_REASON, deliver, gateDraft, quoteDraft, quoteMessage, sendFailure, sendOutcome, sendStep, unfinishedAfter, unsentSettled } from "./draft";
import type { DraftPicture } from "./pictures";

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

describe("sendOutcome", () => {
  it("puts the message back only when nothing was typed", () => {
    expect(sendOutcome({ ok: true, working: false })).toBe("sent");
    expect(sendOutcome({ ok: false, reason: "in the box", unsent: true })).toBe("unsent");
    expect(sendOutcome({ ok: false, reason: "the box changed", unconfirmed: true })).toBe("unconfirmed");
    expect(sendOutcome({ ok: false, reason: "Timed out typing into the terminal", unconfirmed: true })).toBe("unconfirmed");
    expect(sendOutcome({ ok: false, reason: "Claude is asking for permission" })).toBe("refused");
    expect(sendOutcome({ ok: false, reason: "typed text", draft: "half a sentence" })).toBe("refused");
  });
});

const ready = (id: string): DraftPicture => ({ key: id, uri: `file:///cache/${id}.jpg`, width: 1, height: 1, type: "image/jpeg", bytes: 1, prepared: true, state: { kind: "ready", id } });

describe("unfinishedAfter", () => {
  const message = { text: "look at this", pictures: [ready("att1")] };
  const before: Gate = { ok: true, working: false };
  const seen = { before, now: before, fresh: true };
  const unsentAnswer: Gate = { ok: false, reason: "wasn't sent; press Enter", unsent: true };
  const pasted: Gate = { ok: false, reason: "text in the box", draft: "[Image #1] look at this" };

  it("keeps an unsent message with the gate seen at that moment, to offer Enter and block other sends", () => {
    expect(unfinishedAfter(unsentAnswer, message, seen)).toEqual({ kind: "unsent", reason: "wasn't sent; press Enter", ...message, seen: before });
    // The meta with the pasted message came during the send: it still holds the message.
    expect(unfinishedAfter(unsentAnswer, message, { before, now: pasted, fresh: true })).toEqual({ kind: "unsent", reason: "wasn't sent; press Enter", ...message, seen: pasted });
  });

  it("keeps it as unconfirmed when a meta during the send already shows the box without it", () => {
    // Enter pressed at the desktop in the bridge's last retry: that meta came first, the unsent
    // answer second, and no meta follows. Unsent would hold Send off for good.
    expect(unfinishedAfter(unsentAnswer, message, { before, now: { ok: true, working: true }, fresh: true })).toEqual({ kind: "kept", reason: BOX_CHANGED_REASON, ...message, seen: null });
    // Cleared at the desktop, or other text typed there.
    expect(unfinishedAfter(unsentAnswer, message, { before: pasted, now: { ok: true, working: false }, fresh: true })?.kind).toBe("kept");
    expect(unfinishedAfter(unsentAnswer, message, { before, now: { ok: false, reason: "r", draft: "something else" }, fresh: true })?.kind).toBe("kept");
  });

  it("stays unsent when the meta can't tell: none came during the send, it is stale, or a prompt covers the box", () => {
    expect(unfinishedAfter(unsentAnswer, message, { before, now: before, fresh: true })?.kind).toBe("unsent");
    expect(unfinishedAfter(unsentAnswer, message, { before, now: { ok: true, working: true }, fresh: false })?.kind).toBe("unsent");
    expect(unfinishedAfter(unsentAnswer, message, { before, now: { ok: false, reason: "Claude is asking for permission" }, fresh: true })?.kind).toBe("unsent");
  });

  it("keeps an unconfirmed message (also a text-only one) to put back on a tap", () => {
    const text = { text: "hi", pictures: [] };
    expect(unfinishedAfter({ ok: false, reason: "Timed out typing", unconfirmed: true }, text, seen)).toEqual({ kind: "kept", reason: "Timed out typing", ...text, seen: null });
  });

  it("keeps nothing for a send that went or was refused", () => {
    expect(unfinishedAfter({ ok: true, working: true }, message, seen)).toBeNull();
    expect(unfinishedAfter({ ok: false, reason: "typed text", draft: "half" }, message, seen)).toBeNull();
    expect(unfinishedAfter({ ok: false, reason: "Claude is asking for permission" }, message, seen)).toBeNull();
  });

  it("keeps an unsent message the owner cleared out of the box, to put back", () => {
    const u = unfinishedAfter({ ok: false, reason: "r", unsent: true }, message, seen)!;
    expect(clearedUnsent(u)).toEqual({ kind: "kept", reason: CLEARED_REASON, ...message, seen: null });
  });

  it("quotes a kept message with its pictures counted", () => {
    expect(quoteMessage("look  at\nthis", 2)).toBe("2 pictures · look at this");
    expect(quoteMessage("", 1)).toBe("1 picture");
    expect(quoteMessage("only text", 0)).toBe("only text");
  });
});

describe("unsentSettled", () => {
  const seen: Gate = { ok: true, working: false };
  const u = { text: "look at this screenshot please", pictures: [ready("att1")], seen };
  const box = (draft: string): Gate => ({ ok: false, reason: "text in the box", draft });

  it("ignores the gate seen when the send came back, and any stale meta", () => {
    expect(unsentSettled(u, seen, true)).toBe(false);
    expect(unsentSettled(u, { ok: true, working: false }, false)).toBe(false);
    expect(unsentSettled(u, null, true)).toBe(false);
  });

  it("stays while the box shows the message: its picture marker, its text or a folded paste", () => {
    expect(unsentSettled(u, box("[Image #1] look at this screenshot please"), true)).toBe(false);
    expect(unsentSettled({ ...u, pictures: [] }, box("look at this\nscreenshot please"), true)).toBe(false);
    expect(unsentSettled({ ...u, pictures: [] }, box("[Pasted text #1 +12 lines]"), true)).toBe(false);
  });

  it("stays while a prompt covers the box (it can't tell)", () => {
    expect(unsentSettled(u, { ok: false, reason: "Claude is asking for permission" }, true)).toBe(false);
  });

  it("ends when a fresh meta shows the box empty or holding other text", () => {
    expect(unsentSettled(u, { ok: true, working: true }, true)).toBe(true);
    expect(unsentSettled(u, { ok: true, working: false }, true)).toBe(true);
    expect(unsentSettled(u, box("something else entirely"), true)).toBe(true);
  });
});

describe("sendFailure", () => {
  it("tells pictures the bridge lost from a terminal that ended", () => {
    expect(sendFailure(new RequestError("A picture is no longer on the computer; attach it again", 404), true)).toEqual({ reason: "A picture is no longer on the computer; attach it again", picturesGone: true });
    expect(sendFailure(new RequestError("not a live agent terminal on this machine", 404), true)).toEqual({ reason: "This terminal has ended, so the message wasn't sent", picturesGone: false });
    expect(sendFailure(new RequestError("not a live agent terminal on this machine", 404), false).picturesGone).toBe(false);
    expect(sendFailure(new RequestError("The bridge is restarting", 503), true)).toEqual({ reason: "The bridge is restarting", picturesGone: false });
    expect(sendFailure(new Error("Network request failed"), true)).toEqual({ reason: "Network request failed", picturesGone: false });
  });
});

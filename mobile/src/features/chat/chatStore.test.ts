import { beforeEach, describe, expect, it } from "vitest";

import { addPending, chatKey, chatUi, clearPending, forgetComputer, setDraft, switchingTab, takeTabSwitch, toggleRow, updatePending } from "./chatStore";

const a3 = chatKey("mA", "t3");
const b3 = chatKey("mB", "t3");

describe("chatStore", () => {
  beforeEach(() => chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {} }));

  it("keeps drafts, pending sends and open rows per computer, though terminal ids repeat", () => {
    setDraft(a3, "for A");
    addPending(a3, { id: "s1", text: "hi", state: "sending", baseline: 0 });
    toggleRow(a3, "row1");
    const s = chatUi.getState();
    expect(s.drafts[a3]).toBe("for A");
    expect(s.drafts[b3]).toBeUndefined();
    expect(s.pending[b3]).toBeUndefined();
    expect(s.open[b3]).toBeUndefined();
  });

  it("restores a failed send into the computer it was typed for", () => {
    addPending(a3, { id: "s1", text: "hello", state: "sending", baseline: 0 });
    setDraft(a3, "");
    // Meanwhile the person switched to computer B and typed there.
    setDraft(b3, "something for B");
    updatePending(a3, "s1", null);
    setDraft(a3, "hello");
    expect(chatUi.getState().drafts).toEqual({ [a3]: "hello", [b3]: "something for B" });
  });

  it("clears one chat's pending sends, and forgets a removed computer entirely", () => {
    addPending(a3, { id: "s1", text: "/clear", state: "sent", baseline: 0 });
    addPending(b3, { id: "s2", text: "x", state: "sent", baseline: 0 });
    clearPending(a3);
    expect(chatUi.getState().pending[a3]).toEqual([]);
    setDraft(a3, "keep?");
    forgetComputer("mA");
    const s = chatUi.getState();
    expect(s.drafts[a3]).toBeUndefined();
    expect(s.pending[b3]).toHaveLength(1);
  });
});

describe("tab switches", () => {
  it("lets only the chat a tab switched to resume its place, once, and only right after the pick", () => {
    switchingTab("b", 1000);
    expect(takeTabSwitch("a", 1100)).toBe(false);
    expect(takeTabSwitch("b", 1100)).toBe(true);
    expect(takeTabSwitch("b", 1200)).toBe(false);
    switchingTab("c", 1000);
    expect(takeTabSwitch("c", 3500)).toBe(false);
  });

  it("lets both chats of a pane swap resume", () => {
    switchingTab(["a", "b"], 1000);
    expect(takeTabSwitch("b", 1100)).toBe(true);
    expect(takeTabSwitch("a", 1100)).toBe(true);
    expect(takeTabSwitch("a", 1100)).toBe(false);
  });

  it("starts a chat opened any other way at the end", () => {
    expect(takeTabSwitch("never-picked")).toBe(false);
  });
});

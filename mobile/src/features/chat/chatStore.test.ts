import { beforeEach, describe, expect, it } from "vitest";

import {
  addPending,
  addPicture,
  chatKey,
  chatUi,
  clearPending,
  forgetComputer,
  getPictures,
  getUnfinished,
  putBackUnfinished,
  setDraft,
  setUnfinished,
  switchingTab,
  takeTabSwitch,
  toggleRow,
  updatePending,
  type UnfinishedSend,
} from "./chatStore";
import type { DraftPicture } from "./pictures";

const a3 = chatKey("mA", "t3");
const b3 = chatKey("mB", "t3");

describe("chatStore", () => {
  beforeEach(() => chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} }));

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

const ready = (id: string): DraftPicture => ({ key: id, uri: `file:///cache/${id}.jpg`, width: 1, height: 1, type: "image/jpeg", bytes: 1, prepared: true, state: { kind: "ready", id } });
const kept = (text: string, pictures: DraftPicture[] = []): UnfinishedSend => ({ kind: "kept", reason: "Couldn't confirm", text, pictures, seen: null });

describe("unfinished sends", () => {
  beforeEach(() => chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} }));

  it("keeps one per chat and computer until it is cleared, and forgets a removed computer's", () => {
    setUnfinished(a3, { kind: "unsent", reason: "press Enter", text: "x", pictures: [], seen: null });
    setUnfinished(b3, kept("y"));
    expect(getUnfinished(a3)?.kind).toBe("unsent");
    setUnfinished(a3, null);
    expect(getUnfinished(a3)).toBeNull();
    forgetComputer("mB");
    expect(chatUi.getState().unfinished).toEqual({});
  });

  it("puts a kept message back ahead of what was typed and picked since, and forgets it", () => {
    setUnfinished(a3, kept("first", [ready("att1"), ready("att2")]));
    setDraft(a3, "typed since");
    addPicture(a3, ready("att3"));
    expect(putBackUnfinished(a3)).toEqual({ ok: true });
    expect(chatUi.getState().drafts[a3]).toBe("first\ntyped since");
    expect(getPictures(a3).map((p) => p.key)).toEqual(["att1", "att2", "att3"]);
    expect(getUnfinished(a3)).toBeNull();
  });

  it("puts back a pictures-only message without adding a blank line", () => {
    setUnfinished(a3, kept("", [ready("att1")]));
    setDraft(a3, "new words");
    putBackUnfinished(a3);
    expect(chatUi.getState().drafts[a3]).toBe("new words");
  });

  it("refuses, changing nothing, when its pictures don't fit next to the draft's", () => {
    setUnfinished(a3, kept("first", [ready("att1"), ready("att2")]));
    for (const id of ["p1", "p2", "p3"]) addPicture(a3, ready(id));
    expect(putBackUnfinished(a3)).toEqual({ ok: false, reason: "A message takes at most 4 pictures: remove 1 from the draft first" });
    expect(getPictures(a3)).toHaveLength(3);
    expect(getUnfinished(a3)?.text).toBe("first");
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addPending, addPicture, chatKey, chatUi, prunePending, removePicture, restorePictures, setUnfinished, takePictures, updatePending, updatePicture } from "./chatStore";
import { deleteUnusedPictures } from "./pictureFiles";
import type { DraftPicture } from "./pictures";

const key = chatKey("mac", "t1");
const cache = (name: string) => `file:///cache/ImagePicker/${name}`;
const pic = (k: string, uri = cache(`${k}.jpg`)): DraftPicture => ({ key: k, uri, width: 4000, height: 3000, type: "image/jpeg", bytes: 3_000_000, prepared: false, state: { kind: "preparing" } });

describe("deleting picture copies nobody needs", () => {
  let removed: string[];
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} });
    removed = [];
    stop = deleteUnusedPictures((uri) => removed.push(uri), (uri) => uri.startsWith("file:///cache/"), 2000);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("deletes a picture removed from the draft, and the picker's copy once the scaled copy replaces it", () => {
    addPicture(key, pic("a"));
    addPicture(key, pic("b"));
    updatePicture(key, "a", { uri: cache("a-small.jpg"), prepared: true });
    removePicture(key, "b");
    vi.advanceTimersByTime(2000);
    expect(removed.sort()).toEqual([cache("a.jpg"), cache("b.jpg")]);
  });

  it("keeps a sent picture while its pending bubble shows it, then deletes it", () => {
    addPicture(key, pic("a"));
    const sent = takePictures(key);
    addPending(key, { id: "s1", text: "look", state: "sending", baseline: 0, pictures: sent.map((p) => ({ uri: p.uri })) });
    vi.advanceTimersByTime(5000);
    expect(removed).toEqual([]);
    // The transcript now shows the message with the bridge's picture.
    prunePending(key, []);
    vi.advanceTimersByTime(2000);
    expect(removed).toEqual([cache("a.jpg")]);
  });

  it("keeps the pictures of a failed send that go back into the draft", () => {
    addPicture(key, pic("a"));
    const sent = takePictures(key);
    addPending(key, { id: "s1", text: "look", state: "sending", baseline: 0, pictures: sent.map((p) => ({ uri: p.uri })) });
    updatePending(key, "s1", null);
    restorePictures(key, sent);
    vi.advanceTimersByTime(5000);
    expect(removed).toEqual([]);
  });

  it("keeps an unfinished send's pictures until it is dismissed", () => {
    addPicture(key, pic("a"));
    const sent = takePictures(key);
    addPending(key, { id: "s1", text: "look", state: "sending", baseline: 0, pictures: sent.map((p) => ({ uri: p.uri })) });
    setUnfinished(key, { kind: "kept", reason: "Couldn't confirm", text: "look", pictures: sent, seen: null });
    updatePending(key, "s1", null);
    vi.advanceTimersByTime(5000);
    expect(removed).toEqual([]);
    setUnfinished(key, null);
    vi.advanceTimersByTime(2000);
    expect(removed).toEqual([cache("a.jpg")]);
  });

  it("never touches files the app didn't make", () => {
    addPicture(key, pic("demo", "asset:/demo/checkout.png"));
    removePicture(key, "demo");
    vi.advanceTimersByTime(5000);
    expect(removed).toEqual([]);
  });
});

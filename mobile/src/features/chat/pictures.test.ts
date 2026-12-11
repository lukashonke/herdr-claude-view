import { beforeEach, describe, expect, it } from "vitest";

import { addPicture, chatKey, chatUi, forgetComputer, getPictures, removePicture, restorePictures, takePictures, updatePicture } from "./chatStore";
import {
  attachAllowed,
  attachmentIds,
  firstEncoding,
  fitLongEdge,
  hasMessage,
  MAX_PICTURES,
  needsJpeg,
  pictureHold,
  pictureLabel,
  progressStep,
  roomFor,
  type DraftPicture,
  type PictureState,
} from "./pictures";

const pic = (key: string, state: PictureState): DraftPicture => ({ key, uri: `file:///p/${key}.png`, width: 1080, height: 2400, type: "image/png", bytes: 300_000, prepared: true, state });
const ready = (key: string) => pic(key, { kind: "ready", id: `a-${key}` });

describe("preparing a picture", () => {
  it("scales the long edge down to 2000 px and leaves smaller pictures alone", () => {
    expect(fitLongEdge(4032, 3024)).toEqual({ width: 2000, height: 1500 });
    expect(fitLongEdge(1080, 2400)).toEqual({ width: 900, height: 2000 });
    expect(fitLongEdge(1080, 2000)).toBeNull();
    expect(fitLongEdge(0, 0)).toBeNull();
  });

  it("keeps PNG for screenshots unless it comes out big, and sends photos as JPEG", () => {
    expect(firstEncoding("image/png").format).toBe("png");
    expect(firstEncoding("image/jpeg").format).toBe("jpeg");
    expect(firstEncoding("image/heic").format).toBe("jpeg");
    expect(firstEncoding(null).format).toBe("jpeg");
    expect(needsJpeg(firstEncoding("image/png"), 400_000)).toBe(false);
    expect(needsJpeg(firstEncoding("image/png"), 2_400_000)).toBe(true);
    expect(needsJpeg(firstEncoding("image/jpeg"), 2_400_000)).toBe(false);
  });
});

describe("offering pictures", () => {
  it("only on a bridge that takes them, with room, while a message could go", () => {
    const open = { feature: true, closed: false, offline: false, pictures: [] };
    expect(attachAllowed(open)).toBe(true);
    // A bridge from before 0.4.0: no picker, no camera permission, no upload that ends in a 404.
    expect(attachAllowed({ ...open, feature: false })).toBe(false);
    expect(attachAllowed({ ...open, closed: true })).toBe(false);
    expect(attachAllowed({ ...open, offline: true })).toBe(false);
    expect(attachAllowed({ ...open, pictures: ["a", "b", "c", "d"].map((k) => ready(k)) })).toBe(false);
  });
});

describe("send rules with pictures", () => {
  it("sends text alone, pictures alone, or both", () => {
    expect(hasMessage("hi", [])).toBe(true);
    expect(hasMessage("  ", [ready("a")])).toBe(true);
    expect(hasMessage("  ", [])).toBe(false);
  });

  it("holds the message while a picture is getting ready or uploading, and says how many", () => {
    expect(pictureHold([pic("a", { kind: "preparing" })])).toBe("Waiting for the picture to upload");
    expect(pictureHold([pic("a", { kind: "uploading", progress: 0.4 }), pic("b", { kind: "preparing" }), ready("c")])).toBe("Waiting for 2 pictures to upload");
    expect(hasMessage("look", [pic("a", { kind: "uploading", progress: 0.4 })])).toBe(false);
  });

  it("holds it while a picture failed, until it is retried or removed", () => {
    const failed = pic("a", { kind: "failed", reason: "Too big" });
    expect(pictureHold([failed])).toMatch(/didn't upload/);
    expect(pictureHold([failed, pic("b", { kind: "uploading", progress: 0 })])).toMatch(/A picture didn't upload/);
    expect(hasMessage("look", [failed, ready("b")])).toBe(false);
    expect(pictureHold([ready("b")])).toBeNull();
  });

  it("sends the bridge ids in the draft's order and caps the count", () => {
    expect(attachmentIds([ready("a"), ready("b")])).toEqual(["a-a", "a-b"]);
    expect(roomFor([ready("a"), ready("b"), ready("c")])).toBe(MAX_PICTURES - 3);
    expect(roomFor(Array.from({ length: 6 }, (_, i) => ready(String(i))))).toBe(0);
  });

  it("reports progress in 5 % steps and labels each state for screen readers", () => {
    expect(progressStep(0.437)).toBe(0.4);
    expect(progressStep(1.2)).toBe(1);
    expect(progressStep(Number.NaN)).toBe(0);
    expect(pictureLabel(pic("a", { kind: "uploading", progress: 0.4 }), 0, 2)).toBe("Picture 1 of 2, uploading, 40 percent");
    expect(pictureLabel(pic("a", { kind: "failed", reason: "Too big" }), 0, 1)).toBe("Picture, didn't upload: Too big");
  });
});

describe("pictures in the draft", () => {
  const a3 = chatKey("mA", "t3");
  const b3 = chatKey("mB", "t3");
  beforeEach(() => chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} }));

  it("keeps them per chat, updates one in place and ignores updates to a removed one", () => {
    addPicture(a3, pic("p1", { kind: "preparing" }));
    addPicture(a3, pic("p2", { kind: "preparing" }));
    updatePicture(a3, "p1", { state: { kind: "uploading", progress: 0.5 } });
    removePicture(a3, "p2");
    updatePicture(a3, "p2", { state: { kind: "ready", id: "x" } });
    expect(getPictures(a3).map((p) => [p.key, p.state.kind])).toEqual([["p1", "uploading"]]);
    expect(getPictures(b3)).toEqual([]);
  });

  it("takes them for a send and puts them back first when the send fails", () => {
    addPicture(a3, ready("p1"));
    const taken = takePictures(a3);
    expect(getPictures(a3)).toEqual([]);
    addPicture(a3, ready("p9")); // picked while the send was out
    restorePictures(a3, taken);
    expect(getPictures(a3).map((p) => p.key)).toEqual(["p1", "p9"]);
  });

  it("forgets a removed computer's pictures", () => {
    addPicture(a3, ready("p1"));
    addPicture(b3, ready("p2"));
    forgetComputer("mA");
    expect(getPictures(a3)).toEqual([]);
    expect(getPictures(b3).length).toBe(1);
  });
});

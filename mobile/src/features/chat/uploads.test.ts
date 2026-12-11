import { beforeEach, describe, expect, it } from "vitest";

import type { AttachResult, PictureFile } from "@/client/connection";
import { chatKey, chatUi, getPictures, removePicture } from "./chatStore";
import { MAX_PICTURES, type PickedPicture } from "./pictures";
import { attachPictures, retryPicture, type PictureWork } from "./uploads";

const key = chatKey("m", "t1");
const picked = (n: number): PickedPicture => ({ uri: `content://p/${n}`, width: 4000, height: 3000, type: "image/jpeg", bytes: 3_000_000 });
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A connection whose uploads finish when the test says so. */
function fakeBridge() {
  const calls: { file: PictureFile; progress?: (f: number) => void; done: (r: AttachResult) => void }[] = [];
  return {
    calls,
    attach: (_t: string, file: PictureFile, progress?: (f: number) => void) => new Promise<AttachResult>((done) => calls.push({ file, progress, done })),
  };
}

type Prepare = PictureWork["prepare"];
const prepare: Prepare = async (p) => ({ uri: `${p.uri}.jpg`, width: 2000, height: 1500, type: "image/jpeg", bytes: 400_000 });
/** The image module, with the copies it was told to delete. */
const imaging = (prep: Prepare = prepare) => {
  const discarded: string[] = [];
  return { prepare: prep, discard: (uri: string) => void discarded.push(uri), discarded };
};

describe("getting pictures onto the bridge", () => {
  beforeEach(() => chatUi.setState({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} }));

  it("prepares, then uploads the prepared file with progress, then holds the bridge's id", async () => {
    const b = fakeBridge();
    attachPictures(b, key, "t1", [picked(1)], imaging());
    expect(getPictures(key)[0]!.state).toEqual({ kind: "preparing" });
    await flush();
    expect(getPictures(key)[0]).toMatchObject({ uri: "content://p/1.jpg", width: 2000, bytes: 400_000, prepared: true, state: { kind: "uploading", progress: 0 } });
    expect(b.calls[0]!.file).toEqual({ uri: "content://p/1.jpg", type: "image/jpeg", bytes: 400_000 });
    b.calls[0]!.progress?.(0.52);
    b.calls[0]!.progress?.(0.53); // same 5 % step: not written again
    expect(getPictures(key)[0]!.state).toEqual({ kind: "uploading", progress: 0.5 });
    b.calls[0]!.done({ ok: true, picture: { id: "att1", bytes: 400_000, type: "image/jpeg" } });
    await flush();
    expect(getPictures(key)[0]!.state).toEqual({ kind: "ready", id: "att1" });
  });

  it("takes only as many as fit in one message", () => {
    const n = attachPictures(fakeBridge(), key, "t1", Array.from({ length: 6 }, (_, i) => picked(i)), imaging());
    expect(n).toBe(MAX_PICTURES);
    expect(getPictures(key).length).toBe(MAX_PICTURES);
    expect(attachPictures(fakeBridge(), key, "t1", [picked(9)], imaging())).toBe(0);
  });

  it("retries a failed upload without preparing again, and a failed preparation from the start", async () => {
    const b = fakeBridge();
    let prepared = 0;
    let broken = true;
    const counting: Prepare = async (p) => {
      prepared++;
      if (broken && p.uri.endsWith("2")) throw new Error("decode");
      return prepare(p);
    };
    const work = imaging(counting);
    attachPictures(b, key, "t1", [picked(1), picked(2)], work);
    await flush();
    b.calls[0]!.done({ ok: false, reason: "Too big" });
    await flush();
    const [one, two] = getPictures(key);
    expect(one!.state).toEqual({ kind: "failed", reason: "Too big" });
    expect(two!.state).toEqual({ kind: "failed", reason: "Couldn't read the picture on this phone" });

    retryPicture(b, key, "t1", one!.key, work);
    expect(prepared).toBe(2);
    expect(b.calls.length).toBe(2);
    broken = false;
    retryPicture(b, key, "t1", two!.key, work);
    await flush();
    expect(prepared).toBe(3);
    expect(b.calls.length).toBe(3);
  });

  it("prepares one picture at a time, uploads them side by side, and skips one removed while it waits", async () => {
    const b = fakeBridge();
    const started: string[] = [];
    const finish: (() => void)[] = [];
    const slow: Prepare = (p) =>
      new Promise((done) => {
        started.push(p.uri);
        finish.push(() => done({ uri: `${p.uri}.jpg`, width: 2000, height: 1500, type: "image/jpeg", bytes: 400_000 }));
      });
    const work = imaging(slow);
    attachPictures(b, key, "t1", [picked(1), picked(2), picked(3)], work);
    await flush();
    expect(started).toEqual(["content://p/1"]);
    expect(getPictures(key).map((p) => p.state.kind)).toEqual(["preparing", "preparing", "preparing"]);
    removePicture(key, getPictures(key)[1]!.key);
    finish[0]!();
    await flush();
    // The first uploads while the third (the second was removed) is prepared.
    expect(b.calls.map((c) => c.file.uri)).toEqual(["content://p/1.jpg"]);
    expect(started).toEqual(["content://p/1", "content://p/3"]);
    finish[1]!();
    await flush();
    expect(b.calls.map((c) => c.file.uri)).toEqual(["content://p/1.jpg", "content://p/3.jpg"]);
    expect(work.discarded).toEqual([]);
  });

  it("deletes the copy prepared for a picture removed while it was being prepared", async () => {
    const b = fakeBridge();
    const finish: (() => void)[] = [];
    const slow: Prepare = (p) => new Promise((done) => finish.push(() => done({ uri: `${p.uri}.jpg`, width: 2000, height: 1500, type: "image/jpeg", bytes: 400_000 })));
    const work = imaging(slow);
    attachPictures(b, key, "t1", [picked(1)], work);
    await flush();
    removePicture(key, getPictures(key)[0]!.key);
    finish[0]!();
    await flush();
    expect(work.discarded).toEqual(["content://p/1.jpg"]);
    expect(b.calls).toEqual([]);
    expect(getPictures(key)).toEqual([]);
  });

  it("leaves a picture sent as it is (a GIF) to the draft's cleanup when it is removed meanwhile", async () => {
    const finish: (() => void)[] = [];
    const asIs: Prepare = (p) => new Promise((done) => finish.push(() => done({ uri: p.uri, width: p.width, height: p.height, type: "image/gif", bytes: 1 })));
    const work = imaging(asIs);
    attachPictures(fakeBridge(), key, "t1", [picked(1)], work);
    await flush();
    removePicture(key, getPictures(key)[0]!.key);
    finish[0]!();
    await flush();
    expect(work.discarded).toEqual([]);
  });

  it("forgets a picture removed while it uploads", async () => {
    const b = fakeBridge();
    attachPictures(b, key, "t1", [picked(1)], imaging());
    await flush();
    removePicture(key, getPictures(key)[0]!.key);
    b.calls[0]!.done({ ok: true, picture: { id: "att1", bytes: 1, type: "image/jpeg" } });
    await flush();
    expect(getPictures(key)).toEqual([]);
  });
});

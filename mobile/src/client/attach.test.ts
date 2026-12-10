import { describe, expect, it } from "vitest";

import { attachResult, BridgeConnection, type UploadRequest } from "./bridge";
import type { ConnectionSink } from "./connection";
import type { Block } from "./protocol";
import { userPictures } from "./userPictures";

const sink: ConnectionSink = { status: () => {}, agents: () => {}, sidebar: () => {}, session: () => {}, ops: () => {}, meta: () => {}, unavailable: () => {} };

function bridge(upload?: (req: UploadRequest) => Promise<{ status: number; body: string }>) {
  return new BridgeConnection({
    url: "http://100.1.2.3:7842/",
    token: "tok",
    client: { name: "test", version: "0" },
    sink,
    deps: { fetch: () => Promise.reject(new Error("no fetch")), openSocket: () => ({}) as never, now: () => 0, random: () => 0, setTimeout: () => 0, clearTimeout: () => {}, upload },
  });
}

describe("attaching a picture on the bridge", () => {
  it("uploads the file's raw bytes with its type and the pairing key, and reports progress", async () => {
    const reqs: UploadRequest[] = [];
    const progress: number[] = [];
    const conn = bridge(async (req) => {
      reqs.push(req);
      req.onProgress?.(50, 200);
      req.onProgress?.(200, 200);
      return { status: 200, body: JSON.stringify({ id: "att_1", bytes: 200, type: "image/png" }) };
    });
    const r = await conn.attach("t 1", { uri: "file:///shot.png", type: "image/png", bytes: 200 }, (f) => progress.push(f));
    expect(r).toEqual({ ok: true, picture: { id: "att_1", bytes: 200, type: "image/png" } });
    expect(reqs[0]).toMatchObject({ url: "http://100.1.2.3:7842/m/t/t%201/attach", fileUri: "file:///shot.png", contentType: "image/png", headers: { Authorization: "Bearer tok" } });
    expect(progress).toEqual([0.25, 1]);
  });

  it("turns refusals and network failures into a reason to show", async () => {
    expect(attachResult({ status: 413, body: JSON.stringify({ ok: false, reason: "The picture is over 10 MB" }) })).toEqual({ ok: false, reason: "The picture is over 10 MB" });
    expect(attachResult({ status: 413, body: "" })).toEqual({ ok: false, reason: "The picture is too big for the bridge" });
    expect(attachResult({ status: 404, body: "Not found" }).ok).toBe(false);
    expect(attachResult({ status: 200, body: "{}" })).toEqual({ ok: false, reason: "The bridge refused the picture (HTTP 200)" });
    const down = await bridge(() => Promise.reject(new Error("timeout"))).attach("t1", { uri: "f", type: "image/png", bytes: 1 });
    expect(down).toEqual({ ok: false, reason: "Couldn't upload the picture (timeout)" });
    expect((await bridge().attach("t1", { uri: "f", type: "image/png", bytes: 1 })).ok).toBe(false);
  });

  it("loads a picture from the bridge with the pairing key", () => {
    expect(bridge().pictureSource("att/1")).toEqual({ uri: "http://100.1.2.3:7842/m/attachments/att%2F1", headers: { Authorization: "Bearer tok" } });
  });
});

describe("pictures in a user message", () => {
  const user = (images: number, attachments?: unknown) => ({ kind: "user", id: "u", text: "", images, ...(attachments ? { attachments } : {}) }) as Extract<Block, { kind: "user" }>;
  it("splits phone pictures (by id) from ones pasted at the desktop", () => {
    expect(userPictures(user(0))).toEqual({ ids: [], pasted: 0 });
    expect(userPictures(user(2))).toEqual({ ids: [], pasted: 2 });
    expect(userPictures(user(3, ["a", "b"]))).toEqual({ ids: ["a", "b"], pasted: 1 });
    expect(userPictures(user(1, ["a", 7, ""]))).toEqual({ ids: ["a"], pasted: 0 });
  });
});

// Pictures from the phone: upload guards, storage, the send that pastes them, and the transcript
// side that tells the app which pictures in a prompt are its own.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { Attachments, MAX_ATTACHMENT, pasteText, probe, sniff } from "../src/attachments.ts";
import { Transcript } from "../src/parse.ts";
import { agent, fakeHc, startMobile, tmp } from "./helpers.ts";

// Pictures built byte by byte: a header with the size, some data, and the end marker.
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const bytes = (...parts: (number[] | Uint8Array)[]) => new Uint8Array(parts.flatMap((p) => [...p]));
export const png = (w: number, h: number, pad = 0) =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32(13), text("IHDR"), u32(w), u32(h), [8, 6, 0, 0, 0], u32(0), u32(pad), text("IDAT"), new Uint8Array(pad), u32(0), u32(0), text("IEND"), u32(0xae426082));
const jpeg = (w: number, h: number) =>
  bytes([0xff, 0xd8], [0xff, 0xe0, 0, 16], text("JFIF\0"), [1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0], [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0], [1, 2, 3], [0xff, 0xd9]);
const gif = (w: number, h: number) => bytes(text("GIF89a"), le16(w), le16(h), [0, 0, 0], [0x2c, 0, 0, 0, 0, ...le16(w), ...le16(h), 0, 2, 2, 0x44, 0x01, 0], [0x3b]);
const riff = (chunk: number[]) => bytes(text("RIFF"), [...u32(chunk.length + 4)].reverse(), text("WEBP"), chunk);
const webpX = (w: number, h: number) => riff([...text("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)]);
const webpL = (w: number, h: number) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return riff([...text("VP8L"), 5, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
};
const webp = (w: number, h: number) => riff([...text("VP8 "), 10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0]);
const PNG = png(400, 300);
const JPEG = jpeg(640, 480);
const GIF = gif(16, 9);
const WEBP = webpX(300, 200);

describe("sniff and probe", () => {
  test("the type from the first bytes", () => {
    expect([PNG, JPEG, GIF, WEBP].map(sniff)).toEqual(["png", "jpg", "gif", "webp"]);
    expect(sniff(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniff(new TextEncoder().encode("RIFF\x10\x00\x00\x00WAVEfmt "))).toBeNull();
    expect(sniff(new Uint8Array())).toBeNull();
  });

  test("the size from the header of each format", () => {
    expect(probe(PNG)).toEqual({ ext: "png", width: 400, height: 300 });
    expect(probe(JPEG)).toEqual({ ext: "jpg", width: 640, height: 480 });
    expect(probe(GIF)).toEqual({ ext: "gif", width: 16, height: 9 });
    expect(probe(WEBP)).toEqual({ ext: "webp", width: 300, height: 200 });
    expect(probe(webpL(7, 5))).toEqual({ ext: "webp", width: 7, height: 5 });
    expect(probe(webp(1080, 2400))).toEqual({ ext: "webp", width: 1080, height: 2400 });
  });

  test("refuses what only starts like a picture, or is cut short", () => {
    expect(probe(bytes([0xff, 0xd8, 0xff], new Uint8Array(4000)))).toBeNull(); // JPEG magic, then zeros
    expect(probe(PNG.subarray(0, 40))).toBeNull(); // no IEND
    expect(probe(JPEG.subarray(0, JPEG.length - 2))).toBeNull(); // no EOI
    expect(probe(bytes([0xff, 0xd8], [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0], [0xff, 0xd9]))).toBeNull(); // no frame header
    expect(probe(WEBP.subarray(0, 28))).toBeNull();
    expect(probe(riff([...text("VP8Z"), 0, 0, 0, 0, ...new Array(20).fill(0)]))).toBeNull();
    expect(probe(png(0, 10))).toBeNull();
    expect(probe(GIF.subarray(0, 13))).toBeNull();
  });
});

describe("Attachments", () => {
  test("saves under random ids, private, and finds them again", () => {
    const a = new Attachments(tmp());
    const one = a.save(PNG);
    const two = a.save(PNG);
    if (!one.ok || !two.ok) throw new Error("not saved");
    expect(one).toEqual({ ok: true, id: expect.stringMatching(/^[0-9a-f]{32}$/), bytes: PNG.length, type: "image/png" });
    expect(one.id).not.toBe(two.id);
    const found = a.find(one.id)!;
    expect(found).toEqual({ path: join(a.dir, `${one.id}.png`), type: "image/png" });
    expect(statSync(found.path).mode & 0o777).toBe(0o600);
    expect(statSync(a.dir).mode & 0o777).toBe(0o700);
    expect(a.idOf(found.path)).toBe(one.id);
    expect(readdirSync(a.dir).some((n) => n.endsWith(".part"))).toBe(false);
  });

  test("refuses what isn't a picture, is damaged, too big, or too large for Claude", () => {
    const a = new Attachments(tmp());
    expect(a.save(new TextEncoder().encode("#!/bin/sh\nrm -rf ~"))).toMatchObject({ ok: false, status: 415 });
    expect(a.save(bytes([0xff, 0xd8, 0xff], new Uint8Array(100)))).toEqual({ ok: false, status: 415, reason: "This isn't a PNG, JPEG, WebP or GIF picture, or the file is damaged" });
    expect(a.save(png(400, 300, MAX_ATTACHMENT))).toMatchObject({ ok: false, status: 413 });
    expect(a.save(png(8001, 600))).toEqual({ ok: false, status: 422, reason: "The picture is 8001×600 pixels; Claude takes at most 8000 on a side" });
    expect(a.save(webpX(8000, 8000)).ok).toBe(true);
    expect(readdirSync(a.dir)).toHaveLength(1);
  });

  test("a full store makes room by deleting the oldest pictures", () => {
    const one = png(10, 10, 1000);
    const a = new Attachments(tmp(), { maxTotal: one.length * 3 });
    const ids = [0, 1, 2].map((i) => {
      const s = a.save(one);
      if (!s.ok) throw new Error("not saved");
      const t = Date.now() / 1000 - 3600 + i; // oldest first
      utimesSync(a.find(s.id)!.path, t, t);
      return s.id;
    });
    const t = Date.now() / 1000;
    utimesSync(a.find(ids[1]!)!.path, t, t); // newer than the third now
    expect(a.save(one).ok).toBe(true);
    expect(ids.map((id) => !!a.find(id))).toEqual([false, true, true]);
    expect(a.save(png(10, 10, one.length * 3))).toMatchObject({ ok: false, status: 507 }); // never fits
    expect(ids.map((id) => !!a.find(id))).toEqual([false, true, true]);
  });

  test("ids: only its own format, only its own folder", () => {
    const a = new Attachments(tmp());
    for (const bad of ["../mobile-token", "x".repeat(32), "ABCDEF0123456789ABCDEF0123456789", "", "0".repeat(31)]) expect(a.find(bad)).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.png"))).toBe("0123456789abcdef0123456789abcdef");
    expect(a.idOf("/Users/demo/shop/0123456789abcdef0123456789abcdef.png")).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.svg"))).toBeNull();
    expect(a.idOf(join(a.dir, "sub", "0123456789abcdef0123456789abcdef.png"))).toBeNull();
  });

  test("forgets and deletes pictures after 7 days", () => {
    const a = new Attachments(tmp());
    const s = a.save(JPEG);
    if (!s.ok) throw new Error("not saved");
    const path = a.find(s.id)!.path;
    const old = (Date.now() - 7 * 24 * 3600 * 1000 - 1000) / 1000;
    utimesSync(path, old, old);
    expect(a.find(s.id)).toBeNull();
    writeFileSync(join(a.dir, "leftover.png.part"), "x");
    utimesSync(join(a.dir, "leftover.png.part"), old, old);
    a.sweep();
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(a.dir)).toEqual([]);
  });
});

describe("pasteText", () => {
  test("the paths alone on their own line, after a line break, then the text", () => {
    expect(pasteText(["/s/a.png", "/s/b.jpg"], "what is this?")).toBe("\n/s/a.png /s/b.jpg\nwhat is this?");
    expect(pasteText(["/s/a.png"], "  ")).toBe("\n/s/a.png");
    expect(pasteText([], "hi")).toBe("hi");
  });
});

describe("over HTTP", () => {
  const T = "hcv-test-nowhere-pics";
  const SHELL = "hcv-test-nowhere-pics-shell";
  const hc = fakeHc();
  let m: Awaited<ReturnType<typeof startMobile>>;
  const rule = "─".repeat(120);
  beforeAll(async () => {
    m = await startMobile(
      [agent(T, { status: { app: "claude-code", state: "done" } }), agent(SHELL, { status: null }), agent("hcv-test-nowhere-other", { status: { app: "claude-code", state: "done" } })],
      { writeAllow: [T, SHELL] },
    );
    hc.set(`get.${T}`, { address: T, state: "live", status: { app: "claude-code", state: "done" } });
    hc.set(`read.${T}`, { text: ["⏺ Done.", rule, "❯ ", rule, "  status"].join("\n") });
  });
  afterAll(() => {
    m.stop();
    hc.restore();
  });
  const upload = (id: string, body: Uint8Array, type = "image/png", headers: Record<string, string> = {}) =>
    fetch(`http://${m.base}/m/t/${id}/attach`, { method: "POST", headers: { ...m.auth, "content-type": type, ...headers }, body }).then(async (r) => [r.status, (await r.json()) as any] as const);

  test("upload: token, allowlist, Claude Code only, sniffed type, size", async () => {
    const [status, body] = await upload(T, PNG, "application/octet-stream");
    expect([status, body]).toEqual([200, { id: expect.stringMatching(/^[0-9a-f]{32}$/), bytes: PNG.length, type: "image/png" }]);
    expect(m.log.at(-1)).toMatch(new RegExp(`write ${T} attach \\(${PNG.length} bytes image/png\\): ok$`));
    // The header says PNG; the bytes say otherwise.
    expect((await upload(T, new TextEncoder().encode("<html><script>alert(1)</script>"), "image/png"))[0]).toBe(415);
    expect((await upload("hcv-test-nowhere-other", PNG))[0]).toBe(403);
    expect((await upload(SHELL, PNG))[0]).toBe(404); // not an agent terminal
    const r = await fetch(`http://${m.base}/m/t/${T}/attach`, { method: "POST", body: PNG });
    expect(r.status).toBe(401);
    const big = new Uint8Array(MAX_ATTACHMENT + 1);
    big.set(PNG);
    expect((await upload(T, big))[0]).toBe(413);
    expect((await upload(T, new Uint8Array()))[0]).toBe(400);
  });

  test("the real listener takes pictures up to the limit, also sent in chunks without a length", async () => {
    // A screenshot-sized picture (over Bun's 1 MiB default body limit).
    const shot = png(1080, 2400, 1_500_000);
    expect((await upload(T, shot))[1]).toMatchObject({ bytes: shot.length, type: "image/png" });
    const at = png(1080, 2400, MAX_ATTACHMENT - 100);
    expect(at.length).toBeLessThanOrEqual(MAX_ATTACHMENT);
    expect((await upload(T, at))[0]).toBe(200);
    // Too big with a Content-Length: the bridge's own refusal, with a reason (not Bun's empty 413).
    const [status, body] = await upload(T, png(10, 10, MAX_ATTACHMENT * 1.5));
    expect([status, body.reason]).toEqual([413, "A picture can be at most 10 MB"]);
    // Chunked: no Content-Length for Bun's limit to check; the route's own cap stops it.
    const chunks = (n: number) =>
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(PNG);
          for (let i = 0; i < n; i++) c.enqueue(new Uint8Array(1024 * 1024));
          c.close();
        },
      });
    const r = await fetch(`http://${m.base}/m/t/${T}/attach`, { method: "POST", headers: m.auth, body: chunks(11) });
    expect(r.headers.get("content-length")).not.toBe("0");
    expect([r.status, ((await r.json()) as any).reason]).toEqual([413, "A picture can be at most 10 MB"]);
  });

  test("JSON requests are capped far below a picture", async () => {
    const [status, body] = await m.post(`/m/t/${T}/send`, { text: "x".repeat(300 * 1024) });
    expect([status, body]).toEqual([413, { ok: false, reason: "request too big" }]);
    expect((await m.post(`/m/t/${T}/keys`, { keys: ["enter"], pad: "x".repeat(300 * 1024) }))[0]).toBe(413);
  });

  test("download: the bytes with their type; unknown ids 404; token required", async () => {
    const [, { id }] = await upload(T, JPEG);
    const r = await fetch(`http://${m.base}/m/attachments/${id}`, { headers: m.auth });
    expect([r.status, r.headers.get("content-type"), r.headers.get("x-content-type-options")]).toEqual([200, "image/jpeg", "nosniff"]);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPEG);
    expect((await fetch(`http://${m.base}/m/attachments/${id}`)).status).toBe(401);
    expect((await fetch(`http://${m.base}/m/attachments/${"0".repeat(32)}`, { headers: m.auth })).status).toBe(404);
    expect((await fetch(`http://${m.base}/m/attachments/..%2Fmobile-token`, { headers: m.auth })).status).toBe(404);
  });

  test("send: pastes the files' paths on their own line, then the text", async () => {
    const [, a] = await upload(T, PNG);
    const [, b] = await upload(T, GIF);
    hc.clear();
    expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id, b.id] })).toEqual([200, { ok: true, working: false }]);
    const dir = join(m.dir, "attachments");
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([["send", "--json", "--", T, `\n${dir}/${a.id}.png ${dir}/${b.id}.gif\nwhat is this?`]]);
    expect(m.log.at(-1)).toMatch(new RegExp(`write ${T} send \\(2 pictures\\): ok$`));
    // Pictures alone are a message.
    hc.clear();
    expect((await m.post(`/m/t/${T}/send`, { text: "", attachments: [a.id] }))[0]).toBe(200);
    expect(hc.calls().filter((c) => c[0] === "send")[0]?.at(-1)).toBe(`\n${dir}/${a.id}.png`);
  });

  test("send: refuses bad, unknown and too many ids, and non-Claude terminals", async () => {
    const [, a] = await upload(T, PNG);
    hc.clear();
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: [a.id, a.id, a.id, a.id, a.id] }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: "nope" }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: [42] }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "", attachments: [] }))[0]).toBe(400);
    expect(await m.post(`/m/t/${T}/send`, { text: "x", attachments: [a.id, "f".repeat(32)] })).toEqual([404, { ok: false, reason: expect.stringContaining("attach it again") }]);
    expect((await m.post(`/m/t/${SHELL}/send`, { text: "x", attachments: [a.id] }))[0]).toBe(409);
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([]);
  });
});

describe("the transcript", () => {
  const dir = "/state/attachments";
  const A = "0123456789abcdef0123456789abcdef";
  const B = "fedcba9876543210fedcba9876543210";
  const idOf = (p: string) => (p.startsWith(`${dir}/`) ? (p.slice(dir.length + 1).match(/^([0-9a-f]{32})\./)?.[1] ?? null) : null);
  const img = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } };
  const prompt = (uuid: string, text: string, images: number) =>
    JSON.stringify({ type: "user", uuid, parentUuid: null, origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text }, ...Array(images).fill(img)] } });
  const sources = (uuid: string, parent: string, paths: string[]) =>
    JSON.stringify({ type: "user", uuid, parentUuid: parent, isMeta: true, message: { role: "user", content: paths.map((p) => ({ type: "text", text: `[Image: source: ${p}]` })) } });
  const users = (ops: any[]) => ops.filter((o) => o.op === "block" && o.block.kind === "user").map((o) => o.block);

  test("a prompt's pictures from the phone carry their ids; the markers leave the text", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const r = tr.push([prompt("u1", "[Image #1] [Image #2]what are these?", 2), sources("m1", "u1", [`${dir}/${A}.png`, `${dir}/${B}.jpg`])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "what are these?", images: 2, attachments: [A, B] }]);
    expect(r.again).toEqual([]);
    expect(JSON.stringify(r.ops)).not.toContain("iVBOR");
  });

  test("a session's first prompt: context lines between it and the source line", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const context = (uuid: string, parent: string) => JSON.stringify({ type: "attachment", uuid, parentUuid: parent, attachment: { type: "environment" } });
    const withPrompt = (line: string, promptId: string) => JSON.stringify({ ...JSON.parse(line), promptId });
    const r = tr.push([withPrompt(prompt("u1", "[Image #1]first", 1), "p1"), context("c1", "u1"), context("c2", "c1"), withPrompt(sources("m1", "c2", [`${dir}/${A}.png`]), "p1")]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "first", images: 1, attachments: [A] }]);
    // No promptId (an older Claude Code): the nearest prompt up the chain.
    const old = new Transcript({ attachmentOf: idOf }).push([prompt("u1", "[Image #1]first", 1), context("c1", "u1"), sources("m1", "c1", [`${dir}/${B}.jpg`])]);
    expect(users(old.ops)[0].attachments).toEqual([B]);
  });

  test("pasted at the desktop: counted, no ids", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const r = tr.push([prompt("u1", "[Image #1]look", 1), sources("m1", "u1", ["/Users/demo/Desktop/shot.png"])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "look", images: 1 }]);
    // A clipboard picture has no source line at all.
    expect(users(new Transcript({ attachmentOf: idOf }).push([prompt("u2", "[Image #3]", 1)]).ops)).toEqual([{ kind: "user", id: "u2", text: "", images: 1 }]);
  });

  test("the source line in a later read: the prompt is sent again, not stored twice", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const first = tr.push([prompt("u1", "[Image #1]hi", 1)]);
    expect(users(first.ops)[0]).not.toHaveProperty("attachments");
    const second = tr.push([sources("m1", "u1", [`${dir}/${A}.png`])]);
    expect(second.ops).toEqual([]);
    expect(users(second.again)).toEqual([{ kind: "user", id: "u1", text: "hi", images: 1, attachments: [A] }]);
    // The op stored from the first read is the same, now complete, block (history pages see it).
    expect(users(first.ops)[0].attachments).toEqual([A]);
  });

  test("without the matcher (the desktop page), nothing changes", () => {
    const r = new Transcript().push([prompt("u1", "[Image #1]hi", 1), sources("m1", "u1", [`${dir}/${A}.png`])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "hi", images: 1 }]);
  });
});

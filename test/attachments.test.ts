// Pictures from the phone: upload guards, storage, the send that pastes them, and the transcript
// side that tells the app which pictures in a prompt are its own.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { deflateSync } from "zlib";
import { Attachments, MAX_ATTACHMENT, pasteText, pngComplete, probe, sipsDecode, sniff } from "../src/attachments.ts";
import { ensureSubmitted, isPaste, NOT_SUBMITTED, sendTimeouts, TIMED_OUT, UNCONFIRMED } from "../src/input.ts";
import { Transcript } from "../src/parse.ts";
import { agent, fakeHc, startMobile, tmp } from "./helpers.ts";

/** macOS's decoder: the steps that need it are skipped where it doesn't exist. */
const HAS_SIPS = !!Bun.which("sips");

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const bytes = (...parts: (number[] | Uint8Array)[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};
const chunk = (type: string, data: Uint8Array | number[]) => {
  const body = bytes(text(type), data);
  return bytes(u32(data.length), body, u32(Bun.hash.crc32(body)));
};
const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ihdr = (w: number, h: number, interlace = 0) => chunk("IHDR", [...u32(w), ...u32(h), 8, 6, 0, 0, interlace]);
/** A real RGBA PNG. `stored`: no compression, so its size is about w × h × 4. */
export function png(w: number, h: number, o: { stored?: boolean; idat?: (data: Uint8Array) => Uint8Array } = {}) {
  const raw = new Uint8Array(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x & 255, y & 255, 128, 255], y * (1 + w * 4) + 1 + x * 4);
  const data = deflateSync(raw, { level: o.stored ? 0 : 6 });
  return bytes(SIG, ihdr(w, h), chunk("IDAT", o.idat ? o.idat(data) : data), chunk("IEND", []));
}
const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
// Tiny real pictures (16 × 9, a red to blue gradient), made with ImageMagick.
const JPEG = b64("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAJABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAYH/8QAFhABAQEAAAAAAAAAAAAAAAAAABVi/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAYEQADAQEAAAAAAAAAAAAAAAAABRZRof/aAAwDAQACEQMRAD8Ax6roq6TgrcGszgxasNP/2Q==");
const GIF = b64("R0lGODlhEAAJAPMAAP8AAN8AIL8AQJ8AYGAAn0AAvyAA3wAA/4AAgAAAAAAAAAAAAAAAAAAAAAAAAAAAACH5BAAAAAAALAAAAAAQAAkAAAQpEMhJKwg46x2E/2AoDGRpngOirmyLEHAsz0Rh33heGHzv/4aDcEgsHiIAOw==");
const WEBP_LOSSY = b64("UklGRlIAAABXRUJQVlA4IEYAAACwAgCdASoQAAkAAUAmJagCdLoBJgP4Bcf4HogFhHAA/vncB942Ypu//BOMWXQ4nGLLof+lwf+lwf/XFP1b/84p+rcfPuAA");
const WEBP_LOSSLESS = b64("UklGRkAAAABXRUJQVlA4TDQAAAAvDwACAEcQAoEUbnICgcTfskme/+gAZAAAIWQrSiGFFFJIIYUUTuHE1yGi//l5HMvQFEkA");
const WEBP_ALPHA = b64("UklGRpgAAABXRUJQVlA4WAoAAAAQAAAADwAACAAAQUxQSCsAAAABHyAQIOxoFW0jIoINihpJisrQuuEGWyuNP14wEdH/9F8wknMplXMZyQsfAFZQOCBGAAAAsAEAnQEqEAAJAAIANCWwAnQtIAIAAAD++IFv//Rg773SCv7fMD4+/W/wM//zmP/hpxtHX9MVy9x+4OP/+Dz/wHV/4ngAAA==");
const PNG = png(40, 30);

// Headers that parse, over data that doesn't (the review's crafted files), and headers only.
const riff = (chunkBytes: number[]) => bytes(text("RIFF"), [...u32(chunkBytes.length + 4)].reverse(), text("WEBP"), chunkBytes);
const CRAFTED = {
  pngJunk: bytes(SIG, ihdr(400, 300), new TextEncoder().encode("\0junkjunk".repeat(50)), text("IEND"), u32(0xae426082)),
  jpegZeros: bytes([0xff, 0xd8], [0xff, 0xc0, 0, 17, 8, 1, 44, 1, 144, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1], new Uint8Array(2000), [0xff, 0xd9]),
  webpEmpty: riff([...text("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...le24(7999), ...le24(7999), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  gifJunk: bytes(text("GIF89a"), le16(16), le16(9), [0, 0, 0], new Uint8Array(200).fill(0x99), [0x3b]),
};
const sof = (marker: number) => bytes([0xff, 0xd8], [0xff, marker, 0, 11, 8, 0, 9, 0, 16, 1, 1, 0x11, 0], [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0], [1, 2, 3], [0xff, 0xd9]);
const webpL = (w: number, h: number) => {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return riff([...text("VP8L"), 5, 0, 0, 0, 0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255, ...new Array(10).fill(0)]);
};
const webp = (w: number, h: number) => riff([...text("VP8 "), 10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(w), ...le16(h), 0, 0]);
const pngHeader = (w: number, h: number) => bytes(SIG, ihdr(w, h), chunk("IEND", []));

describe("sniff and probe (the header)", () => {
  test("the type from the first bytes", () => {
    expect([PNG, JPEG, GIF, WEBP_LOSSY].map(sniff)).toEqual(["png", "jpg", "gif", "webp"]);
    expect(sniff(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniff(new TextEncoder().encode("RIFF\x10\x00\x00\x00WAVEfmt "))).toBeNull();
    expect(sniff(new Uint8Array())).toBeNull();
  });

  test("the size from the header of each format", () => {
    expect(probe(PNG)).toEqual({ ext: "png", width: 40, height: 30 });
    for (const p of [JPEG, GIF, WEBP_LOSSY, WEBP_LOSSLESS]) expect(probe(p)).toMatchObject({ width: 16, height: 9 });
    expect(probe(WEBP_ALPHA)).toMatchObject({ ext: "webp", width: 16, height: 9 });
    expect(probe(webpL(7, 5))).toEqual({ ext: "webp", width: 7, height: 5 });
    expect(probe(webp(1080, 2400))).toEqual({ ext: "webp", width: 1080, height: 2400 });
  });

  test("refuses what only starts like a picture, is cut short, or is a JPEG kind many decoders refuse", () => {
    expect(probe(bytes([0xff, 0xd8, 0xff], new Uint8Array(4000)))).toBeNull(); // JPEG magic, then zeros
    expect(probe(PNG.subarray(0, 40))).toBeNull(); // no IEND
    expect(probe(JPEG.subarray(0, JPEG.length - 2))).toBeNull(); // no EOI
    expect(probe(bytes([0xff, 0xd8], [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0], [0xff, 0xd9]))).toBeNull(); // no frame header
    expect(probe(WEBP_LOSSY.subarray(0, 28))).toBeNull();
    expect(probe(riff([...text("VP8Z"), 0, 0, 0, 0, ...new Array(20).fill(0)]))).toBeNull();
    expect(probe(pngHeader(0, 10))).toBeNull();
    expect(probe(GIF.subarray(0, 13))).toBeNull();
    expect([0xc0, 0xc1, 0xc2].map((m) => probe(sof(m))?.width)).toEqual([16, 16, 16]);
    for (const m of [0xc3, 0xc5, 0xc7, 0xc9, 0xca, 0xcb, 0xcf]) expect(probe(sof(m))).toBeNull(); // lossless, hierarchical, arithmetic
  });
});

describe("pngComplete (a PNG to its last byte)", () => {
  test("real PNGs pass: stored, palette, interlaced, 16-bit", async () => {
    expect(await pngComplete(PNG)).toBe(true);
    expect(await pngComplete(png(33, 17, { stored: true }))).toBe(true);
    // ImageMagick, 13 × 7, Adam7: an 8-bit palette one and a 16-bit RGB one.
    expect(await pngComplete(b64("iVBORw0KGgoAAAANSUhEUgAAAA0AAAAHCAMAAAGTqQe+AAAAFVBMVEX/AADVACuqAFWAAIBVAKorANUAAP9u5hlIAAAAKklEQVQI12NgAAMWIIAxGJgggIENAhigACrKAgZQSQZGZMDAjAwYWJEBADAOARKleVDzAAAAAElFTkSuQmCC"))).toBe(true);
    expect(await pngComplete(b64("iVBORw0KGgoAAAANSUhEUgAAAA0AAAAHEAIAAAF7hbyYAAAAVUlEQVQoz62RwQnAMAwDT9Bpso/3yTz2PJkn/RVCGqpH72c4ZBlrTh60DBGQycZiHV1lQgQGAthDX1VHu6q+V1uS1UwjoJVT3zqxA/2vNNQKhvUHhxuypRsBKj5qJQAAAABJRU5ErkJggg=="))).toBe(true);
  });

  test("refuses cut-short data, bad CRCs, junk, and bytes after IEND", async () => {
    expect(await pngComplete(png(40, 30, { idat: (d) => d.subarray(0, d.length / 2) }))).toBe(false); // the data ends early
    expect(await pngComplete(png(40, 30, { idat: () => deflateSync(new Uint8Array(30 * (1 + 40 * 4) + 1)) }))).toBe(false); // more than promised
    const bad = PNG.slice();
    bad[40] = bad[40]! ^ 1; // inside IDAT: its CRC no longer matches
    expect(await pngComplete(bad)).toBe(false);
    expect(await pngComplete(CRAFTED.pngJunk)).toBe(false);
    expect(await pngComplete(bytes(PNG, [0]))).toBe(false);
    expect(await pngComplete(pngHeader(40, 30))).toBe(false); // no image data at all
  });
});

describe.skipIf(!HAS_SIPS)("sipsDecode (macOS's decoder)", () => {
  test("decodes real pictures of every type, not the crafted ones", async () => {
    const dir = tmp();
    const decodes = async (b: Uint8Array, name: string) => {
      writeFileSync(join(dir, name), b);
      return sipsDecode(join(dir, name));
    };
    for (const [name, b] of Object.entries({ "a.png": PNG, "a.jpg": JPEG, "a.gif": GIF, "a.webp": WEBP_LOSSY, "b.webp": WEBP_LOSSLESS, "c.webp": WEBP_ALPHA })) expect([name, await decodes(b, name)]).toEqual([name, true]);
    for (const [name, b] of Object.entries(CRAFTED)) expect([name, await decodes(b, name)]).toEqual([name, false]);
    expect(readdirSync(dir).filter((n) => n.includes("decoded"))).toEqual([]);
  });

  test("no decoder installed: null, so the header checks alone decide", async () => {
    expect(await sipsDecode("/nowhere.png", null)).toBeNull();
  });
});

test("sipsDecode: the path as its own argument, a tiny output, removed afterwards", async () => {
  const dir = tmp();
  const sips = join(dir, "sips");
  writeFileSync(sips, `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\nfor a in "$@"; do out="$a"; done\necho x > "$out"\n`, { mode: 0o755 });
  const pic = join(dir, "a b;$(x).png");
  expect(await sipsDecode(pic, sips)).toBe(true);
  expect(readFileSync(join(dir, "args"), "utf8").trim().split("\n")).toEqual(["-Z", "64", "-s", "format", "png", pic, "--out", `${pic}.decoded.png`]);
  expect(existsSync(`${pic}.decoded.png`)).toBe(false);
});

describe("Attachments", () => {
  test("saves under random ids, private, and finds them again", async () => {
    const a = new Attachments(tmp());
    const one = await a.save(PNG);
    const two = await a.save(PNG);
    if (!one.ok || !two.ok) throw new Error("not saved");
    expect(one).toEqual({ ok: true, id: expect.stringMatching(/^[0-9a-f]{32}$/), bytes: PNG.length, type: "image/png" });
    expect(one.id).not.toBe(two.id);
    const found = a.find(one.id)!;
    expect(found).toEqual({ path: join(a.dir, `${one.id}.png`), type: "image/png" });
    expect(statSync(found.path).mode & 0o777).toBe(0o600);
    expect(statSync(a.dir).mode & 0o777).toBe(0o700);
    expect(a.idOf(found.path)).toBe(one.id);
    expect(readdirSync(a.dir)).toHaveLength(2); // no upload leftovers
  });

  test("every type that decodes is kept", async () => {
    const a = new Attachments(tmp());
    for (const p of [JPEG, GIF, WEBP_LOSSY, WEBP_LOSSLESS, WEBP_ALPHA]) expect((await a.save(p)).ok).toBe(true);
  });

  test("refuses what isn't a picture, is damaged, too big, or too large for Claude", async () => {
    const a = new Attachments(tmp());
    const damaged = { ok: false as const, status: 415, reason: "This isn't a PNG, JPEG, WebP or GIF picture, or the file is damaged" };
    expect(await a.save(new TextEncoder().encode("#!/bin/sh\nrm -rf ~"))).toEqual(damaged);
    expect(await a.save(bytes([0xff, 0xd8, 0xff], new Uint8Array(100)))).toEqual(damaged);
    expect(await a.save(png(40, 30, { idat: (d) => d.subarray(0, d.length - 9) }))).toEqual(damaged); // cut short, macOS would show it
    expect(await a.save(new Uint8Array(MAX_ATTACHMENT + 1).fill(1))).toMatchObject({ ok: false, status: 413 });
    expect(await a.save(pngHeader(8001, 600))).toEqual({ ok: false, status: 422, reason: "The picture is 8001×600 pixels; Claude takes at most 8000 on a side" });
    expect(existsSync(a.dir)).toBe(false); // refused before anything is written
  });

  test.skipIf(!HAS_SIPS)("refuses the crafted files: headers that parse over data that doesn't decode", async () => {
    const a = new Attachments(tmp());
    for (const [name, b] of Object.entries(CRAFTED)) expect([name, (await a.save(b)).ok]).toEqual([name, false]);
    expect(readdirSync(a.dir)).toEqual([]); // nothing kept, no leftovers
  });

  test("what the decoder refuses isn't kept; no decoder: the header checks decide", async () => {
    const refusing = new Attachments(tmp(), { decode: async () => false });
    expect(await refusing.save(JPEG)).toMatchObject({ ok: false, status: 415 });
    expect(readdirSync(refusing.dir)).toEqual([]);
    const none = new Attachments(tmp(), { decode: async () => null });
    expect((await none.save(JPEG)).ok).toBe(true);
  });

  test("at most 2 decodes at once; the others wait their turn", async () => {
    let now = 0;
    let most = 0;
    const a = new Attachments(tmp(), {
      decode: async () => {
        most = Math.max(most, ++now);
        await Bun.sleep(30);
        now--;
        return true;
      },
    });
    const all = await Promise.all(Array.from({ length: 6 }, () => a.save(JPEG)));
    expect(all.every((r) => r.ok)).toBe(true);
    expect(most).toBe(2);
  });

  test("a full store never deletes another upload's files, and they don't count", async () => {
    let release!: () => void;
    const held = new Promise<void>((go) => (release = go));
    let first = true;
    const a = new Attachments(tmp(), {
      maxTotal: PNG.length * 2,
      decode: async () => {
        if (first) (first = false), await held; // the first upload is still being decoded
        return true;
      },
    });
    const slow = a.save(PNG);
    await Bun.sleep(20);
    const part = readdirSync(a.dir).filter((n) => n.startsWith(".upload-"));
    expect(part).toHaveLength(1);
    const old = Date.now() / 1000 - 30; // older than every kept picture, still too young to sweep
    utimesSync(join(a.dir, part[0]!), old, old);
    // Two more fill the store; the third makes room from kept pictures only.
    for (let i = 0; i < 3; i++) {
      const s = await a.save(PNG);
      expect(s.ok).toBe(true);
      const t = Date.now() / 1000 - 20 + i;
      if (s.ok) utimesSync(a.find(s.id)!.path, t, t);
    }
    release();
    expect((await slow).ok).toBe(true);
  });

  test("a full store makes room by deleting the oldest pictures", async () => {
    const one = PNG;
    const a = new Attachments(tmp(), { maxTotal: one.length * 3 });
    const ids: string[] = [];
    for (const i of [0, 1, 2]) {
      const s = await a.save(one);
      if (!s.ok) throw new Error("not saved");
      const t = Date.now() / 1000 - 3600 + i; // oldest first
      utimesSync(a.find(s.id)!.path, t, t);
      ids.push(s.id);
    }
    const t = Date.now() / 1000;
    utimesSync(a.find(ids[1]!)!.path, t, t); // newer than the third now
    expect((await a.save(one)).ok).toBe(true);
    expect(ids.map((id) => !!a.find(id))).toEqual([false, true, true]);
    expect(await a.save(png(120, 120))).toMatchObject({ ok: false, status: 507 }); // never fits
    expect(ids.map((id) => !!a.find(id))).toEqual([false, true, true]);
  });

  test("ids: only its own format, only its own folder", () => {
    const a = new Attachments(tmp());
    for (const bad of ["../mobile-token", "x".repeat(32), "ABCDEF0123456789ABCDEF0123456789", "", "0".repeat(31)]) expect(a.find(bad)).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.png"))).toBe("0123456789abcdef0123456789abcdef");
    expect(a.idOf("/Users/demo/shop/0123456789abcdef0123456789abcdef.png")).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.svg"))).toBeNull();
    expect(a.idOf(join(a.dir, "sub", "0123456789abcdef0123456789abcdef.png"))).toBeNull();
    expect(a.find(".upload-0123456789abcdef0123456789abcdef")).toBeNull();
  });

  test("forgets and deletes pictures after 7 days, and upload leftovers after a minute", async () => {
    const a = new Attachments(tmp());
    const s = await a.save(JPEG);
    if (!s.ok) throw new Error("not saved");
    const path = a.find(s.id)!.path;
    const old = (Date.now() - 7 * 24 * 3600 * 1000 - 1000) / 1000;
    utimesSync(path, old, old);
    expect(a.find(s.id)).toBeNull();
    const left = join(a.dir, ".upload-0123456789abcdef0123456789abcdef.png");
    writeFileSync(left, "x");
    utimesSync(left, Date.now() / 1000 - 120, Date.now() / 1000 - 120);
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
    hc.set("send", { started: true, status: "done", turn: 4 }); // as hc answers: it went working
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
    expect((await upload(T, bytes(PNG, new Uint8Array(MAX_ATTACHMENT))))[0]).toBe(413);
    expect((await upload(T, new Uint8Array()))[0]).toBe(400);
  });

  test("the real listener takes pictures up to the limit, also sent in chunks without a length", async () => {
    // A screenshot-sized picture (over Bun's 1 MiB default body limit), and one at the limit.
    const shot = png(640, 640, { stored: true });
    expect(shot.length).toBeGreaterThan(1.5 * 1024 * 1024);
    expect((await upload(T, shot))[1]).toMatchObject({ bytes: shot.length, type: "image/png" });
    const at = png(1600, 1600, { stored: true });
    expect(at.length).toBeGreaterThan(MAX_ATTACHMENT - 300_000);
    expect(at.length).toBeLessThanOrEqual(MAX_ATTACHMENT);
    expect((await upload(T, at))[0]).toBe(200);
    // Too big with a Content-Length: the bridge's own refusal, with a reason (not Bun's empty 413).
    const [status, body] = await upload(T, bytes(PNG, new Uint8Array(MAX_ATTACHMENT * 1.5)));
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

  test("send: an Enter Claude Code lost while it shrank the picture is pressed again", async () => {
    const [, a] = await upload(T, PNG);
    const screen = (box: string) => ({ text: ["⏺ Done.", rule, `❯ ${box}`, rule, "  status"].join("\n") });
    const write = (name: string, v: unknown) => `printf '%s' '${JSON.stringify(v)}' > "$FIX/${name}.json"`;
    const stuck = `${write(`read.${T}`, screen("[Image #3]what is this?"))}; echo '{"started":false,"status":"done","turn":4}'; exit 0`;
    const empty = screen("");
    const status = (state: string) => hc.set(`get.${T}`, { address: T, state: "live", status: { app: "claude-code", state } });
    try {
      // The paste lands whole, the Enter is lost; the next Enter sends it, and herdr shows it working.
      hc.script("send", stuck);
      hc.script("keys", `${write(`read.${T}`, empty)}; ${write(`get.${T}`, { address: T, state: "live", turn: 4, status: { app: "claude-code", state: "working" } })}`);
      hc.clear();
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual([200, { ok: true, working: false }]);
      expect(hc.calls().filter((c) => c[0] === "keys")).toEqual([["keys", "--json", "--", T, "enter"]]);
      expect(m.log.at(-1)).toMatch(new RegExp(`write ${T} send \\(1 picture, Enter pressed again ×1\\): ok$`));
      // It never empties: 3 Enters, then the person is told the message waits in the box.
      hc.script("keys", null);
      hc.set(`read.${T}`, empty);
      status("done");
      hc.clear();
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual([409, { ok: false, reason: NOT_SUBMITTED, unsent: true }]);
      expect(hc.calls().filter((c) => c[0] === "keys")).toHaveLength(3);
      // The box empties, but nothing says Claude took it (the owner cleared it?): not "sent".
      hc.set(`read.${T}`, empty);
      hc.script("send", `${write(`read.${T}`, empty)}; echo '{"started":false,"status":"done","turn":4}'; exit 0`);
      hc.clear();
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual([409, { ok: false, reason: UNCONFIRMED, unconfirmed: true }]);
      hc.script("send", stuck);
      // Claude is working (the send was queued, its Enter lost): never pressed, the same 409.
      hc.set(`read.${T}`, empty);
      status("working");
      hc.clear();
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual([409, { ok: false, reason: NOT_SUBMITTED, unsent: true }]);
      expect(hc.calls().filter((c) => c[0] === "keys")).toEqual([]);
      // The owner typed after it: never pressed, and the app learns it can't tell.
      status("done");
      hc.set(`read.${T}`, empty);
      hc.script("send", `${write(`read.${T}`, screen("[Image #3]what is this? and also"))}; echo '{"started":false,"status":"done","turn":4}'; exit 0`);
      hc.clear();
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual([409, { ok: false, reason: UNCONFIRMED, unconfirmed: true }]);
      expect(hc.calls().filter((c) => c[0] === "keys")).toEqual([]);
    } finally {
      hc.script("send", null);
      hc.script("keys", null);
      hc.set(`read.${T}`, empty);
      status("done");
    }
  }, 30_000);

  test("send: two picture sends to one terminal go one at a time", async () => {
    const [, a] = await upload(T, PNG);
    const screen = (box: string) => ({ text: ["⏺ Done.", rule, `❯ ${box}`, rule, "  status"].join("\n") });
    const write = (v: unknown) => `printf '%s' '${JSON.stringify(v)}' > "$FIX/read.${T}.json"`;
    hc.script("send", `${write(screen("[Image #3]one"))}; echo '{"started":false,"status":"done","turn":4}'; exit 0`);
    hc.script("keys", `${write(screen(""))}; printf '%s' '${JSON.stringify({ address: T, state: "live", turn: 5, status: { app: "claude-code", state: "done" } })}' > "$FIX/get.${T}.json"`);
    try {
      hc.clear();
      const both = await Promise.all(["one", "one"].map((text) => m.post(`/m/t/${T}/send`, { text, attachments: [a.id] })));
      expect(both.map(([status]) => status)).toEqual([200, 200]);
      // The second one's check and paste only after the first was confirmed.
      expect(hc.calls().map((c) => c[0]).filter((c) => c === "send" || c === "keys")).toEqual(["send", "keys", "send", "keys"]);
    } finally {
      hc.script("send", null);
      hc.script("keys", null);
      hc.set(`read.${T}`, screen(""));
      hc.set(`get.${T}`, { address: T, state: "live", status: { app: "claude-code", state: "done" } });
    }
  }, 30_000);

  test("send: hc timing out while typing in may have pasted already: unconfirmed, never a plain refusal", async () => {
    const [, a] = await upload(T, PNG);
    const before = { ...sendTimeouts };
    sendTimeouts.plain = sendTimeouts.overDraft = 300;
    hc.script("send", "exec sleep 5");
    try {
      const timedOut: [number, unknown] = [409, { ok: false, reason: TIMED_OUT, unconfirmed: true }];
      expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id] })).toEqual(timedOut);
      expect(await m.post(`/m/t/${T}/send`, { text: "just text" })).toEqual(timedOut);
      expect(await m.post(`/m/t/${T}/send`, { text: "over a draft", overDraft: true })).toEqual(timedOut);
      const [status, body] = await m.post(`/m/t/${SHELL}/send`, { text: "ls" }); // not Claude Code
      expect([status, body.unconfirmed, body.reason]).toEqual([409, true, expect.stringContaining("may be there already")]);
    } finally {
      Object.assign(sendTimeouts, before);
      hc.script("send", null);
    }
  }, 30_000);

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

describe("the lost Enter after a picture paste", () => {
  test("isPaste: exactly the draft, this send's picture tokens, then the text or its paste token", () => {
    expect(isPaste("[Image #3]what is this?", "", 1, "what is this?")).toBe(true);
    expect(isPaste("[Image #1] [Image #2]two pictures here", "", 2, "two pictures here")).toBe(true);
    expect(isPaste("[Image #3]", "", 1, "")).toBe(true);
    expect(isPaste("my draft[Image #19]over the draft", "my draft", 1, "over the draft")).toBe(true);
    expect(isPaste("[Image #6]word word\nword word", "", 1, "word word word word")).toBe(true); // wrapped
    expect(isPaste("[Image #4][Pasted text #5 +29 lines]", "", 1, "x\n".repeat(29) + "x")).toBe(true);
    expect(isPaste("[Image #17][Pasted text #18 +1 line]", "", 1, "y\nz")).toBe(true);
    expect(isPaste("[Image #15][Pasted text #16]", "", 1, "x".repeat(3000))).toBe(true);
  });

  test("isPaste: anything the owner typed, pasted or changed is not this paste", () => {
    expect(isPaste("[Image #1] please also del", "", 1, "")).toBe(false); // typing after a pictures-only paste
    expect(isPaste("[Image #2] rm -rf build", "", 1, "")).toBe(false);
    expect(isPaste("[Image #1] [Image #2]", "", 1, "")).toBe(false); // another picture
    expect(isPaste("[Image #1] [Image #3]hi", "", 2, "hi")).toBe(false); // not this send's numbers
    expect(isPaste("[Image #4][Pasted text #5 +2 lines]", "", 1, "")).toBe(false); // the owner's own paste
    expect(isPaste("[Image #4][Pasted text #5 +29 lines][Pasted text #6 +2 lines]", "", 1, "x\n".repeat(29) + "x")).toBe(false);
    expect(isPaste("[Image #4][Pasted text #5 +3 lines]", "", 1, "x\n".repeat(29) + "x")).toBe(false); // another count
    expect(isPaste("[Image #3]what is this? and more", "", 1, "what is this?")).toBe(false);
    expect(isPaste("[Image #3]what is", "", 1, "what is this?")).toBe(false);
    expect(isPaste("[Image #3]what is this?", "my draft", 1, "what is this?")).toBe(false); // the draft is gone
    expect(isPaste("new draft[Image #3]what is this?", "my draft", 1, "what is this?")).toBe(false);
    expect(isPaste("what is this?", "", 1, "what is this?")).toBe(false);
  });

  const box = (b: string) => ["⏺ Done.", "─".repeat(40), `❯ ${b}`, "─".repeat(40), "  status"].join("\n");
  const DIALOG = ["⏺ Bash(ls)", "─".repeat(40), " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n");
  type Herdr = { state: string | null; turn: number | null } | null;
  const IDLE: Herdr = { state: "done", turn: 4 };
  const WORKING: Herdr = { state: "working", turn: 4 };
  /** Screens in turn and herdr's answers in turn (each list's last repeats); records the read
   *  count at each press. */
  const io = (screens: (string | null)[], herdrs: Herdr[] = [IDLE]) => {
    const pressed: number[] = [];
    let reads = 0;
    let asked = 0;
    return {
      pressed,
      io: {
        screen: async () => screens[Math.min(reads++, screens.length - 1)]!,
        herdr: async () => herdrs[Math.min(asked++, herdrs.length - 1)]!,
        enter: async () => void pressed.push(reads),
        sleep: async () => {},
      },
    };
  };
  const o = { polls: 16, every: 0, enters: 3 };
  // Claude idle at the send; hc send saw no start (the Enter was lost, or not yet known).
  const paste = { draft: "", pictures: 1, text: "x", working: false, sent: { turn: 4, started: false } };
  const tookIt = { ...paste, sent: { turn: 4, started: true } };
  const P = box("[Image #1]x");

  test("sent: the paste is gone and there is evidence Claude took it", async () => {
    let r = io([box("")]);
    expect([await ensureSubmitted(r.io, tookIt, o), r.pressed]).toEqual([{ result: "sent", enters: 0 }, []]); // hc send saw it start
    r = io([box('Try "fix lint errors"')], [WORKING]); // a placeholder has no token; herdr shows it working
    expect((await ensureSubmitted(r.io, paste, o)).result).toBe("sent");
    r = io([box("")], [{ state: "done", turn: 5 }]); // a quick turn already over
    expect((await ensureSubmitted(r.io, paste, o)).result).toBe("sent");
    r = io([DIALOG], [WORKING]); // a dialog from its turn
    expect((await ensureSubmitted(r.io, paste, o)).result).toBe("sent");
    r = io([box("")]); // Claude working at the send: the message is queued, its turn comes later
    expect((await ensureSubmitted(r.io, { ...paste, working: true }, o)).result).toBe("sent");
  });

  test("gone without evidence is not sent: the owner deleted the tokens or cleared the box, a redraw, an overlay", async () => {
    for (const screen of [box("x"), box(""), DIALOG, null]) {
      const r = io([screen]);
      expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    }
    // After the paste showed: the owner deletes only the tokens.
    const r = io([P, box("x")]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
  });

  test("stuck: Enter after two equal reads and one more right before; then sent on evidence; never: stuck after 3", async () => {
    let r = io([P, P, P, box("")], [IDLE, WORKING]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "sent", enters: 1 }, [3]]);
    r = io([P]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "stuck", enters: 3 }, [3, 6, 9]]);
  });

  test("a changed box: unconfirmed after two equal reads, no Enter; one odd read in between is not enough", async () => {
    let r = io([P, box("[Image #1]x and more")]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    // Pictures only, the owner types after the token and pauses: never sent for them.
    r = io([box("[Image #1]"), box("[Image #1] please also del")]);
    expect([await ensureSubmitted(r.io, { ...paste, text: "" }, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    r = io([box("[Image #2] rm -rf build")]);
    expect([await ensureSubmitted(r.io, { ...paste, text: "" }, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    // The owner's own paste token after a long text's.
    const long = "x\n".repeat(29) + "x";
    r = io([box("[Image #4][Pasted text #5 +29 lines]"), box("[Image #4][Pasted text #5 +29 lines][Pasted text #6 +2 lines]")]);
    expect([await ensureSubmitted(r.io, { ...paste, text: long }, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    // The box changes, then changes again and pauses.
    r = io([P, box("[Image #1]xy"), box("[Image #1]xyz")]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    // Changed between the status check and the press: no press.
    r = io([P, P, box("[Image #1]x!")]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
    // A half-drawn paste (the tokens before the text) on one read, then the paste, then sent.
    r = io([box("[Image #1]"), P, box("")], [IDLE]);
    expect([await ensureSubmitted(r.io, tookIt, o), r.pressed]).toEqual([{ result: "sent", enters: 0 }, []]);
  });

  test("Claude working or blocked: never pressed; the message is reported as waiting in the box", async () => {
    let r = io([P], [WORKING]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "stuck", enters: 0 }, []]);
    r = io([P], [{ state: "blocked", turn: 4 }]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "stuck", enters: 0 }, []]);
    r = io([P], [null]); // herdr doesn't answer
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "stuck", enters: 0 }, []]);
    // The turn ends: then pressed (read 3 waited for the working turn; 4 is the read right before the press).
    r = io([P, P, P, P, P, box("")], [WORKING, IDLE, WORKING]);
    expect([await ensureSubmitted(r.io, paste, o), r.pressed]).toEqual([{ result: "sent", enters: 1 }, [4]]);
  });

  test("a dialog while Claude was working at the send: not confirmed", async () => {
    const r = io([DIALOG], [WORKING]);
    expect([await ensureSubmitted(r.io, { ...paste, working: true }, o), r.pressed]).toEqual([{ result: "unconfirmed", enters: 0 }, []]);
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

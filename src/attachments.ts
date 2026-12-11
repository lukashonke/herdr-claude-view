// Pictures sent from the phone. Each one is a file in the bridge's own state folder, named by a
// random id: never in a project, so git never sees it. Claude Code gets it by its path, pasted
// alone on a line, which it turns into an attached image (see pasteText). Files are deleted
// 7 days after upload.

import { randomBytes } from "crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import { basename, dirname, join } from "path";
import { createInflate, crc32 } from "zlib";

export const MAX_ATTACHMENT = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_SEND = 4;
const MAX_TOTAL = 500 * 1024 * 1024; // the whole folder
const KEEP_MS = 7 * 24 * 3600 * 1000;

const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const;
type Ext = keyof typeof TYPES;
const ID = /^[0-9a-f]{32}$/;
const PART = ".upload-"; // a picture being checked, and its decoded copy; swept after a minute if left behind
const MAX_DECODES = 2; // at once
const FILE = /^([0-9a-f]{32})\.(png|jpg|webp|gif)$/;

/** The picture's type from its first bytes; null when it is none of the four. */
export function sniff(b: Uint8Array): Ext | null {
  if (at(b, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(b, 0, 0xff, 0xd8, 0xff)) return "jpg";
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "gif";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  return null;
}

/** Claude's API refuses a picture larger than this on a side. */
export const MAX_SIDE = 8000;

/**
 * The picture's type and size from its header, or null when the header doesn't parse or the file
 * is cut short. A picture Claude's API can't process breaks every later call of that session
 * (until /clear or a rewind), so only what parses is ever pasted.
 */
export function probe(b: Uint8Array): { ext: Ext; width: number; height: number } | null {
  const ext = sniff(b);
  let size: { width: number; height: number } | null = null;
  try {
    size = ext ? dimensions(ext, b) : null;
  } catch {} // a header that points past the end
  return ext && size && size.width > 0 && size.height > 0 ? { ext, ...size } : null;
}

function dimensions(ext: Ext, b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tail = (s: string) => new TextDecoder("latin1").decode(b.subarray(Math.max(0, b.length - 1024))).includes(s);
  switch (ext) {
    case "png": // the first chunk is IHDR; the file ends with IEND
      if (b.length < 33 || !ascii(b, 12, "IHDR") || !tail("IEND")) return null;
      return { width: v.getUint32(16), height: v.getUint32(20) };
    case "gif": // the logical screen descriptor; the file ends with the trailer
      if (b.length < 14 || !b.subarray(-16).includes(0x3b)) return null;
      return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    case "webp": {
      if (b.length < 30 || v.getUint32(4, true) + 8 > b.length) return null; // cut short
      if (ascii(b, 12, "VP8 ") && at(b, 23, 0x9d, 0x01, 0x2a)) return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
      if (ascii(b, 12, "VP8L") && b[20] === 0x2f) {
        const bits = v.getUint32(21, true);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      const u24 = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
      if (ascii(b, 12, "VP8X")) return { width: u24(24) + 1, height: u24(27) + 1 };
      return null;
    }
    case "jpg": {
      // Segments up to the first frame header (SOF), which holds the size; the file ends with EOI.
      if (!(b.length > 4 && b.subarray(-1024).some((x, i, t) => x === 0xff && t[i + 1] === 0xd9))) return null;
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const m = b[i + 1]!;
        if (m === 0xff) {
          i++; // fill byte
          continue;
        }
        if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
          i += 2;
          continue;
        }
        if (m === 0xd9 || m === 0xda) return null; // the image data or the end before any frame header
        // Baseline, extended and progressive Huffman only: lossless, hierarchical and arithmetic-coded
        // frames are refused by many decoders.
        if (m === 0xc0 || m === 0xc1 || m === 0xc2) return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
        if (m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return null;
        i += 2 + v.getUint16(i + 2);
      }
      return null;
    }
  }
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

/**
 * A PNG checked to the last byte: every chunk's CRC, IHDR first, no unknown critical chunk, IEND
 * last, and the image data inflating to exactly the size its header promises. macOS's decoder
 * shows a PNG whose data is cut short (the rest grey), but Claude's API refuses it.
 */
export async function pngComplete(b: Uint8Array): Promise<boolean> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const idat: Uint8Array[] = [];
  let header: { w: number; h: number; depth: number; color: number; interlace: number } | null = null;
  let palette = false;
  let p = 8;
  for (;;) {
    if (p + 12 > b.length) return false;
    const len = v.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (p + 12 + len > b.length || crc32(b.subarray(p + 4, p + 8 + len)) !== v.getUint32(p + 8 + len)) return false;
    const data = b.subarray(p + 8, p + 8 + len);
    p += 12 + len;
    if (!header && type !== "IHDR") return false;
    if (type === "IHDR") {
      if (header || len !== 13) return false;
      header = { w: v.getUint32(16), h: v.getUint32(20), depth: data[8]!, color: data[9]!, interlace: data[12]! };
    } else if (type === "PLTE") palette = true;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    else if (type.charCodeAt(0) < 97) return false; // an unknown critical chunk
  }
  if (p !== b.length || !header || !idat.length) return false;
  const { w, h, depth, color, interlace } = header;
  if (!DEPTHS[color]?.includes(depth) || interlace > 1 || (color === 3 && !palette)) return false;
  const bits = depth * CHANNELS[color]!;
  const rows = (pw: number, ph: number) => (pw && ph ? ph * (1 + Math.ceil((pw * bits) / 8)) : 0);
  const pass = (x0: number, dx: number, y0: number, dy: number) => rows(Math.max(0, Math.ceil((w - x0) / dx)), Math.max(0, Math.ceil((h - y0) / dy)));
  const expected = interlace
    ? pass(0, 8, 0, 8) + pass(4, 8, 0, 8) + pass(0, 4, 4, 8) + pass(2, 4, 0, 4) + pass(0, 2, 2, 4) + pass(1, 2, 0, 2) + pass(0, 1, 1, 2)
    : rows(w, h);
  return (await inflated(idat, expected)) === expected;
}

/** How many bytes the zlib stream inflates to, counted without keeping them; -1 when it is broken
 *  or cut short, expected + 1 as soon as it passes `expected`. */
function inflated(parts: Uint8Array[], expected: number): Promise<number> {
  return new Promise((resolve) => {
    const z = createInflate();
    let n = 0;
    z.on("data", (d: Buffer) => {
      n += d.length;
      if (n > expected) z.destroy(), resolve(expected + 1);
    });
    z.on("error", () => resolve(-1));
    z.on("end", () => resolve(n));
    for (const part of parts) z.write(part);
    z.end();
  });
}

/** Decodes the file for real; true when it decodes, null when no decoder is installed. */
export type Decoder = (path: string) => Promise<boolean | null>;

const SIPS = Bun.which("sips");

/** macOS's own image decoder (ImageIO, through `sips`): the whole picture is decoded to scale it
 *  into a throwaway PNG of at most 64 pixels (a full-size one of a noisy 8000 × 8000 picture would
 *  be ~190 MB). ImageIO doesn't fall back to a JPEG's embedded thumbnail for this (checked). */
export async function sipsDecode(path: string, sips = SIPS): Promise<boolean | null> {
  if (!sips) return null;
  const out = `${path}.decoded.png`;
  try {
    const p = Bun.spawn([sips, "-Z", "64", "-s", "format", "png", path, "--out", out], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    const timer = setTimeout(() => p.kill(9), 15_000);
    const code = await p.exited;
    clearTimeout(timer);
    return code === 0 && existsSync(out);
  } catch {
    return false;
  } finally {
    rmSync(out, { force: true });
  }
}

const at = (b: Uint8Array, i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
const ascii = (b: Uint8Array, i: number, s: string) => at(b, i, ...[...s].map((c) => c.charCodeAt(0)));

export type Saved = { ok: true; id: string; bytes: number; type: string } | { ok: false; status: number; reason: string };

export class Attachments {
  readonly dir: string;
  private maxTotal: number;
  private keepMs: number;
  private decode: Decoder;
  private slots: number;
  private waiting: (() => void)[] = [];

  constructor(stateDir: string, o: { maxTotal?: number; keepMs?: number; decode?: Decoder; decodes?: number } = {}) {
    this.dir = join(stateDir, "attachments");
    this.maxTotal = o.maxTotal ?? MAX_TOTAL;
    this.keepMs = o.keepMs ?? KEEP_MS;
    this.decode = o.decode ?? sipsDecode;
    this.slots = o.decodes ?? MAX_DECODES;
  }

  /**
   * Keeps the picture; refuses anything that isn't one of the four types, doesn't parse or decode,
   * or is too big. The header is the cheap first gate (and gives the size); a PNG is then checked
   * to its last byte, and every picture is decoded by macOS before it is kept.
   */
  async save(bytes: Uint8Array): Promise<Saved> {
    if (bytes.length > MAX_ATTACHMENT) return { ok: false, status: 413, reason: `A picture can be at most ${MAX_ATTACHMENT / 1024 / 1024} MB` };
    const damaged: Saved = { ok: false, status: 415, reason: "This isn't a PNG, JPEG, WebP or GIF picture, or the file is damaged" };
    const pic = probe(bytes);
    if (!pic) return damaged;
    if (pic.width > MAX_SIDE || pic.height > MAX_SIDE)
      return { ok: false, status: 422, reason: `The picture is ${pic.width}×${pic.height} pixels; Claude takes at most ${MAX_SIDE} on a side` };
    if (pic.ext === "png" && !(await pngComplete(bytes))) return damaged;
    // A few decodes at a time; the others wait their turn, their bytes still in memory.
    if (this.slots > 0) this.slots--;
    else await new Promise<void>((go) => this.waiting.push(go));
    try {
      this.sweep();
      if (!this.makeRoom(bytes.length)) return { ok: false, status: 507, reason: "The computer's folder for pictures is full; try again later" };
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      chmodSync(this.dir, 0o700);
      const id = randomBytes(16).toString("hex");
      // Written whole under a name nothing serves, decoded, then renamed: Claude never reads a
      // half-written or undecodable picture.
      const part = join(this.dir, `${PART}${id}.${pic.ext}`);
      writeFileSync(part, bytes, { mode: 0o600 });
      if ((await this.decode(part)) === false) {
        rmSync(part, { force: true });
        return damaged;
      }
      renameSync(part, join(this.dir, `${id}.${pic.ext}`));
      return { ok: true, id, bytes: bytes.length, type: TYPES[pic.ext] };
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.slots++;
    }
  }

  /** Deletes the oldest pictures until `bytes` more fit under the cap; false when they never can.
   *  Only kept pictures count and are deleted: another upload's files are left alone. */
  private makeRoom(bytes: number): boolean {
    if (bytes > this.maxTotal) return false;
    const files = this.names()
      .filter((name) => FILE.test(name))
      .map((name) => {
        try {
          const st = statSync(join(this.dir, name));
          return { name, size: st.size, at: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((f) => f !== null)
      .sort((a, b) => a.at - b.at);
    let used = files.reduce((n, f) => n + f.size, 0);
    for (const f of files) {
      if (used + bytes <= this.maxTotal) break;
      rmSync(join(this.dir, f.name), { force: true });
      used -= f.size;
    }
    return used + bytes <= this.maxTotal;
  }

  /** The picture's file and type; null when the id is malformed, unknown or expired. */
  find(id: string): { path: string; type: string } | null {
    if (!ID.test(id)) return null;
    for (const ext of Object.keys(TYPES) as Ext[]) {
      const path = join(this.dir, `${id}.${ext}`);
      try {
        const st = statSync(path);
        if (st.isFile() && Date.now() - st.mtimeMs < this.keepMs) return { path, type: TYPES[ext] };
      } catch {}
    }
    return null;
  }

  /** The attachment id of a picture file Claude Code names in its transcript; null when it isn't ours. */
  idOf(path: string): string | null {
    if (dirname(path) !== this.dir) return null;
    return basename(path).match(FILE)?.[1] ?? null;
  }

  /** Deletes pictures older than 7 days, and upload leftovers. */
  sweep(now = Date.now()) {
    for (const name of this.names()) {
      const path = join(this.dir, name);
      try {
        if (now - statSync(path).mtimeMs >= this.keepMs || (name.startsWith(PART) && now - statSync(path).mtimeMs > 60_000)) rmSync(path, { force: true });
      } catch {}
    }
  }

  private names(): string[] {
    try {
      return readdirSync(this.dir);
    } catch {
      return [];
    }
  }
}

/**
 * What to paste into Claude Code for a message with pictures. Claude Code turns a pasted line that
 * holds only image paths into attached images ("[Image #1] [Image #2]") and drops that line; text
 * mixed into the same line stays text, and Claude would then read the files with its Read tool,
 * which asks for permission outside the project. So the paths come alone, first, after a line
 * break: that break also keeps them off a draft already in the box (an overDraft send).
 */
export function pasteText(paths: string[], text: string): string {
  if (!paths.length) return text;
  const line = paths.join(" ");
  return text.trim() ? `\n${line}\n${text}` : `\n${line}`;
}

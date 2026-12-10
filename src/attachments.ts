// Pictures sent from the phone. Each one is a file in the bridge's own state folder, named by a
// random id: never in a project, so git never sees it. Claude Code gets it by its path, pasted
// alone on a line, which it turns into an attached image (see pasteText). Files are deleted
// 7 days after upload.

import { randomBytes } from "crypto";
import { chmodSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import { basename, dirname, join } from "path";

export const MAX_ATTACHMENT = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_SEND = 4;
const MAX_TOTAL = 500 * 1024 * 1024; // the whole folder
const KEEP_MS = 7 * 24 * 3600 * 1000;

const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const;
type Ext = keyof typeof TYPES;
const ID = /^[0-9a-f]{32}$/;
const FILE = /^([0-9a-f]{32})\.(png|jpg|webp|gif)$/;

/** The picture's type from its first bytes; null when it is none of the four. */
export function sniff(b: Uint8Array): Ext | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  const ascii = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)));
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
  return null;
}

export type Saved = { ok: true; id: string; bytes: number; type: string } | { ok: false; status: number; reason: string };

export class Attachments {
  readonly dir: string;
  private maxTotal: number;
  private keepMs: number;

  constructor(stateDir: string, o: { maxTotal?: number; keepMs?: number } = {}) {
    this.dir = join(stateDir, "attachments");
    this.maxTotal = o.maxTotal ?? MAX_TOTAL;
    this.keepMs = o.keepMs ?? KEEP_MS;
  }

  /** Keeps the picture; refuses anything that isn't one of the four types or is too big. */
  save(bytes: Uint8Array): Saved {
    if (bytes.length > MAX_ATTACHMENT) return { ok: false, status: 413, reason: `A picture can be at most ${MAX_ATTACHMENT / 1024 / 1024} MB` };
    const ext = sniff(bytes);
    if (!ext) return { ok: false, status: 415, reason: "Not a PNG, JPEG, WebP or GIF picture" };
    this.sweep();
    if (this.used() + bytes.length > this.maxTotal) return { ok: false, status: 507, reason: "The computer's folder for pictures is full; try again later" };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    const id = randomBytes(16).toString("hex");
    const file = join(this.dir, `${id}.${ext}`);
    // Written whole, then renamed, so Claude never reads half a picture.
    writeFileSync(`${file}.part`, bytes, { mode: 0o600 });
    renameSync(`${file}.part`, file);
    return { ok: true, id, bytes: bytes.length, type: TYPES[ext] };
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
        if (now - statSync(path).mtimeMs >= this.keepMs || (name.endsWith(".part") && now - statSync(path).mtimeMs > 60_000)) rmSync(path, { force: true });
      } catch {}
    }
  }

  private used() {
    let total = 0;
    for (const name of this.names())
      try {
        total += statSync(join(this.dir, name)).size;
      } catch {}
    return total;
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

/**
 * Reads a request body, refusing it (null) once it passes `max` bytes. A refused body is still read
 * to its end, up to 4 × max, and dropped: Bun keeps the connection open for the client's next
 * request, which would otherwise wait behind the unread rest and fail.
 */
export async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(req.headers.get("content-length") ?? NaN);
  if (declared > 4 * max) return null;
  if (!req.body) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let n = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > 4 * max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    if (n <= max) parts.push(value);
  }
  if (n > max) return null;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
}

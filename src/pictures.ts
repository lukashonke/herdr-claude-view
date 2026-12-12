// Pictures an agent made, looked at or named, shown in the chat. An agent's conversation names
// them by path: a generated image's saved file, an image it read, a path in its reply. Each one
// that is a picture file on this computer gets an id (a hash of its path) the phone loads it by,
// through the same route as the pictures the phone sent. Only files named this way are served,
// and only while they still are pictures.

import { createHash } from "crypto";
import { closeSync, openSync, readSync, realpathSync, statSync } from "fs";
import { homedir } from "os";
import { isAbsolute, join } from "path";
import { sniff } from "./attachments.ts";
import type { Block, Op } from "./parse.ts";

/** A picture bigger than this is not shown. */
export const MAX_SHOWN = 30 * 1024 * 1024;
/** Pictures under one message. */
export const MAX_PER_BLOCK = 8;
const MAX_KNOWN = 5000;
const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" } as const;
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;
// A path in prose: no spaces or brackets, not part of a URL or a longer word.
const IN_TEXT = /(?<![\w:/.~\\-])(?:file:\/\/)?((?:~\/|\.{0,2}\/)?[^\s"'`<>()[\]{}*|,;:]+\.(?:png|jpe?g|webp|gif))(?![\w/]|\.\w)/gi;

/** The picture paths a text names, in order, each once. */
export function pathsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(IN_TEXT)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

/** The picture files the bridge may serve: the ones a conversation named. */
export class Shown {
  private paths = new Map<string, string>();

  /** The id of the picture at this path (a file URL, `~/…`, or relative to `cwd`); null when it
   *  isn't a picture file of a size worth sending. */
  idOf(raw: string, cwd?: string): string | null {
    let p = raw;
    if (p.startsWith("file://")) {
      try {
        p = decodeURIComponent(p.slice(7));
      } catch {
        return null;
      }
    }
    if (p.startsWith("~/")) p = join(homedir(), p.slice(2));
    if (!isAbsolute(p)) {
      if (!cwd) return null;
      p = join(cwd, p);
    }
    if (!IMAGE.test(p)) return null;
    try {
      p = realpathSync(p);
    } catch {
      return null;
    }
    if (!typeOf(p)) return null;
    const id = createHash("sha256").update(p).digest("hex").slice(0, 32);
    this.paths.delete(id);
    this.paths.set(id, p);
    if (this.paths.size > MAX_KNOWN) this.paths.delete(this.paths.keys().next().value!);
    return id;
  }

  /** The file and type of a picture named before; null when unknown, gone or no longer a picture. */
  find(id: string): { path: string; type: string } | null {
    const path = this.paths.get(id);
    const type = path ? typeOf(path) : null;
    return path && type ? { path, type } : null;
  }
}

/** The picture type of a file by its first bytes; null when it is none, too big or unreadable. */
function typeOf(path: string): string | null {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > MAX_SHOWN) return null;
    const fd = openSync(path, "r");
    try {
      const head = new Uint8Array(32);
      const n = readSync(fd, head, 0, 32, 0);
      const ext = sniff(head.subarray(0, n));
      return ext ? TYPES[ext] : null;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Adds the pictures to a conversation's ops as they pass: a reply gets the ones its text names;
 * an image the agent read, and one it generated (its result says where it was saved), follow
 * their call as a block of pictures alone. Blocks without pictures pass untouched.
 */
export class PictureOps {
  private reads = new Map<string, string>(); // the id of a call that reads an image -> its path
  private gens = new Set<string>(); // ids of calls that generate one

  constructor(
    private shown: Shown,
    private cwd: () => string | undefined,
  ) {}

  reset() {
    this.reads.clear();
    this.gens.clear();
  }

  add(ops: readonly Op[]): Op[] {
    const out: Op[] = [];
    for (const op of ops) {
      if (op.op === "block") {
        const b = op.block;
        if (b.kind === "text") {
          const pictures = this.ids(pathsIn(b.text));
          out.push(pictures.length ? { op: "block", block: { ...b, pictures } } : op);
          continue;
        }
        if (b.kind === "tool") {
          const path = b.input.file_path;
          if (b.name === "Read" && typeof path === "string" && IMAGE.test(path)) this.reads.set(b.id, path);
          else if (b.name === "ImageGen") this.gens.add(b.id);
        }
        out.push(op);
        continue;
      }
      out.push(op);
      const read = this.reads.get(op.id);
      const made = this.gens.has(op.id);
      this.reads.delete(op.id);
      this.gens.delete(op.id);
      if (op.isError) continue;
      const pictures = this.ids(read ? [read] : made ? pathsIn(op.text) : []);
      if (pictures.length) out.push({ op: "block", block: { kind: "text", id: `${op.id}:pictures`, text: "", pictures } satisfies Block });
    }
    return out;
  }

  private ids(paths: string[]): string[] {
    const cwd = this.cwd();
    const ids: string[] = [];
    for (const p of paths) {
      const id = this.shown.idOf(p, cwd);
      if (id && !ids.includes(id)) ids.push(id);
      if (ids.length === MAX_PER_BLOCK) break;
    }
    return ids;
  }
}

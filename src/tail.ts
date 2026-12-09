import { closeSync, openSync, readSync, statSync } from "fs";

/** Reads the complete lines appended to a file since the last call. A half-written last line waits. */
export class Tail {
  private offset = 0;
  private partial = Buffer.alloc(0);
  mtimeMs = 0;
  /** Bytes left to read after the last read. */
  behind = 0;

  constructor(readonly path: string) {}

  /** New complete lines, or null when the file is gone, unreadable or shrank (the caller starts
   *  over). `max`: read at most this many bytes now; `behind` then says whether more is waiting. */
  read(max = Infinity): string[] | null {
    let size: number;
    let buf: Buffer;
    try {
      const st = statSync(this.path);
      size = st.size;
      this.mtimeMs = st.mtimeMs;
      if (size < this.offset) return null;
      if (size === this.offset) {
        this.behind = 0;
        return [];
      }
      buf = Buffer.alloc(Math.min(size - this.offset, max));
      // The file can vanish or turn unreadable between the stat and the open.
      const fd = openSync(this.path, "r");
      try {
        readSync(fd, buf, 0, buf.length, this.offset);
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
    this.offset += buf.length;
    this.behind = size - this.offset;
    // Split on the byte, not the string, so a multi-byte character cut by a write in progress stays whole.
    const end = buf.lastIndexOf(0x0a);
    if (end < 0) {
      this.partial = Buffer.concat([this.partial, buf]);
      return [];
    }
    const done = Buffer.concat([this.partial, buf.subarray(0, end)]);
    this.partial = Buffer.from(buf.subarray(end + 1));
    return done.toString("utf8").split("\n");
  }
}

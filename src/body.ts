// Request bodies with a size cap, read before anything is parsed. The listeners' own limit
// (MAX_BODY, Bun's maxRequestBodySize) only applies to bodies that declare a Content-Length; a
// chunked body passes it, so every route reads through these.

import { MAX_ATTACHMENT } from "./attachments.ts";

/** The listeners' limit: twice the largest picture, so a picture somewhat over its limit still
 *  reaches the route and gets its reason (Bun's own refusal is an empty 413). */
export const MAX_BODY = 2 * MAX_ATTACHMENT;
/** A JSON request (send, keys, answer, a new terminal): far above the longest message. */
export const MAX_JSON = 256 * 1024;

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

/** A JSON body: `{ value }` (null when it isn't JSON), or null when it is over `max` bytes. */
export async function readJson(req: Request, max = MAX_JSON): Promise<{ value: unknown } | null> {
  const bytes = await readCapped(req, max);
  if (!bytes) return null;
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { value: null };
  }
}

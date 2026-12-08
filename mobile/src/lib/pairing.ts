// The pairing link that `herdr-claude-view pair` prints and shows as a QR code:
//   herdrchat://pair?url=<percent-encoded base url>&token=<token>&name=<machine>
// Pure, so it is unit-tested; the Pair screen and the deep link both use it.

export interface PairingLink {
  /** Bridge base URL without a trailing slash, e.g. http://100.76.1.2:7841 */
  url: string;
  token: string;
  /** Machine name for the list; falls back to the URL's host. */
  name: string;
}

export type ParseResult = { ok: true; link: PairingLink } | { ok: false; reason: string };

/** Accepts the link itself, or the three query parameters already split out (deep link). */
export function parsePairingLink(input: string | Record<string, string | string[] | undefined>): ParseResult {
  let params: URLSearchParams;
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) return { ok: false, reason: "Paste the pairing link first." };
    const m = /^herdrchat:\/\/\/?pair\/?\?(.*)$/i.exec(text);
    if (!m) return { ok: false, reason: "That is not a Herdr Chat pairing link. It starts with herdrchat://pair?" };
    params = new URLSearchParams(m[1]);
  } else {
    params = new URLSearchParams();
    for (const [k, v] of Object.entries(input)) if (typeof v === "string") params.set(k, v);
  }
  const rawUrl = params.get("url")?.trim() ?? "";
  const token = params.get("token")?.trim() ?? "";
  if (!rawUrl) return { ok: false, reason: "The link has no bridge address (url)." };
  if (!token) return { ok: false, reason: "The link has no pairing token." };
  if (!/^[A-Za-z0-9_\-.~+/=]{16,}$/.test(token)) return { ok: false, reason: "The pairing token in the link is malformed." };
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: `The bridge address is not a URL: ${rawUrl}` };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "The bridge address must start with http:// or https://" };
  if (url.pathname !== "/" && url.pathname !== "") return { ok: false, reason: "The bridge address must not have a path." };
  const base = `${url.protocol}//${url.host}`;
  const name = params.get("name")?.trim() || url.hostname;
  return { ok: true, link: { url: base, token, name } };
}

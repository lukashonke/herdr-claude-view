// The pairing link that `herdr-claude-view pair` prints and shows as a QR code:
//   herdrchat://pair?url=<percent-encoded base url>&token=<token>&name=<machine>
// Pure, so it is unit-tested; the Pair screen and the deep link both use it.

export interface PairingLink {
  /** Bridge base URL without a trailing slash, e.g. http://100.76.1.2:7841 */
  url: string;
  token: string;
  /** The name the computer gives itself in the link (cleaned, see cleanName); falls back to the
   *  URL's host. Anyone can put any name in a link: the address is what identifies it. */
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
  // Checked on the text: React Native's URL doesn't parse everything a browser's does.
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(rawUrl)) return { ok: false, reason: "The bridge address must not contain a user name or password." };
  if (/[?#]/.test(rawUrl)) return { ok: false, reason: "The bridge address must not have a query or fragment." };
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: `The bridge address is not a URL: ${rawUrl}` };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "The bridge address must start with http:// or https://" };
  if (url.pathname !== "/" && url.pathname !== "") return { ok: false, reason: "The bridge address must not have a path." };
  const base = `${url.protocol}//${url.host}`;
  const name = cleanName(params.get("name") ?? "") || url.hostname;
  return { ok: true, link: { url: base, token, name } };
}

/** A name from a link, safe to show: no control or bidi-override characters (which can make text
 *  read differently from what it is), whitespace runs as one space, at most 64 characters. */
export function cleanName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64)
    .trim();
}

/** The address part of a base URL: "host:port" ("[v6]:port" for IPv6). */
export function hostPort(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, "");
}

export type AddressKind = "loopback" | "tailscale" | "lan" | "internet";

/** Where a bridge address points, from its host alone (no DNS lookup). */
export function addressKind(url: string): AddressKind {
  const host = hostPort(url)
    .replace(/:\d+$/, "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (host === "localhost" || host === "::1") return "loopback";
  if (host.endsWith(".ts.net")) return "tailscale";
  // A single-label name ("studio") resolves on the local network.
  if (/\.(local|lan|home\.arpa)$/.test(host) || !/[.:]/.test(host)) return "lan";
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
  if (v4) {
    const [a, b] = v4 as [number, number];
    if (a === 127) return "loopback";
    if (a === 100 && b >= 64 && b <= 127) return "tailscale";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return "lan";
    return "internet";
  }
  if (host.includes(":")) {
    if (/^fd7a:115c:a1e0:/.test(host)) return "tailscale";
    if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return "lan";
  }
  return "internet";
}

/** Reasons to look twice before pairing, for the confirmation screen. */
export function pairingWarnings(link: PairingLink, paired: readonly { name: string; url: string }[]): { title: string; message: string }[] {
  const out: { title: string; message: string }[] = [];
  if (addressKind(link.url) === "internet")
    out.push({
      title: "Not a local or Tailscale address",
      message: "This address isn't on your local network or Tailscale. Pair only if you set the bridge up to be reached this way yourself.",
    });
  const twin = paired.find((m) => m.url !== link.url && m.name.toLowerCase() === link.name.toLowerCase());
  if (twin)
    out.push({
      title: "Same name, different address",
      message: `You already paired a computer called “${twin.name}” at ${hostPort(twin.url)}. This link points somewhere else.`,
    });
  return out;
}

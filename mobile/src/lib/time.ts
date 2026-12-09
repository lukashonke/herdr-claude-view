// Short relative times for rows and banners: "now", "4m", "3h", "2d", then a date.
export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "in 12s" / "now", for the reconnect countdown. */
export function untilText(at: number, now = Date.now()): string {
  const s = Math.ceil((at - now) / 1000);
  return s <= 0 ? "now" : `in ${s}s`;
}

/** relativeTime for screen readers: "just now", "4 minutes ago", "on Dec 1". */
export function spokenTime(ms: number, now = Date.now()): string {
  const short = relativeTime(ms, now);
  if (!short) return "";
  if (short === "now") return "just now";
  const m = /^(\d+)([mhd])$/.exec(short);
  if (!m) return `on ${short}`;
  const n = Number(m[1]);
  const unit = { m: "minute", h: "hour", d: "day" }[m[2] as "m" | "h" | "d"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}

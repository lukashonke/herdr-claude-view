// A new terminal in a space, started from the phone: the steps from Start to the terminal showing
// up in the agents list (the bridge answers with its id at once, the terminal itself arrives with
// the next agents frame). Pure, so vitest covers it; NewTerminalSheet drives it.

/** How long the app waits for the new terminal to show up before it says so. */
export const ARRIVE_MS = 15_000;
/** The longest "Run" line the bridge takes. */
export const RUN_MAX = 1000;

export type Launch =
  | { phase: "idle" }
  /** Asked the bridge; no answer yet. */
  | { phase: "starting"; at: number }
  /** The bridge started it; waiting for it in the agents list. */
  | { phase: "waiting"; id: string; at: number }
  /** It is in the list: go to it. */
  | { phase: "arrived"; id: string }
  | { phase: "failed"; reason: string };

export const IDLE: Launch = { phase: "idle" };

export function started(now: number): Launch {
  return { phase: "starting", at: now };
}

/** The bridge's answer. A late answer to a launch given up on changes nothing. */
export function answered(l: Launch, r: { ok: true; id: string } | { ok: false; reason: string }): Launch {
  if (l.phase !== "starting") return l;
  return r.ok ? { phase: "waiting", id: r.id, at: l.at } : { phase: "failed", reason: r.reason || "Herdr didn't start the terminal." };
}

/** Each agents frame and each clock tick: arrived once the list has it, failed when it takes too
 *  long. The wait counts from Start (`waiting` keeps that time), so a slow answer doesn't extend it. */
export function check(l: Launch, has: (id: string) => boolean, now: number): Launch {
  if (l.phase === "waiting" && has(l.id)) return { phase: "arrived", id: l.id };
  if ((l.phase === "waiting" || l.phase === "starting") && now - l.at > ARRIVE_MS)
    return { phase: "failed", reason: "The terminal hasn't shown up in Herdr yet. It may still appear in the list." };
  return l;
}

/** The "Run" line as sent: one line (the bridge refuses line breaks), trimmed, nothing for blank. */
export function runLine(text: string): string | undefined {
  const t = text.replace(/[\r\n]+/g, " ").trim().slice(0, RUN_MAX);
  return t === "" ? undefined : t;
}

/** A remembered "Run" line as a pref. */
export function readRun(v: unknown): string {
  return typeof v === "string" ? v.slice(0, RUN_MAX) : "";
}
